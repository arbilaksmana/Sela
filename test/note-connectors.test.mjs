import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connectorEndpoint, noteConnectors, notePayload } from '../src/note-connectors.mjs';

const meeting = { title: '@here Planning', notes: 'Review <@user>', transcript: 'Private', started_at: 'start', ended_at: 'end' };

test('webhook only includes selected notes and refuses an outdated destination', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-webhook-'));
  const path = join(dir, 'webhook.json');
  const sent = [];
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async data => Buffer.from(data).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  const connector = noteConnectors(path, storage, async (url, options) => {
    assert.equal(options.redirect, 'error');
    sent.push([url, JSON.parse(options.body)]);
    return new Response(null, { status: 204 });
  });
  try {
    const first = await connector.save('webhook', 'https://receiver.example/events?secret=test-key');
    assert.deepEqual(Object.keys(first).sort(), ['host', 'id', 'kind']);
    assert.doesNotMatch(await readFile(path, 'utf8'), /test-key/);
    await connector.send(meeting, first.id, false);
    assert.equal(sent[0][1].notes, meeting.notes);
    assert.equal(sent[0][1].transcript, undefined);
    const second = await connector.save('webhook', 'https://receiver.example/new');
    await assert.rejects(connector.send(meeting, first.id, true), /Tujuan berubah/);
    await connector.send(meeting, second.id, true);
    assert.equal(sent[1][1].transcript, meeting.transcript);
    assert.equal(sent.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Slack restricts the destination and leaves mentions and transcript out of message formatting', () => {
  assert.throws(() => connectorEndpoint('slack', 'https://hooks.slack.com.example/services/T/B/abc'), /hooks.slack.com/);
  assert.throws(() => connectorEndpoint('webhook', 'http://receiver.example/events'), /HTTPS/);
  assert.throws(() => notePayload({ ...meeting, ended_at: null }, 'slack'), /Akhiri rapat/);
  const payload = notePayload(meeting, 'slack', true);
  assert.equal(payload.text, 'Catatan rapat Sela');
  assert.deepEqual(payload.blocks.map(part => part.text.type), ['plain_text', 'plain_text']);
  assert.doesNotMatch(JSON.stringify(payload), /Private/);
});

test('Notion creates a child page at the configured destination without including transcript or storing a clear token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-notion-'));
  const path = join(dir, 'notion.json');
  const token = 'ntn_fixture_only';
  const pageId = '12345678-1234-1234-1234-123456781234';
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async data => Buffer.from(data).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  let payload;
  const connector = noteConnectors(path, storage, async (url, options) => {
    assert.equal(url, 'https://api.notion.com/v1/pages');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.equal(options.headers['Notion-Version'], '2025-09-03');
    assert.equal(options.redirect, 'error');
    payload = JSON.parse(options.body);
    return Response.json({ object: 'page' });
  });
  try {
    await assert.rejects(connector.save('notion', token, 'https://notion.example'), /ID halaman/);
    const config = await connector.save('notion', token, pageId);
    assert.equal(config.pageId, pageId);
    assert.doesNotMatch(JSON.stringify(config), /ntn_fixture_only/);
    assert.doesNotMatch(await readFile(path, 'utf8'), /ntn_fixture_only/);
    const recap = { state: 'ready', body: 'Luncurkan hari Jumat.' };
    await connector.send({ ...meeting, recap }, config.id, true, true);
    assert.deepEqual(payload.parent, { type: 'page_id', page_id: pageId });
    assert.equal(payload.properties.title.title[0].text.content, meeting.title);
    assert.match(payload.children[0].paragraph.rich_text[0].text.content, /Luncurkan hari Jumat/);
    assert.doesNotMatch(JSON.stringify(payload), /Private/);
    await assert.rejects(connector.send({ ...meeting, recap: { ...recap, state: 'stale' } }, config.id, false, true), /Rangkuman berubah/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
