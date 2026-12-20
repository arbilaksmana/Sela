import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { providerSettings, providerModels } from '../src/provider-settings.mjs';
import { applyDictionary } from '../src/speech.mjs';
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

test('background model, response language, and speech dictionary are stored and validated', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-providers-extra-'));
  const path = join(dir, 'providers.json');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  const saved = providerSettings(path, storage, {});
  try {
    const view = await saved.save('llm', {
      kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'main-model',
      backgroundModel: 'fast-model', responseLanguage: 'id',
    });
    assert.equal(view.llm.backgroundModel, 'fast-model');
    assert.equal(view.llm.responseLanguage, 'id');
    await saved.save('speech', { kind: 'groq', key: 'speech-secret', dictionary: 'Nina, Sela Apps\nprofesional' });
    assert.deepEqual((await saved.view()).speech.dictionary, ['Nina', 'Sela Apps', 'profesional']);
    assert.deepEqual((await saved.speech()).dictionary, ['Nina', 'Sela Apps', 'profesional']);
    await saved.save('speech', { kind: 'groq', key: '', dictionary: '  , budi , budi,  ,' });
    assert.deepEqual((await saved.view()).speech.dictionary, ['budi']);
    await saved.save('speech', { kind: 'groq', key: '', dictionary: ['Budi', 'budi'] });
    assert.deepEqual((await saved.view()).speech.dictionary, ['Budi']);
    await assert.rejects(saved.save('speech', { kind: 'groq', key: 'k', dictionary: 'a' }), /2-60 karakter/);
    await assert.rejects(saved.save('llm', {
      kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'main-model', responseLanguage: 'sp',
    }), /bahasa jawaban/);
    await assert.rejects(saved.save('llm', {
      kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'main-model', backgroundModel: 'bad model',
    }), /model latar/);
    await assert.rejects(saved.save('speech', {
      kind: 'groq', key: 'k', dictionary: [123],
    }), /kamus/i);
    await assert.rejects(saved.save('speech', {
      kind: 'groq', key: 'k', dictionary: Array.from({ length: 51 }, (_, index) => `term${index}`).join(','),
    }), /50 istilah/);
    const test = await saved.test('llm', async url => {
      assert.equal(url, 'http://127.0.0.1:11434/v1/models');
      return Response.json({ data: [{ id: 'a' }, { id: 'b' }] });
    });
    assert.equal(test.ok, true);
    assert.match(test.message, /2 model/);
    const speechTest = await saved.test('speech', async (url, options) => {
      assert.equal(url, 'https://api.groq.com/openai/v1/models');
      assert.equal(options?.method, 'GET');
      return Response.json({ data: [] });
    });
    assert.equal(speechTest.ok, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  assert.equal(applyDictionary('kubernetis untuk nina', ['Nina', 'Kubernetes']), 'Kubernetes untuk Nina');
});

test('custom cloud speech stores its key safely, reuses it for the same endpoint and model, and resolves /audio/transcriptions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-providers-speech-'));
  const path = join(dir, 'providers.json');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  const saved = providerSettings(path, storage, {});
  try {
    const custom = {
      kind: 'custom', baseUrl: 'https://speech.example/v1', model: 'whisper-1', key: 'custom-speech-key',
      dictionary: 'Nina, Cedar',
    };
    const view = await saved.save('speech', custom);
    assert.equal(view.speech.kind, 'custom');
    assert.equal(view.speech.hasKey, true);
    assert.equal(view.speech.baseUrl, 'https://speech.example/v1');
    assert.equal(view.speech.model, 'whisper-1');
    assert.equal(JSON.stringify(view).includes('custom-speech-key'), false);
    assert.equal((await readFile(path, 'utf8')).includes('custom-speech-key'), false);
    const resolved = await saved.speech();
    assert.equal(resolved.provider, 'custom');
    assert.equal(resolved.endpoint, 'https://speech.example/v1/audio/transcriptions');
    assert.equal(resolved.model, 'whisper-1');
    assert.equal(resolved.key, 'custom-speech-key');
    assert.deepEqual(resolved.dictionary, ['Nina', 'Cedar']);
    await saved.save('speech', { ...custom, key: '' });
    assert.equal((await saved.speech()).key, 'custom-speech-key');
    await assert.rejects(saved.save('speech', { ...custom, baseUrl: 'https://other.example/v1', key: '' }), /Isi API key/);
    await assert.rejects(saved.save('speech', { ...custom, baseUrl: 'http://speech.example/v1' }), /URL HTTPS/);
    const tested = await saved.test('speech', async (url, options) => {
      assert.equal(url, 'https://speech.example/v1/models');
      assert.equal(options.headers.Authorization, 'Bearer custom-speech-key');
      return Response.json({ data: [{ id: 'whisper-1' }] });
    });
    assert.equal(tested.ok, true);
    assert.match(tested.message, /endpoint transkripsi/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('fresh profile defaults to in-app forms; env round-trips and envReady reflects variables', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-providers-env-'));
  const path = join(dir, 'providers.json');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  try {
    const fresh = providerSettings(path, storage, {});
    const view = await fresh.view();
    assert.equal(view.llm.kind, 'cloud');
    assert.equal(view.speech.kind, 'groq');
    assert.equal(view.llm.envReady, false);
    assert.equal(view.speech.envReady, false);
    await fresh.save('llm', { kind: 'env' });
    await fresh.save('speech', { kind: 'env', dictionary: 'Nina' });
    const saved = await fresh.view();
    assert.equal(saved.llm.kind, 'env');
    assert.equal(saved.speech.kind, 'env');
    const reloaded = providerSettings(path, storage, {
      SELA_LLM_BASE_URL: 'https://env.example/v1', SELA_LLM_MODEL: 'env-model', SELA_LLM_API_KEY: 'env-key',
      GROQ_API_KEY: 'env-groq',
    });
    const ready = await reloaded.view();
    assert.equal(ready.llm.envReady, true);
    assert.equal(ready.speech.envReady, true);
    assert.equal((await reloaded.llm()).model, 'env-model');
    assert.equal((await reloaded.speech()).provider, 'groq');
    const missing = providerSettings(path, storage, {});
    const notReady = await missing.view();
    assert.equal(notReady.llm.kind, 'env');
    assert.equal(notReady.llm.envReady, false);
    assert.equal(notReady.speech.envReady, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('embedding provider stores its key encrypted and resolves an OpenAI-compatible endpoint', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-providers-embedding-'));
  const path = join(dir, 'providers.json');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async value => Buffer.from(value).reverse(),
    decryptStringAsync: async buffer => ({ result: Buffer.from(buffer).reverse().toString() }),
  };
  const saved = providerSettings(path, storage, {});
  try {
    const input = {
      kind: 'openai', baseUrl: 'https://embed.example/v1', model: 'text-embedding-3-small', key: 'embed-secret',
    };
    const view = await saved.save('embedding', input);
    assert.deepEqual(view.embedding, {
      kind: 'openai', baseUrl: 'https://embed.example/v1', model: 'text-embedding-3-small', hasKey: true,
    });
    assert.equal((await readFile(path, 'utf8')).includes('embed-secret'), false);
    assert.deepEqual(await saved.embedding(), {
      endpoint: 'https://embed.example/v1/embeddings', model: 'text-embedding-3-small', key: 'embed-secret',
    });
    await saved.save('embedding', { ...input, key: '' });
    assert.equal((await saved.embedding()).key, 'embed-secret');
    await assert.rejects(saved.save('embedding', { ...input, baseUrl: 'https://other.example/v1', key: '' }), /API key/);
    await assert.rejects(saved.save('embedding', { ...input, baseUrl: 'http://embed.example/v1' }), /URL HTTPS/);
    await saved.save('embedding', { kind: 'none' });
    assert.equal(await saved.embedding(), null);
    assert.equal((await saved.view()).embedding.kind, 'none');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
