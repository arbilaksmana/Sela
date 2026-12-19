import assert from 'node:assert/strict';
import test from 'node:test';
import { autoReply } from '../src/assistant.mjs';
import { claimAutoAnswer, classifyLocalQuestion, isCurrentAudioQuestion, latestSystemQuestion, rememberAudioQuestion } from '../src/auto-answer.mjs';

test('Auto Answer only accepts a new system-audio question, never a pasted question or the mic', () => {
  const transcript = 'Mikrofon: Rilis besok.\nSistem: Sudah selesai audit?';
  assert.equal(latestSystemQuestion(transcript, 'Sistem', ''), 'Sudah selesai audit?');
  assert.equal(latestSystemQuestion(transcript, 'Sistem', 'Sudah selesai audit?'), '');
  assert.equal(latestSystemQuestion(transcript, 'Mikrofon', ''), '');
  assert.equal(latestSystemQuestion(transcript, undefined, ''), '');
  assert.equal(latestSystemQuestion(transcript + '\nSistem: Audit sempat ditunda.', 'Sistem', ''), '');
});

test('Auto Answer detects request and question phrases without a question mark, but ignores statements', () => {
  assert.equal(latestSystemQuestion('Sistem: Tolong jelaskan arsitektur deploy.', 'Sistem', ''), 'Tolong jelaskan arsitektur deploy.');
  assert.equal(latestSystemQuestion('Sistem (Pembicara 1): Bagaimana rencana rilis.', 'Sistem', ''), 'Bagaimana rencana rilis.');
  assert.equal(latestSystemQuestion('Sistem: Besok kita rilis.', 'Sistem', ''), '');
  assert.equal(latestSystemQuestion('Sistem: Bagaimana rencana rilis', 'Sistem', ''), '');
});

test('non-question system lines keep the last question while auto answer is running', () => {
  const asked = { id: 7, question: 'Apa rencana rilis?' };
  assert.deepEqual(rememberAudioQuestion(asked, 7, 'Sistem: Baik, saya catat.', 'Sistem'), asked);
  assert.deepEqual(rememberAudioQuestion(asked, 7, 'Sistem: Terima kasih.', 'Sistem'), asked);
  assert.deepEqual(rememberAudioQuestion(asked, 7, 'Mikrofon: Siap.', 'Mikrofon'), asked);
  assert.deepEqual(rememberAudioQuestion(asked, 7, 'Sistem: Kapan rilis?', 'Sistem'), { id: 7, question: 'Kapan rilis?' });
  assert.deepEqual(rememberAudioQuestion(undefined, 7, 'Sistem: Baik.', 'Sistem'), undefined);
});

test('auto answer request must still match the latest system question', () => {
  assert.equal(isCurrentAudioQuestion({ id: 4, question: 'Apa rencana?' }, 4, 'Apa rencana?'), true);
  assert.equal(isCurrentAudioQuestion({ id: 4, question: 'Apa rencana?' }, 4, 'Apa risiko?'), false);
  assert.equal(isCurrentAudioQuestion({ id: 4, question: 'Apa rencana?' }, 5, 'Apa rencana?'), false);
  assert.equal(isCurrentAudioQuestion(undefined, 4, 'Apa rencana?'), false);
});

test('the same auto question is answered once per meeting and can be answered again on another meeting', () => {
  assert.equal(claimAutoAnswer(undefined, 1, 'Apa rencana?'), true);
  assert.equal(claimAutoAnswer({ id: 1, question: 'Apa rencana?' }, 1, 'Apa rencana?'), false);
  assert.equal(claimAutoAnswer({ id: 1, question: 'Apa rencana?' }, 1, 'Apa risiko?'), true);
  assert.equal(claimAutoAnswer({ id: 1, question: 'Apa rencana?' }, 2, 'Apa rencana?'), true);
});

