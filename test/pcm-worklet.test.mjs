import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../src/pcm-worklet.mjs', import.meta.url), 'utf8');
const sampleRate = 16_000;

function input(continuous = false) {
  const messages = [];
  let Processor;
  runInNewContext(code, {
    sampleRate,
    AudioWorkletProcessor: class { port = { postMessage: data => messages.push(data?.byteLength ?? null) }; },
    registerProcessor: (_name, implementation) => { Processor = implementation; },
  });
  const processor = new Processor({ processorOptions: { continuous } });
  return {
    messages,
    feed(ms, value) {
      const samples = new Float32Array(sampleRate * ms / 1000).fill(value);
      for (let i = 0; i < samples.length; i += 128) processor.process([[samples.subarray(i, i + 128)]]);
    },
    stop: () => processor.port.onmessage({ data: 'stop' }),
  };
}

test('batch transcription sends a short utterance after a pause instead of waiting for a six-second block', () => {
  const audio = input();
  audio.feed(1_000, 0);
  assert.deepEqual(audio.messages, []);
  audio.feed(600, 0.1);
  audio.feed(400, 0);
  assert.equal(audio.messages.length, 1);
  assert.ok(audio.messages[0] >= 19_200);
  audio.feed(600, 0.1);
  audio.stop();
  assert.equal(audio.messages.length, 3);
  assert.equal(audio.messages.at(-1), null);
});

test('quiet speech above background noise still flushes on a pause', () => {
  const audio = input();
  audio.feed(500, 0.001);
  audio.feed(600, 0.004);
  audio.feed(400, 0.001);
  assert.equal(audio.messages.length, 1);
  assert.ok(audio.messages[0] >= 19_200);
});

test('quiet speech from the start of a recording is detected after noise calibration', () => {
  const audio = input();
  audio.feed(800, 0.004);
  audio.feed(500, 0.001);
  assert.equal(audio.messages.length, 1);
  assert.ok(audio.messages[0] >= 19_200);
});

test('batch starts promptly on long speech and streaming sends a packet within 100 ms', () => {
  const batch = input();
  batch.feed(3_000, 0.1);
  assert.equal(batch.messages.length, 1);
  const stream = input(true);
  stream.feed(100, 0);
  assert.deepEqual(stream.messages, [3_200]);
});
