import assert from 'node:assert/strict';
import test from 'node:test';
import { completeChat } from '../src/assistant.mjs';

test('completeChat retries once with the configured fallback when the primary fails before any output', async () => {
  const calls = [];
  const config = {
    endpoint: 'https://primary.example/v1/chat/completions', model: 'primary-model', key: 'primary-key', local: false,
    fallback: {
      endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'fallback-model', key: '', local: true,
    },
  };
  const answer = await completeChat({
    config,
    messages: [{ role: 'user', content: 'Halo' }],
  }, async (endpoint, options) => {
    calls.push({ endpoint, body: JSON.parse(options.body) });
    if (calls.length === 1) return new Response('down', { status: 503 });
    return Response.json({ choices: [{ message: { content: 'Jawaban cadangan.' } }] });
  });
  assert.equal(answer, 'Jawaban cadangan.');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].endpoint, config.endpoint);
  assert.equal(calls[0].body.model, 'primary-model');
  assert.equal(calls[1].endpoint, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(calls[1].body.model, 'fallback-model');
});

test('completeChat does not retry with fallback after streaming output has begun or user aborts', async () => {
  let calls = 0;
  const primary = { endpoint: 'https://primary.example/v1/chat/completions', model: 'one', key: 'k', local: false };
  const fallback = { endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'two', key: '', local: true };
  const partials = [];
  await assert.rejects(completeChat({
    config: { ...primary, fallback },
    messages: [{ role: 'user', content: 'x' }],
    onPartial: text => partials.push(text),
  }, async () => {
    calls++;
    return new Response('data: {"choices":[{"delta":{"content":"Sebagian"}}]}\n\ndata: {"choices":[{"delta":{"content":"rusak"',
      { headers: { 'content-type': 'text/event-stream' } });
  }), /Aliran jawaban/);
  assert.equal(calls, 1);
  assert.deepEqual(partials, ['Sebagian']);

  calls = 0;
  const controller = new AbortController();
  await assert.rejects(completeChat({
    config: { ...primary, fallback },
    messages: [{ role: 'user', content: 'x' }],
    signal: controller.signal,
  }, async () => {
    calls++;
    controller.abort();
    return new Response('down', { status: 503 });
  }), /gagal memproses/);
  assert.equal(calls, 1);
});
