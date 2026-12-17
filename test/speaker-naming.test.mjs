import assert from 'node:assert/strict';
import test from 'node:test';
import { applySpeakerNames, parseSpeakerNames, speakerEvidence, suggestSpeakerNames } from '../src/speaker-naming.mjs';

test('speaker evidence extracts diarized labels and sample lines, skipping microphone and unrelated text', () => {
  const transcript = [
    'Mikrofon: Saya bertanya.',
    'Sistem (Pembicara 1 - Lama): Halo, saya Rina.',
    'Sistem (Pembicara 2): Saya Budi.',
    'Sistem (Pembicara 1): Rilis Jumat.',
    'Catatan biasa tanpa label.',
  ].join('\n');
  assert.deepEqual(speakerEvidence(transcript), [
    { number: 1, currentName: 'Lama', lines: ['Halo, saya Rina.', 'Rilis Jumat.'] },
    { number: 2, currentName: '', lines: ['Saya Budi.'] },
  ]);
  assert.deepEqual(speakerEvidence(''), []);
  assert.equal(speakerEvidence('Sistem (Pembicara 1): satu\nSistem (Pembicara 1): dua\nSistem (Pembicara 1): tiga', 2)[0].lines.length, 2);
});

test('speaker name parser accepts only valid labels and safe names from JSON', () => {
  assert.deepEqual(parseSpeakerNames('```json\n{"1":"Rina","2":"Budi"}\n```', [1, 2]), [
    { number: 1, name: 'Rina' }, { number: 2, name: 'Budi' },
  ]);
  assert.deepEqual(parseSpeakerNames('{"1":"Rina: admin","2":"Budi (tim)","3":"Tidak valid","4":""}', [1, 2, 4]), []);
  assert.deepEqual(parseSpeakerNames('tidak ada json', [1]), []);
});

test('speaker naming sends diarized evidence to the selected model and parses its mapping', async () => {
  let payload;
  const result = await suggestSpeakerNames({
    transcript: 'Sistem (Pembicara 1): Halo, saya Rina.\nSistem (Pembicara 2): Saya Budi.',
    attendees: ['Rina', 'Budi'],
    title: 'Rapat mingguan',
    config: { endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'fixture' },
  }, async (_url, options) => {
    payload = JSON.parse(options.body);
    assert.equal(payload.stream, false);
    return Response.json({ choices: [{ message: { content: '{"1":"Rina","2":"Budi"}' } }] });
  });
  assert.equal(payload.messages[1].content.includes('"purpose":"speaker-names"'), true);
  const request = JSON.parse(payload.messages[1].content);
  assert.deepEqual(request.speakers.map(speaker => speaker.number), [1, 2]);
  assert.deepEqual(request.attendees, ['Rina', 'Budi']);
  assert.deepEqual(result, [{ number: 1, name: 'Rina' }, { number: 2, name: 'Budi' }]);
});

test('speaker name application updates all valid labels and skips invalid suggestions', () => {
  const transcript = 'Sistem (Pembicara 1): Halo, saya Rina.\nSistem (Pembicara 2): Saya Budi.';
  const result = applySpeakerNames(transcript, [
    { number: 1, name: 'Rina' },
    { number: 9, name: 'Tidak Ada' },
    { number: 2, name: 'Budi (tim)' },
  ]);
  assert.equal(result.transcript, 'Sistem (Pembicara 1 - Rina): Halo, saya Rina.\nSistem (Pembicara 2): Saya Budi.');
  assert.deepEqual(result.applied, [{ number: 1, name: 'Rina' }]);
});
