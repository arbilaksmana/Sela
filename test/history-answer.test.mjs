import assert from 'node:assert/strict';
import test from 'node:test';
import { answerHistory } from '../src/history-answer.mjs';
import { openMeetings } from '../src/meetings.mjs';

test('history Q&A sends only matched completed meeting excerpts and returns their actual source IDs', async () => {
  const db = openMeetings(':memory:');
  try {
    const source = db.start('Keputusan dewan');
    db.save(source, '', 'Tidak relevan. '.repeat(1_000) + 'Pengiriman Kestrel disetujui untuk Jumat.');
    db.end(source);
    const unrelated = db.start('Keuangan');
    db.save(unrelated, 'Anggaran pribadi.', '');
    db.end(unrelated);
    const live = db.start('Kestrel live');
    db.save(live, 'Jangan berikan catatan rapat aktif.', '');
    const result = await answerHistory(db, async () => ({
      endpoint: 'https://model.example/v1/chat/completions', model: 'fixture',
    }), 'Kapan pengiriman Kestrel?', '', async (_url, options) => {
      const { evidence } = JSON.parse(JSON.parse(options.body).messages[1].content);
      assert.equal(evidence.length, 1);
      assert.equal(evidence[0].number, 1);
      assert.match(evidence[0].excerpt, /disetujui untuk Jumat/);
      assert.doesNotMatch(JSON.stringify(evidence), /Keuangan|catatan rapat aktif/);
      return Response.json({ choices: [{ message: { content: 'Jumat [1]' } }] });
    });
    assert.equal(result.answer, 'Jumat [1]');
    assert.deepEqual(result.sources.map(item => item.id), [source]);
    assert.deepEqual(await answerHistory(db, () => assert.fail('no data to send'), 'Apa saja?'), { answer: '', sources: [] });
  } finally { db.close(); }
});
