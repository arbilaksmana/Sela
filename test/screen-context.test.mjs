import assert from 'node:assert/strict';
import test from 'node:test';
import { askMeeting } from '../src/assistant.mjs';
import { captureQueue } from '../src/browser-companion.mjs';
import { screenContext } from '../src/screen-context.mjs';

test('screen bounds are checked before sending only the cropped image to a vision model', async () => {
  const region = { x: 10, y: 15, width: 30, height: 25 };
  const cropped = Buffer.from('cropped image');
  const thumbnail = {
    isEmpty: () => false,
    getSize: () => ({ width: 60, height: 50 }),
    toDataURL: () => 'data:image/png;base64,original',
    crop(bounds) {
      assert.deepEqual(bounds, region);
      return { isEmpty: () => false, toJPEG: () => cropped };
    },
  };
  const source = screenContext(async () => [{ id: 'screen:0:0', name: 'Display', thumbnail }]);
  assert.deepEqual(await source.sources(), [{ id: 'screen:0:0', name: 'Display' }]);
  await source.preview(3, 'screen:0:0');
  assert.throws(() => source.crop(4, region), /rapat aktif/);
  assert.throws(() => source.crop(3, { ...region, width: 100 }), /Area potongan/);
  assert.equal(source.readCrop(3, region), cropped);
  const image = source.crop(3, region);
  assert.throws(() => source.crop(3, region), /pratinjau/);
  const queue = captureQueue();
  queue.attachImage(3, () => image);
  queue.attachImage(3, () => 'data:image/jpeg;base64,c2Vjb25k');
  const selected = queue.take(3);
  selected.settle(false);
  assert.deepEqual(queue.describe(3), { kind: 'screen', count: 2 });
  const retry = queue.take(3);
  await askMeeting({
    meeting: { title: 'Rapat', notes: '', transcript: '', answers: [] },
    question: 'Baca tulisan pada gambar.', config: { model: 'vision', endpoint: 'https://example.test/v1/chat/completions', key: 'fixture' },
    mode: 'general', length: 'smart', images: retry.content.images,
  }, async (_url, options) => {
    const parts = JSON.parse(options.body).messages[1].content;
    assert.match(parts[0].text, /Baca tulisan/);
    assert.deepEqual(parts.slice(1).map(part => part.image_url.url), [
      `data:image/jpeg;base64,${cropped.toString('base64')}`, 'data:image/jpeg;base64,c2Vjb25k',
    ]);
    return Response.json({ choices: [{ message: { content: 'Teks dibaca.' } }] });
  });
  retry.settle(true);
  assert.equal(queue.describe(3), null);
});
