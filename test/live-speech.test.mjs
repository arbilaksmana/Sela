import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket, { WebSocketServer } from 'ws';
import { liveSpeech } from '../src/live-speech.mjs';

test('one Deepgram stream maintains speaker labels and drains its final transcript on stop', async () => {
  const listener = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(listener, 'listening');
  const received = [];
  let raw;
  listener.on('connection', (socket, request) => {
    assert.equal(request.headers.authorization, 'Token mock-key');
    socket.on('message', (data, binary) => {
      if (binary) { raw = Uint8Array.from(data); return; }
      if (JSON.parse(data.toString()).type !== 'CloseStream') return;
      socket.send(JSON.stringify({ type: 'Results', is_final: false }));
      socket.send(JSON.stringify({
        type: 'Results', is_final: true,
        channel: { alternatives: [{
          transcript: 'Kapan? Besok. Tentu.',
          words: [
            { speaker: 0, punctuated_word: 'Kapan?' },
            { speaker: 1, punctuated_word: 'Besok.' },
            { speaker: 1, punctuated_word: 'Tentu.' },
          ],
        }] },
      }));
      socket.close(1000);
    });
  });
  const stream = liveSpeech('mock-key', lines => received.push(...lines), error => assert.fail(error), (url, options) => {
    assert.equal(new URL(url).searchParams.get('diarize'), 'true');
    assert.equal(new URL(url).searchParams.get('sample_rate'), '16000');
    assert.equal(options.followRedirects, false);
    return new WebSocket(`ws://127.0.0.1:${listener.address().port}`, options);
  });
  try {
    await stream.ready;
    stream.audio(new Uint8Array([1, 0, 2, 0]).buffer);
    await stream.stop();
    assert.deepEqual(Array.from(raw), [1, 0, 2, 0]);
    assert.deepEqual(received, ['Sistem (Pembicara 1): Kapan?', 'Sistem (Pembicara 2): Besok. Tentu.']);
  } finally {
    for (const socket of listener.clients) socket.terminate();
    await new Promise(resolve => listener.close(resolve));
  }
});
