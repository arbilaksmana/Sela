import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWave, transcribeChunk, whisperEndpoint } from '../src/speech.mjs';

test('Groq accepts multipart WAV and permits empty speech', async () => {
  const pcm = new Int16Array([1000, -2000, 3000]).buffer;
  const text = await transcribeChunk(pcm, { provider: 'groq', key: 'test-key' }, async (url, options) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body.get('model'), 'whisper-large-v3-turbo');
    const wav = Buffer.from(await options.body.get('file').arrayBuffer());
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt32LE(24), 16_000);
    assert.equal(wav.readUInt16LE(34), 16);
    assert.equal(wav.readUInt32LE(40), 6);
    assert.equal(wav.readInt16LE(46), -2000);
    return Response.json({ text: ' ' });
  });
  assert.equal(text, '');
  assert.throws(() => encodeWave(new ArrayBuffer(3)), /Potongan audio tidak valid/);
});

test('Deepgram sends raw WAV to Nova-3 and reads the selected transcript', async () => {
  const text = await transcribeChunk(new Int16Array([100]).buffer, { provider: 'deepgram', key: 'test-key' }, async (url, options) => {
    assert.equal(new URL(url).searchParams.get('model'), 'nova-3');
    assert.equal(new URL(url).origin, 'https://api.deepgram.com');
    assert.equal(options.headers.Authorization, 'Token test-key');
    assert.equal(options.headers['Content-Type'], 'audio/wav');
    assert.equal(options.body.toString('ascii', 0, 4), 'RIFF');
    return Response.json({ results: { channels: [{ alternatives: [{ transcript: ' Rilis besok. ' }] }] } });
  });
  assert.equal(text, 'Rilis besok.');
});

test('Whisper multipart requests stay on numeric loopback and never carry cloud credentials', async () => {
  const pcm = new Int16Array([100, -200]).buffer;
  const endpoint = 'http://127.0.0.1:8081/inference';
  const text = await transcribeChunk(pcm, { provider: 'whisper', endpoint, key: 'cloud-fixture' }, async (url, options) => {
    assert.equal(url, endpoint);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers, undefined);
    assert.equal(options.body.get('model'), null);
    assert.equal(options.body.get('response_format'), 'json');
    const file = Buffer.from(await options.body.get('file').arrayBuffer());
    assert.equal(file.toString('ascii', 0, 4), 'RIFF');
    assert.equal(file.readInt16LE(46), -200);
    return Response.json({ text: ' Agus hadir. ' });
  });
  assert.equal(text, 'Agus hadir.');
  for (const url of ['http://localhost:8080/inference', 'https://external.test/inference', 'http://127.0.0.1:8080/load',
    'http://127.0.0.1:8080/inference?x=1', 'http://127.0.0.1:8080/inference#', 'http://user@127.0.0.1:8080/inference']) {
    assert.throws(() => whisperEndpoint(url), /Whisper lokal/);
  }
  let calls = 0;
  await assert.rejects(transcribeChunk(pcm, { provider: 'whisper', endpoint }, async () => {
    calls++;
    return new Response(null, { status: 503 });
  }), /Whisper lokal/);
  assert.equal(calls, 1);
});
