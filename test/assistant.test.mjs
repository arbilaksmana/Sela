import assert from 'node:assert/strict';
import test from 'node:test';
import { askMeeting } from '../src/assistant.mjs';
import { llmConfig } from '../src/cloud.mjs';

const request = {
  config: llmConfig({ SELA_LLM_BASE_URL: 'https://provider.example/api/v1/', SELA_LLM_MODEL: 'example-model', SELA_LLM_API_KEY: 'test-key' }),
  question: 'Apa keputusan rapat?', length: 'short', mode: 'team',
  meeting: { title: 'Rilis', notes: '', transcript: 'Rilis Selasa.', answers: [] },
  history: [{ title: 'Rapat sebelumnya', excerpt: 'Rilis pernah ditunda.' }],
  references: [{ name: 'rilis.txt', excerpt: 'Konfirmasi Selasa.' }],
};

test('jawaban cloud memakai endpoint custom, konteks terpisah, dan panjang yang diminta', async () => {
  const answer = await askMeeting(request, async (url, options) => {
    assert.equal(url, 'https://provider.example/api/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    assert.equal(options.redirect, 'error');
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'example-model');
    assert.match(payload.messages[0].content, /paling banyak tiga kalimat/);
    assert.match(payload.messages[0].content, /Prioritaskan keputusan tim/);
    const { evidence } = JSON.parse(payload.messages[1].content);
    assert.equal(evidence.transcript, 'Rilis Selasa.');
    assert.equal(evidence.previousMeetings[0].excerpt, 'Rilis pernah ditunda.');
    assert.equal(evidence.referenceFiles[0].excerpt, 'Konfirmasi Selasa.');
    return Response.json({ choices: [{ message: { content: 'Rilis Selasa.' } }] });
  });
  assert.equal(answer, 'Rilis Selasa.');
});

test('jawaban menyertakan hasil pencarian web dan meminta model mengutip URL', async () => {
  const answer = await askMeeting({
    ...request,
    webSearch: { query: request.question, results: [{ title: 'Rilis', url: 'https://example.test/rilis', snippet: 'Rilis dijadwalkan Selasa.' }] },
  }, async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.match(payload.messages[0].content, /cantumkan URL sumbernya/);
    const { evidence } = JSON.parse(payload.messages[1].content);
    assert.equal(evidence.webSearch.results[0].url, 'https://example.test/rilis');
    assert.equal(evidence.referenceFiles[0].excerpt, 'Konfirmasi Selasa.');
    return Response.json({ choices: [{ message: { content: 'Selasa (https://example.test/rilis).' } }] });
  });
  assert.equal(answer, 'Selasa (https://example.test/rilis).');
});

test('error upstream tidak mengungkapkan isi respons atau kunci', async () => {
  await assert.rejects(askMeeting(request, async () => new Response('test-key', { status: 401 })), /^Error: LLM cloud menolak akses/);
  await assert.rejects(askMeeting(request, async () => Response.json({ choices: [{ message: { content: ' ' } }] })), /Jawaban LLM kosong/);
  await assert.rejects(askMeeting(request, async () => { throw new TypeError('connection refused'); }), /tidak dapat dihubungi/);
});

test('konfigurasi tidak mengizinkan pengiriman kunci melalui HTTP atau URL berisi userinfo', () => {
  for (const base of ['http://provider.example/v1', 'https://user@provider.example/v1']) {
    assert.throws(() => llmConfig({ SELA_LLM_BASE_URL: base, SELA_LLM_MODEL: 'test', SELA_LLM_API_KEY: 'test-key' }), /URL HTTPS tanpa kredensial/);
  }
});

test('streams a split UTF-8 answer and rejects an interrupted stream', async () => {
  const encoder = new TextEncoder();
  const wire = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Rilis ✓' } }] })}\r\n\r\ndata: [DONE]\r\n\r\n`;
  const bytes = encoder.encode(wire);
  const between = bytes.indexOf(0xe2) + 1;
  const progress = [];
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, between));
      controller.enqueue(bytes.slice(between));
      controller.close();
    },
  });
  const headers = { 'content-type': 'text/event-stream' };
  const answer = await askMeeting({ ...request, onPartial: part => progress.push(part) }, async (_url, options) => {
    assert.equal(JSON.parse(options.body).stream, true);
    return new Response(stream, { headers });
  });
  assert.equal(answer, 'Rilis ✓');
  assert.deepEqual(progress, ['Rilis ✓']);
  await assert.rejects(askMeeting({ ...request, onPartial() {} }, async () =>
    new Response(wire.replace('data: [DONE]', ''), { headers })), /Aliran jawaban terputus/);
});

test('a buffered answer delta appears while the upstream stream is still paused', { timeout: 1_000 }, async () => {
  const encoder = new TextEncoder();
  const delta = content => encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  let upstream;
  const stream = new ReadableStream({
    start(controller) {
      upstream = controller;
      controller.enqueue(delta('Rilis '));
    },
  });
  let resolveProgress;
  const progressed = new Promise(resolve => { resolveProgress = resolve; });
  const answer = askMeeting({
    ...request, onPartial(part) {
      if (part === 'Rilis Jumat') resolveProgress();
    },
  }, async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }));
  upstream.enqueue(delta('Jumat'));
  let timer;
  try {
    await Promise.race([
      progressed, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Delta belum tampil saat provider sedang jeda')), 250); }),
    ]);
  } finally {
    clearTimeout(timer);
    upstream.enqueue(encoder.encode('data: [DONE]\n\n'));
    upstream.close();
    assert.equal(await answer, 'Rilis Jumat');
  }
});

test('response language directive follows the configured language', async () => {
  const systems = [];
  for (const language of ['id', 'en', undefined]) {
    await askMeeting({ ...request, responseLanguage: language }, async (_url, options) => {
      systems.push(JSON.parse(options.body).messages[0].content);
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    });
  }
  assert.match(systems[0], /Jawab dalam bahasa Indonesia\./);
  assert.match(systems[1], /Answer in English\./);
  assert.doesNotMatch(systems[2], /Jawab dalam bahasa Indonesia|Answer in English/);
});
