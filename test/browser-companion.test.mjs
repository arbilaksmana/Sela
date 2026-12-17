import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { codingPage } from '../extension/coding-page.mjs';
import { captureQueue, createBrowserCompanion } from '../src/browser-companion.mjs';

test('Browser Companion is write-only, scoped to the paired extension and active meeting', async () => {
  let activeId = 12;
  const queue = captureQueue();
  assert.equal(queue.describe(undefined), null);
  const server = createBrowserCompanion({
    port: 0, active: () => ({ id: activeId }), attach: queue.attach,
  });
  const extension = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const capture = {
    id: activeId, title: 'Panduan internal', text: 'API key: example-key\nKesimpulan: siap.',
    url: 'https://docs.example/page?private=123#draft',
  };
  try {
    const { port } = await server.configure(true);
    const send = (path, data, origin = extension, token) => fetch(`http://127.0.0.1:${port}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(data),
    });
    const code = server.pair();
    assert.equal((await send('pair', { code }, 'https://other.example')).status, 403);
    assert.equal((await send('target', {})).status, 401);
    const paired = await send('pair', { code });
    assert.equal(paired.status, 200);
    const { token } = await paired.json();
    assert.equal((await send('pair', { code })).status, 401);
    assert.equal((await send('capture', capture, 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', token)).status, 401);
    assert.deepEqual(await (await send('target', {}, extension, token)).json(), { id: 12 });
    assert.equal((await send('state', {}, extension, token)).status, 404);
    activeId = 13;
    assert.equal((await send('capture', capture, extension, token)).status, 409);
    assert.equal((await send('capture', { ...capture, id: activeId }, extension, token)).status, 200);
    assert.equal(queue.take(12), undefined);
    const selected = queue.take(13);
    assert.deepEqual(selected.content, {
      title: 'Panduan internal', site: 'docs.example', text: 'API key: [disembunyikan]\nKesimpulan: siap.',
    });
    assert.equal(queue.take(13), undefined);
    selected.settle(false);
    queue.take(13).settle(true);
    assert.equal(queue.describe(13), null);
    server.reset();
    assert.equal((await send('target', {}, extension, token)).status, 401);
  } finally {
    await server.stop();
  }
});

test('Smart Browser requests nothing before authentication, rejects unrelated tabs, and discards late results', async () => {
  const origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  let id = 7;
  const server = createBrowserCompanion({ port: 0, active: () => ({ id }), attach: () => assert.fail('automatic capture cannot enqueue itself') });
  const sockets = [];
  try {
    const { port } = await server.configure(true);
    const post = (route, body, token) => fetch(`http://127.0.0.1:${port}/${route}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const { token } = await (await post('pair', { code: server.pair() })).json();
    async function open(clientOrigin = origin) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/smart`, { origin: clientOrigin });
      sockets.push(ws);
      await once(ws, 'open');
      return ws;
    }
    await assert.rejects(open('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), /403/);
    const invalid = await open();
    const denied = once(invalid, 'close');
    invalid.send(JSON.stringify({ type: 'auth', token: 'x'.repeat(43) }));
    assert.equal((await denied)[0], 1008);

    const client = await open();
    assert.equal(await server.requestCoding(id), null);
    const receive = async () => JSON.parse((await once(client, 'message'))[0]);
    let message = receive();
    client.send(JSON.stringify({ type: 'auth', token }));
    assert.deepEqual(await message, { type: 'ready' });

    const coding = { title: 'Intervals', text: 'Merge intervals.', url: 'https://leetcode.com/problems/merge-intervals/?draft=private',
      run: { status: 'Wrong Answer', output: 'x', expected: 'y', logins: 'private', error: 'API key: hidden-fixture' } };
    const result = (requestId, value) => client.send(JSON.stringify({ type: 'capture-result', requestId, result: value }));
    const nextRequest = async () => {
      const capture = receive();
      const pending = server.requestCoding(id);
      const request = await capture;
      assert.deepEqual(Object.keys(request).sort(), ['requestId', 'type']);
      return { pending, requestId: request.requestId };
    };
    const first = await nextRequest();
    result(first.requestId, { ...coding, url: 'https://not-leetcode.example/problems/merge-intervals/' });
    assert.equal(await first.pending, null);
    const second = await nextRequest();
    result(first.requestId, coding);
    result(second.requestId, coding);
    assert.deepEqual(await second.pending, {
      title: 'Intervals', site: 'leetcode.com', text: 'Merge intervals.',
      run: { status: 'Wrong Answer', output: 'x', expected: 'y', error: 'API key: [disembunyikan]' },
    });
    const third = await nextRequest();
    id++;
    result(third.requestId, coding);
    assert.equal(await third.pending, null);
    const fourth = await nextRequest();
    assert.equal((await post('disconnect', {}, token)).status, 200);
    assert.equal(await fourth.pending, null);
    assert.equal(server.status().smart, false);
    assert.equal((await post('target', {}, token)).status, 401);
  } finally {
    for (const ws of sockets) ws.terminate();
    await server.stop();
  }
});

test('coding pages are limited to HTTPS exercise paths on the approved sites', () => {
  assert.equal(codingPage('https://leetcode.com/problems/sum/description/?ticket=private').path, '/problems/sum/description');
  assert.equal(codingPage('https://www.hackerrank.com/challenges/solve-me-first/problem').slug, 'solve-me-first');
  for (const url of ['http://leetcode.com/problems/sum', 'https://leetcode.com:999/problems/sum', 'https://x.leetcode.com/problems/sum',
    'https://leetcode.com@other.test/problems/sum', 'https://leetcode.com/discuss/sum', 'https://www.hackerrank.com/tests/secret']) {
    assert.equal(codingPage(url), null, url);
  }
});
