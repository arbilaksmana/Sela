import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { providerSettings, providerModels } from '../src/provider-settings.mjs';
import { withModel } from '../src/cloud.mjs';

test('a stored cloud key survives a model change but never follows a new endpoint', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-providers-'));
  const path = join(dir, 'providers.json');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  const saved = providerSettings(path, storage, {});
  try {
    const cloud = { kind: 'cloud', baseUrl: 'https://first.example/v1', model: 'one', key: 'test-key' };
    const view = await saved.save('llm', cloud);
    assert.equal(view.llm.hasKey, true);
    assert.equal(JSON.stringify(view).includes('test-key'), false);
    assert.equal((await readFile(path, 'utf8')).includes('test-key'), false);
    const reloaded = providerSettings(path, storage, {});
    await reloaded.save('llm', { ...cloud, model: 'two', key: '' });
    assert.equal((await reloaded.llm()).key, 'test-key');
    await assert.rejects(reloaded.save('llm', { ...cloud, baseUrl: 'https://other.example/v1', key: '' }), /Isi API key/);
    assert.equal((await reloaded.llm()).endpoint, 'https://first.example/v1/chat/completions');
    await assert.rejects(reloaded.save('llm', { ...cloud, kind: 'local', baseUrl: 'http://other.example/v1' }), /loopback/);
    await reloaded.save('llm', { ...cloud, kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1' });
    assert.equal((await reloaded.llm()).key, '');
    assert.equal((await reloaded.view()).llm.hasKey, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('fallback provider is stored, protected, and returned alongside the primary model', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-providers-'));
  const path = join(dir, 'providers.json');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  const saved = providerSettings(path, storage, {});
  try {
    const cloud = {
      kind: 'cloud', baseUrl: 'https://first.example/v1', model: 'one', key: 'test-key',
      fallbackKind: 'cloud', fallbackBaseUrl: 'https://backup.example/v1',
      fallbackModel: 'backup-model', fallbackKey: 'fallback-secret',
    };
    const view = await saved.save('llm', cloud);
    assert.equal(view.llm.fallback.kind, 'cloud');
    assert.equal(view.llm.fallback.hasKey, true);
    assert.equal(JSON.stringify(view).includes('fallback-secret'), false);
    assert.equal((await readFile(path, 'utf8')).includes('fallback-secret'), false);
    const config = await saved.llm();
    assert.equal(config.endpoint, 'https://first.example/v1/chat/completions');
    assert.equal(config.key, 'test-key');
    assert.equal(config.fallback.endpoint, 'https://backup.example/v1/chat/completions');
    assert.equal(config.fallback.key, 'fallback-secret');
    await saved.save('llm', { ...cloud, fallbackKey: '' });
    assert.equal((await saved.llm()).fallback.key, 'fallback-secret');
    await saved.save('llm', { ...cloud, fallbackKind: 'none' });
    assert.equal((await saved.llm()).fallback, undefined);
    await saved.save('llm', {
      ...cloud, fallbackKind: 'local', fallbackBaseUrl: 'http://127.0.0.1:11434/v1',
      fallbackModel: 'local-model', fallbackKey: '',
    });
    const local = await saved.llm();
    assert.equal(local.fallback.endpoint, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(local.fallback.key, '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('provider models are listed from the configured endpoint and answer selection overrides only the model', async () => {
  const calls = [];
  const models = await providerModels({
    endpoint: 'https://models.example/v1/chat/completions', key: 'test-key', local: false, model: 'one',
  }, async (url, options) => {
    calls.push([url, options]);
    assert.equal(url, 'https://models.example/v1/models');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    assert.equal(options.redirect, 'error');
    return Response.json({ data: [{ id: 'one' }, { id: 'two' }, { id: 'two' }, { id: 'bad id' }, { id: 3 }] });
  });
  assert.deepEqual(models, ['one', 'two']);
  assert.equal(calls.length, 1);
  const local = await providerModels({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', key: '', local: true }, async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/v1/models');
    assert.equal(options.headers.Authorization, undefined);
    return Response.json({ data: [{ id: 'llama3.1:8b' }] });
  });
  assert.deepEqual(local, ['llama3.1:8b']);
  await assert.rejects(providerModels({ endpoint: 'https://models.example/v1/chat/completions', key: 'k', local: false },
    async () => Response.json({ data: [] })), /tidak tersedia/);
  await assert.rejects(providerModels({ endpoint: 'https://models.example/v1/other', key: 'k', local: false }), /tidak tersedia/);
  const base = { endpoint: 'https://models.example/v1/chat/completions', model: 'one', key: 'test-key', local: false };
  assert.deepEqual(withModel(base, 'two'), { ...base, model: 'two' });
  assert.equal(base.model, 'one');
  assert.throws(() => withModel(base, 'bad model'), /Pilih model/);
  assert.throws(() => withModel(base, ''), /Pilih model/);
});
