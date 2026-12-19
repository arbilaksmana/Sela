import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhoneMirror } from '../src/phone-mirror.mjs';

test('Phone Mirror requires the current pairing token for both transcript and actions', async () => {
  const seen = [];
  const mirror = createPhoneMirror({
    port: 0,
    state: () => ({ id: 1, title: 'Rapat', transcript: 'Catatan privat' }),
    action: async value => { seen.push(value); },
  });
  assert.equal(mirror.status().enabled, false);
  try {
    const settings = await mirror.configure(true, false);
    assert.deepEqual(settings.addresses, ['127.0.0.1']);
    const pair = await mirror.pair('127.0.0.1');
    assert.match(pair.qr, /^data:image\/png;base64,/);
    const url = new URL(pair.link);
    const state = url.origin + '/state';
    const action = url.origin + '/action';
    const authorization = `Bearer ${url.hash.slice(1)}`;
    const payload = { action: 'recap', id: 1 };
    const post = headers => fetch(action, {
      headers: { 'Content-Type': 'application/json', ...headers }, method: 'POST', body: JSON.stringify(payload),
    });
    const unpaired = await fetch(state);
    assert.equal(unpaired.status, 401);
    assert.doesNotMatch(await unpaired.text(), /Catatan privat/);
    assert.equal((await post({})).status, 401);
    assert.equal((await post({ authorization, origin: 'https://other.example' })).status, 403);
    assert.deepEqual(seen, []);
    const paired = await fetch(state, { headers: { authorization } });
    assert.equal((await paired.json()).meeting.transcript, 'Catatan privat');
    const sourceModule = await fetch(url.origin + '/answer-sources.mjs');
    assert.equal(sourceModule.status, 200);
    assert.match(await sourceModule.text(), /export function formatSources/);
    assert.equal((await post({ authorization })).status, 200);
    assert.deepEqual(seen, [payload]);
    mirror.reset();
    assert.equal((await fetch(state, { headers: { authorization } })).status, 401);
    assert.equal((await post({ authorization })).status, 401);
    assert.notEqual((await mirror.pair('127.0.0.1')).link, pair.link);
  } finally {
    await mirror.stop();
  }
  assert.equal(mirror.status().enabled, false);
});

test('Phone Mirror serves completed meetings read-only with the pairing token', async () => {
  const mirror = createPhoneMirror({
    port: 0,
    state: () => null,
    action: async () => {},
    history: {
      list: () => [{ id: 2, title: 'Rapat selesai', started_at: '2026-12-19T08:00:00.000Z', ended_at: '2026-12-19T09:00:00.000Z' }],
      get: id => id === 2 ? {
        id: 2, title: 'Rapat selesai', notes: 'Catatan akhir', transcript: 'Transkrip akhir',
        recap: 'Rangkuman akhir', answers: [{ question: 'Apa?', answer: 'Itu.' }],
      } : null,
    },
  });
  try {
    await mirror.configure(true, false);
    const url = new URL((await mirror.pair('127.0.0.1')).link);
    const authorization = `Bearer ${url.hash.slice(1)}`;
    assert.equal((await fetch(`${url.origin}/history`)).status, 401);
    assert.equal((await fetch(`${url.origin}/meeting?id=2`)).status, 401);
    const list = await fetch(`${url.origin}/history`, { headers: { authorization } });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).meetings[0].title, 'Rapat selesai');
    const detail = await fetch(`${url.origin}/meeting?id=2`, { headers: { authorization } });
    assert.equal(detail.status, 200);
    assert.deepEqual(await detail.json(), { meeting: {
      id: 2, title: 'Rapat selesai', notes: 'Catatan akhir', transcript: 'Transkrip akhir',
      recap: 'Rangkuman akhir', answers: [{ question: 'Apa?', answer: 'Itu.' }],
    } });
    assert.equal((await fetch(`${url.origin}/meeting?id=3`, { headers: { authorization } })).status, 404);
    assert.equal((await fetch(`${url.origin}/meeting?id=nope`, { headers: { authorization } })).status, 400);
    mirror.reset();
    assert.equal((await fetch(`${url.origin}/history`, { headers: { authorization } })).status, 401);
  } finally {
    await mirror.stop();
  }
});

test('Phone Mirror streams state changes and partial answer tokens over the paired event stream', async () => {
  let meeting = { id: 1, title: 'Rapat', transcript: 'Awal', lastAnswer: '' };
  const mirror = createPhoneMirror({
    port: 0,
    state: () => meeting,
    action: async (value, progress) => {
      assert.equal(value.action, 'ask');
      progress('Jawaban ');
      progress('Jawaban sebagian');
      meeting = { ...meeting, lastAnswer: 'Jawaban **sebagian**' };
    },
  });
  let controller;
  let pump;
  try {
    await mirror.configure(true, false);
    const url = new URL((await mirror.pair('127.0.0.1')).link);
    const authorization = `Bearer ${url.hash.slice(1)}`;
    const eventsUrl = `${url.origin}/events`;
    assert.equal((await fetch(eventsUrl)).status, 401);
    controller = new AbortController();
    const response = await fetch(eventsUrl, { headers: { authorization }, signal: controller.signal });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const events = [];
    let buffer = '';
    let ended = false;
    let streamError;
    pump = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary;
          while ((boundary = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const data = frame.split('\n').filter(line => line.startsWith('data:'))
              .map(line => line.slice(5).trim()).join('\n');
            if (data) events.push(JSON.parse(data));
          }
        }
      } catch (error) {
        streamError = error;
      } finally {
        ended = true;
      }
    })();
    async function waitUntil(predicate, description) {
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline) {
        if (predicate()) return;
        if (streamError && !ended) throw streamError;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`Timed out: ${description}`);
    }
    await waitUntil(() => events.some(event => event.type === 'state' && event.meeting?.title === 'Rapat'), 'initial snapshot');
    meeting = { ...meeting, transcript: 'Pembaruan transkrip' };
    await waitUntil(() => events.some(event => event.type === 'state' && event.meeting?.transcript === 'Pembaruan transkrip'), 'state update');
    const actionResponse = await fetch(`${url.origin}/action`, {
      method: 'POST', headers: { authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ask', question: 'Apa?', id: 1 }),
    });
    assert.equal(actionResponse.status, 200);
    await waitUntil(() => events.some(event => event.type === 'progress' && event.text === 'Jawaban sebagian'), 'partial answer token event');
    const partial = events.find(event => event.type === 'progress' && event.text === 'Jawaban sebagian');
    assert.equal(partial.id, 1);
    await waitUntil(() => events.some(event => event.type === 'state' && event.meeting?.lastAnswer === 'Jawaban **sebagian**'), 'final answer state');
    mirror.reset();
    await waitUntil(() => ended, 'event stream closes when pairing is reset');
    assert.equal((await fetch(eventsUrl, { headers: { authorization } })).status, 401);
  } finally {
    controller?.abort();
    await pump?.catch(() => {});
    await mirror.stop();
  }
});
