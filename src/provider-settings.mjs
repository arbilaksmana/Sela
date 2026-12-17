import { readFile, rename, writeFile } from 'node:fs/promises';
import { cloudJson, llmConfig, modelConfig, speechConfig } from './cloud.mjs';
import { whisperEndpoint } from './speech.mjs';

export async function providerModels(config, request = fetch) {
  let url;
  try { url = new URL(config.endpoint); } catch { throw new Error('Daftar model tidak tersedia.'); }
  if (!url.pathname.endsWith('/chat/completions')) throw new Error('Daftar model tidak tersedia.');
  url.pathname = `${url.pathname.slice(0, -'/chat/completions'.length)}/models`;
  url.search = '';
  url.hash = '';
  const data = await cloudJson(url.href, {
    method: 'GET',
    headers: { Accept: 'application/json', ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}) },
    signal: AbortSignal.timeout(8_000),
  }, config.local ? 'Model lokal' : 'LLM cloud', request);
  const ids = Array.isArray(data?.data) ? data.data.map(item => item?.id) : [];
  const models = [...new Set(ids.filter(id => typeof id === 'string' && /^[\w./:-]{1,200}$/.test(id)))].slice(0, 100);
  if (!models.length) throw new Error('Daftar model tidak tersedia.');
  return models;
}

const defaults = {
  llm: { kind: 'env', baseUrl: '', model: '' },
  speech: { kind: 'env' },
};

function field(input, max) {
  if (typeof input !== 'string' || input.length > max || /[\x00-\x1f\x7f]/.test(input)) {
    throw new Error('Periksa isian pengaturan provider.');
  }
  return input.trim();
}

export function providerSettings(path, storage, env = process.env) {
  let saved;
  let updating = false;

  async function load() {
    if (saved) return saved;
    try {
      return saved = { ...defaults, ...JSON.parse(await readFile(path, 'utf8')) };
    } catch (error) {
      if (error.code === 'ENOENT') return defaults;
      throw new Error('Pengaturan provider tidak dapat dibaca. Periksa file pengaturan lokal.');
    }
  }

  async function secret(entry) {
    if (!entry.secret) return '';
    try {
      const { result } = await storage.decryptStringAsync(Buffer.from(entry.secret, 'base64'));
      return result;
    } catch {
      throw new Error('API key tersimpan tidak dapat dibaca. Isi kembali di Pengaturan.');
    }
  }

  async function protect(key) {
    if (!await storage.isAsyncEncryptionAvailable() ||
        (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) {
      throw new Error('Penyimpanan kunci sistem tidak tersedia. Gunakan variabel lingkungan.');
    }
    return (await storage.encryptStringAsync(key)).toString('base64');
  }

  async function view() {
    const { llm, speech } = await load();
    return {
      llm: { kind: llm.kind, baseUrl: llm.baseUrl, model: llm.model, hasKey: Boolean(llm.secret) },
      speech: { kind: speech.kind, hasKey: Boolean(speech.secret), endpoint: speech.endpoint ?? '' },
    };
  }

  return {
    view,
    async llm() {
      const { llm } = await load();
      if (llm.kind === 'env') return llmConfig(env);
      return modelConfig({ ...llm, local: llm.kind === 'local', key: await secret(llm) });
    },
    async speech() {
      const { speech } = await load();
      if (speech.kind === 'env') return speechConfig(env);
      if (speech.kind === 'whisper') return { provider: 'whisper', endpoint: whisperEndpoint(speech.endpoint) };
      return { provider: speech.kind, key: await secret(speech) };
    },
    async save(section, values) {
      if (updating) throw new Error('Tunggu sampai pengaturan selesai disimpan.');
      updating = true;
      try {
        const current = await load();
        const kind = values?.kind;
        let next;
        if (section === 'llm' && ['env', 'cloud', 'local'].includes(kind)) {
          if (kind === 'env') next = defaults.llm;
          else {
            const baseUrl = field(values.baseUrl, 500);
            const model = field(values.model, 200);
            const key = kind === 'local' ? '' : field(values.key, 2_000);
            const existing = current.llm.kind === kind && current.llm.baseUrl === baseUrl && current.llm.secret;
            modelConfig({ baseUrl, model, local: kind === 'local', key: key || existing });
            next = { kind, baseUrl, model, ...(kind === 'cloud' ? { secret: key ? await protect(key) : existing } : {}) };
          }
        } else if (section === 'speech' && ['env', 'groq', 'deepgram', 'whisper'].includes(kind)) {
          if (kind === 'env') next = defaults.speech;
          else if (kind === 'whisper') next = { kind, endpoint: whisperEndpoint(field(values.endpoint, 500)) };
          else {
            const key = field(values.key, 2_000);
            const existing = current.speech.kind === kind && current.speech.secret;
            if (!key && !existing) throw new Error('Isi API key provider transkripsi.');
            next = { kind, secret: key ? await protect(key) : existing };
          }
        } else {
          throw new Error('Provider tidak dikenal.');
        }
        const updated = { ...current, [section]: next };
        await writeFile(`${path}.tmp`, JSON.stringify(updated), { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        saved = updated;
        return view();
      } finally {
        updating = false;
      }
    },
  };
}