test('local Auto Answer classifier skips third-party questions and marks direct requests', () => {
  assert.equal(classifyLocalQuestion('Dapatkah Anda menyiapkan demo?'), 'answer');
  assert.equal(classifyLocalQuestion('Tolong jelaskan arsitektur deploy.'), 'answer');
  assert.equal(classifyLocalQuestion('What is the release date?'), 'unknown');
  assert.equal(classifyLocalQuestion('Apakah dia sudah konfirmasi?'), 'skip');
  assert.equal(classifyLocalQuestion('Does he know the schedule?'), 'skip');
  assert.equal(classifyLocalQuestion(''), 'skip');
});

test('Auto Answer skips local third-party questions without calling the model', async () => {
  let calls = 0;
  const answer = await autoReply({
    config: { endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'local' },
    question: 'Apakah dia sudah konfirmasi?', transcript: 'Sistem: Apakah dia sudah konfirmasi?',
    length: 'short', mode: 'general',
  }, async () => { calls++; return new Response('{}'); });
  assert.equal(answer, null);
  assert.equal(calls, 0);
});

test('Auto Answer filters and streams an approved reply in one request, with limited context', async () => {
  const config = { endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'local' };
  const transcript = 'OLD PRIVATE '.repeat(190) + '\nMikrofon: Untuk kapan?\nSistem (Pembicara 2): Dapatkah Anda menyiapkan demo?';
  const question = latestSystemQuestion(transcript, 'Sistem', '');
  assert.equal(question, 'Dapatkah Anda menyiapkan demo?');
  for (const [parts, expected] of [
    [['ANS', 'WER\r\n', '**Bisa.**'], '**Bisa.**'],
    [['SKIP', '\nTetap tidak boleh tampil.'], null],
    [['ANSWER after checking\nTidak boleh tampil.'], null],
  ]) {
    const progress = [];
    let calls = 0;
    assert.equal(await autoReply({
      config, question, transcript, length: 'short', mode: 'general',
      onPartial: part => progress.push(part),
    }, async (endpoint, options) => {
      calls++;
      const body = JSON.parse(options.body);
      assert.equal(endpoint, config.endpoint);
      assert.equal(body.model, config.model);
      assert.equal(body.stream, true);
      assert.equal(JSON.parse(body.messages[1].content).question, question);
      assert.equal(JSON.parse(body.messages[1].content).conversation.length, 1_800);
      assert.equal(options.headers.Authorization, undefined);
      const wire = parts.map(content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('') + 'data: [DONE]\n\n';
      return new Response(wire, { headers: { 'content-type': 'text/event-stream' } });
    }), expected);
    assert.equal(calls, 1);
    assert.deepEqual(progress, expected ? [expected] : []);
  }
});

test('Auto Answer includes meeting references, notes, profile, and live web results', async () => {
  const config = { endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'local' };
  const result = await autoReply({
    config, question: 'Apa keputusan demo?', transcript: 'Sistem: Apa keputusan demo?',
    length: 'short', mode: 'general',
    references: [{ name: 'kebijakan.txt', excerpt: 'Demo Cedar disetujui untuk pelanggan.' }],
    notes: 'Catatan internal rapat.',
    profile: 'Profil lokal',
    modeContext: { prompt: 'Jawab dengan ringkas.', modeFiles: [{ name: 'mode.txt', excerpt: 'Aturan khusus mode.' }] },
    webSearch: { query: 'Apa keputusan demo?', results: [], error: 'Pencarian web gagal memproses permintaan (HTTP 500).' },
  }, async (_endpoint, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.messages[0].content, /referenceFiles, modeFiles, notes, profile, and webSearch/);
    const evidence = JSON.parse(body.messages[1].content);
    assert.equal(evidence.referenceFiles[0].excerpt, 'Demo Cedar disetujui untuk pelanggan.');
    assert.equal(evidence.modeFiles[0].excerpt, 'Aturan khusus mode.');
    assert.equal(evidence.notes, 'Catatan internal rapat.');
    assert.equal(evidence.profile, 'Profil lokal');
    assert.deepEqual(evidence.webSearch.results, []);
    assert.match(evidence.webSearch.error, /HTTP 500/);
    return Response.json({ choices: [{ message: { content: 'ANSWER\nDemo Cedar disetujui.' } }] });
  });
  assert.equal(result, 'Demo Cedar disetujui.');
});
