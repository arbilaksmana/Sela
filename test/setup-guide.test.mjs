import assert from 'node:assert/strict';
import test from 'node:test';
import { guideItems } from '../src/setup-guide.mjs';

test('setup guide reports readiness from provider, profile, and meeting state', () => {
  const empty = guideItems({ llm: false, speech: false, speechProvider: '', profile: { sources: [] }, profileEnabled: false, meetings: 0 });
  assert.deepEqual(empty.map(item => [item.id, item.done]), [
    ['model', false], ['speech', false], ['profile', false], ['meeting', false],
  ]);
  assert.match(empty[1].detail, /Groq, Deepgram, atau Whisper/);
  const ready = guideItems({
    llm: true, speech: true, speechProvider: 'groq',
    profile: { sources: [{ id: 1, kind: 'resume' }, { id: 2, kind: 'role' }] },
    profileEnabled: true, meetings: 3,
  });
  assert.deepEqual(ready.map(item => [item.id, item.done]), [
    ['model', true], ['speech', true], ['profile', true], ['meeting', true],
  ]);
  assert.match(ready[1].detail, /\(groq\)/);
  assert.match(ready[2].detail, /2 sumber tersimpan dan konteks profil aktif/);
  assert.match(ready[3].detail, /3 rapat/);
  assert.deepEqual(ready.map(item => item.target), [
    { section: 'llm' }, { section: 'speech' }, { profile: true }, { start: true },
  ]);
});
