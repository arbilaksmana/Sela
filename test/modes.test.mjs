import assert from 'node:assert/strict';
import test from 'node:test';
import { askMeeting } from '../src/assistant.mjs';
import { builtInModes } from '../src/assistant-modes.mjs';
import { openModes } from '../src/mode-store.mjs';

test('custom instructions and selected mode references are independent of other modes', async () => {
  const modes = openModes(':memory:');
  try {
    const custom = modes.save('', 'Kesiapan rilis', 'Mulai jawaban dengan keputusan utama.');
    modes.attach(custom.id, 'Daftar Rilis.txt', 'Pengantar. '.repeat(200) + 'Paket Rilis ada di cabang utama.');
    modes.attach('lecture', 'Daftar Materi.txt', 'Catatan kuliah tersendiri.');
    assert.throws(() => modes.save('', 'kesiapan rilis', 'Duplikat'), /Nama/);
    assert.throws(() => modes.remove('lecture'), /bawaan/);
    const modeContext = modes.context(custom.id, 'Di mana paket rilis?');
    await askMeeting({
      meeting: { title: 'Peluncuran', notes: '', transcript: '', answers: [] },
      question: 'Di mana paket rilis?', mode: custom.id, modeContext, length: 'smart',
      config: { endpoint: 'https://example.test/v1/chat/completions', model: 'test' },
    }, async (_url, options) => {
      const messages = JSON.parse(options.body).messages;
      assert.match(messages[0].content, /Mulai jawaban dengan keputusan utama/);
      const evidence = JSON.parse(messages[1].content).evidence;
      assert.equal(evidence.modeFiles.length, 1);
      assert.match(evidence.modeFiles[0].excerpt, /cabang utama/);
      assert.doesNotMatch(JSON.stringify(evidence), /Catatan kuliah/);
      return Response.json({ choices: [{ message: { content: 'Cabang utama' } }] });
    });
    modes.remove(custom.id);
    assert.throws(() => modes.get(custom.id), /tidak ditemukan/);
    assert.equal(modes.get('lecture').files.length, 1);
    assert.match(builtInModes.get('diagram')[1], /Mermaid/);
    assert.match(builtInModes.get('code')[1], /blok berpagar/);
  } finally { modes.close(); }
});
