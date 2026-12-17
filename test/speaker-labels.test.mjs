import assert from 'node:assert/strict';
import test from 'node:test';
import { latestSystemQuestion } from '../src/auto-answer.mjs';
import { speakerLines } from '../src/live-speech.mjs';
import { openMeetings } from '../src/meetings.mjs';
import { numberSpeakers, renameSpeaker, transcriptSpeakers } from '../src/speaker-labels.mjs';

test('a named speaker survives saving, and a fresh diarization stream cannot inherit that name', () => {
  const db = openMeetings(':memory:');
  try {
    const id = db.start('Perencanaan');
    const original = 'Sistem (Pembicara 1): Kapan?\nMikrofon: Sebut Sistem (Pembicara 1): dalam kalimat.\nSistem (Pembicara 1): Jumat.';
    const named = renameSpeaker(original, 1, 'Rina');
    assert.equal(named, original.replace(/^Sistem \(Pembicara 1\):/gm, 'Sistem (Pembicara 1 - Rina):'));
    db.save(id, '', named);
    db.end(id);
    assert.equal(db.recall('Rina')[0].id, id);
    db.resume(id);
    const next = numberSpeakers(db.get(id).transcript);
    const frame = { type: 'Results', is_final: true, channel: { alternatives: [
      { transcript: 'Kapan? Jumat.', words: [{ speaker: 0, word: 'Kapan?' }, { speaker: 1, word: 'Jumat.' }] },
    ] } };
    assert.deepEqual(speakerLines(frame, next), ['Sistem (Pembicara 2): Kapan?', 'Sistem (Pembicara 3): Jumat.']);
    assert.deepEqual(speakerLines(frame, next), ['Sistem (Pembicara 2): Kapan?', 'Sistem (Pembicara 3): Jumat.']);
    assert.deepEqual([...transcriptSpeakers(named)], [[1, 'Rina']]);
    assert.equal(renameSpeaker(named, 1, ''), original);
    assert.equal(latestSystemQuestion(named.split('\n')[0], 'Sistem', ''), 'Kapan?');
    assert.throws(() => renameSpeaker(named, 1, 'Rina\nPembicara lain'), /80 karakter/);
  } finally { db.close(); }
});
