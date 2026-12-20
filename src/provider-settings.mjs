import { readFile, rename, writeFile } from 'node:fs/promises';
import { cloudJson, llmConfig, modelConfig, speechConfig } from './cloud.mjs';
import { customSpeechConfig, testSpeech, whisperEndpoint } from './speech.mjs';
import { embeddingConfig } from './history-embeddings.mjs';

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
  llm: { kind: 'cloud', baseUrl: '', model: '', backgroundModel: '', responseLanguage: 'auto' },
  llmFallback: { kind: 'none', baseUrl: '', model: '' },
  speech: { kind: 'groq', dictionary: [], baseUrl: '', model: '' },
  embedding: { kind: 'none', baseUrl: '', model: '' },
};

function parseDictionary(value) {
  if (value === undefined || value === null) return [];
  const terms = [];
  const add = raw => {
    if (typeof raw !== 'string') throw new Error('Kamus istilah tidak valid.');
    const term = raw.trim();
    if (!term) return;
    if (term.length < 2 || term.length > 60) throw new Error('Setiap istilah kamus harus 2-60 karakter.');
    if (terms.some(item => item.toLowerCase() === term.toLowerCase())) return;
    terms.push(term);
    if (terms.length > 50) throw new Error('Maksimum 50 istilah kamus.');
  };
  if (Array.isArray(value)) {
    for (const item of value) add(item);
  } else if (typeof value === 'string') {
    for (const item of value.split(/[\n,;]+/)) add(item);
  } else {
    throw new Error('Kamus istilah tidak valid.');
  }
  return terms;
}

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
      const parsed = JSON.parse(await readFile(path, 'utf8'));
      return saved = {
        ...defaults, ...parsed,
        llm: { ...defaults.llm, ...(parsed?.llm ?? {}) },
        llmFallback: { ...defaults.llmFallback, ...(parsed?.llmFallback ?? {}) },
        speech: {
          ...defaults.speech, ...(parsed?.speech ?? {}),
          dictionary: Array.isArray(parsed?.speech?.dictionary) ? parsed.speech.dictionary : [],
        },
        embedding: { ...defaults.embedding, ...(parsed?.embedding ?? {}) },
      };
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
    const { llm, llmFallback, speech, embedding } = await load();
    return {
      llm: {
        kind: llm.kind, baseUrl: llm.baseUrl, model: llm.model, hasKey: Boolean(llm.secret),
        backgroundModel: llm.backgroundModel ?? '', responseLanguage: llm.responseLanguage ?? 'auto',
        envReady: Boolean(env.SELA_LLM_BASE_URL?.trim() && env.SELA_LLM_MODEL?.trim() && env.SELA_LLM_API_KEY?.trim()),
        fallback: {
          kind: llmFallback.kind, baseUrl: llmFallback.baseUrl,
          model: llmFallback.model, hasKey: Boolean(llmFallback.secret),
        },
      },
      speech: {
        kind: speech.kind, hasKey: Boolean(speech.secret), endpoint: speech.endpoint ?? '',
        baseUrl: speech.baseUrl ?? '', model: speech.model ?? '',
        dictionary: Array.isArray(speech.dictionary) ? speech.dictionary : [],
        envReady: Boolean((env.SELA_SPEECH_PROVIDER?.trim() || 'groq') === 'deepgram'
          ? env.DEEPGRAM_API_KEY?.trim() : env.GROQ_API_KEY?.trim()),
      },
      embedding: {
        kind: embedding.kind, baseUrl: embedding.baseUrl ?? '', model: embedding.model ?? '',
        hasKey: Boolean(embedding.secret),
      },
    };
  }

  async function resolveLlm() {
    const { llm, llmFallback } = await load();
    const primary = llm.kind === 'env'
      ? llmConfig(env)
      : modelConfig({ ...llm, local: llm.kind === 'local', key: await secret(llm) });
    if (!llmFallback || llmFallback.kind === 'none') return primary;
    const fallback = modelConfig({
      ...llmFallback, local: llmFallback.kind === 'local', key: await secret(llmFallback),
    });
    return { ...primary, fallback };
  }

  async function resolveEmbedding() {
    const { embedding } = await load();
    if (embedding.kind !== 'openai') return null;
    const config = embeddingConfig({ endpoint: embedding.baseUrl, model: embedding.model });
    return { ...config, key: await secret(embedding) };
  }

  async function resolveSpeech() {
    const { speech } = await load();
    const dictionary = Array.isArray(speech.dictionary) ? speech.dictionary : [];
    if (speech.kind === 'env') return { ...speechConfig(env), dictionary };
    if (speech.kind === 'whisper') return { provider: 'whisper', endpoint: whisperEndpoint(speech.endpoint), dictionary };
    if (speech.kind === 'custom') {
      const config = customSpeechConfig({ baseUrl: speech.baseUrl, model: speech.model, key: await secret(speech) });
      return { ...config, dictionary };
    }
    return { provider: speech.kind, key: await secret(speech), dictionary };
  }

  return {
    view,
    llm: resolveLlm,
    speech: resolveSpeech,
    embedding: resolveEmbedding,
    async test(section, request = fetch) {
      if (section === 'llm') {
        const models = await providerModels(await resolveLlm(), request);
        return { ok: true, message: `Terhubung. ${models.length} model tersedia.` };
      }
      if (section === 'speech') return testSpeech(await resolveSpeech(), request);
      throw new Error('Provider tidak dikenal.');
    },
    async save(section, values) {
      if (updating) throw new Error('Tunggu sampai pengaturan selesai disimpan.');
      updating = true;
      try {
        const current = await load();
        const kind = values?.kind;
        let next;
        if (section === 'llm' && ['env', 'cloud', 'local'].includes(kind)) {
          const backgroundModel = values?.backgroundModel !== undefined
            ? field(values.backgroundModel, 200) : (current.llm.backgroundModel ?? '');
          if (backgroundModel && !/^[\w./:-]{1,200}$/.test(backgroundModel)) {
            throw new Error('ID model latar tidak valid. Maksimum 200 karakter.');
          }
          if (values?.responseLanguage !== undefined && !['auto', 'id', 'en'].includes(values.responseLanguage)) {
            throw new Error('Pilih bahasa jawaban yang tersedia.');
          }
          const responseLanguage = values?.responseLanguage ?? current.llm.responseLanguage ?? 'auto';
          if (kind === 'env') next = { ...defaults.llm, kind: 'env', backgroundModel, responseLanguage };
          else {
            const baseUrl = field(values.baseUrl, 500);
            const model = field(values.model, 200);
            const key = kind === 'local' ? '' : field(values.key, 2_000);
            const existing = current.llm.kind === kind && current.llm.baseUrl === baseUrl && current.llm.secret;
            modelConfig({ baseUrl, model, local: kind === 'local', key: key || existing });
            next = {
              kind, baseUrl, model, backgroundModel, responseLanguage,
              ...(kind === 'cloud' ? { secret: key ? await protect(key) : existing } : {}),
            };
          }
        } else if (section === 'embedding' && ['none', 'openai'].includes(kind)) {
          if (kind === 'none') next = { kind: 'none', baseUrl: '', model: '' };
          else {
            const baseUrl = field(values.baseUrl, 500);
            const model = field(values.model, 150);
            const key = field(values.key, 2_000);
            const existing = current.embedding?.kind === 'openai' && current.embedding.baseUrl === baseUrl &&
              current.embedding.model === model && current.embedding.secret;
            if (!key && !existing) throw new Error('Isi API key endpoint embedding.');
            embeddingConfig({ endpoint: baseUrl, model });
            next = { kind: 'openai', baseUrl, model, secret: key ? await protect(key) : existing };
          }
        } else if (section === 'speech' && ['env', 'groq', 'deepgram', 'whisper', 'custom'].includes(kind)) {
          const dictionary = values?.dictionary !== undefined
            ? parseDictionary(values.dictionary) : (current.speech.dictionary ?? []);
          if (kind === 'env') next = { ...defaults.speech, kind: 'env', dictionary };
          else if (kind === 'whisper') next = { kind, endpoint: whisperEndpoint(field(values.endpoint, 500)), dictionary };
          else if (kind === 'custom') {
            const baseUrl = field(values.baseUrl, 500);
            const model = field(values.model, 200);
            const key = field(values.key, 2_000);
            const existing = current.speech.kind === kind && current.speech.baseUrl === baseUrl &&
              current.speech.model === model && current.speech.secret;
            if (!key && !existing) throw new Error('Isi API key provider transkripsi.');
            customSpeechConfig({ baseUrl, model, key: key || 'stored' });
            next = { kind, baseUrl, model, secret: key ? await protect(key) : existing, dictionary };
          } else {
            const key = field(values.key, 2_000);
            const existing = current.speech.kind === kind && current.speech.secret;
            if (!key && !existing) throw new Error('Isi API key provider transkripsi.');
            next = { kind, secret: key ? await protect(key) : existing, dictionary };
          }
        } else {
          throw new Error('Provider tidak dikenal.');
        }
        let llmFallback = current.llmFallback ?? defaults.llmFallback;
        if (section === 'llm' && Object.hasOwn(values ?? {}, 'fallbackKind')) {
          const fallbackKind = values?.fallbackKind;
          if (fallbackKind === 'none') llmFallback = defaults.llmFallback;
          else if (['local', 'cloud'].includes(fallbackKind)) {
            const baseUrl = field(values?.fallbackBaseUrl ?? '', 500);
            const model = field(values?.fallbackModel ?? '', 200);
            const key = fallbackKind === 'local' ? '' : field(values?.fallbackKey ?? '', 2_000);
            const existingFallback = current.llmFallback?.kind === fallbackKind &&
              current.llmFallback?.baseUrl === baseUrl && current.llmFallback?.secret;
            modelConfig({ baseUrl, model, local: fallbackKind === 'local', key: key || existingFallback });
            llmFallback = {
              kind: fallbackKind, baseUrl, model,
              ...(fallbackKind === 'cloud' ? { secret: key ? await protect(key) : existingFallback } : {}),
            };
          } else throw new Error('Provider cadangan tidak dikenal.');
        }
        const updated = { ...current, [section]: next, llmFallback };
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
