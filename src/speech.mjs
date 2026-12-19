import { cloudJson } from './cloud.mjs';

const sampleRate = 16_000;
export function whisperEndpoint(value) {
  const error = () => new Error('Gunakan alamat Whisper lokal seperti http://127.0.0.1:8080/inference tanpa kredensial, query, atau fragmen.');
  if (typeof value !== 'string' || value.length > 500) throw error();
  let url;
  try { url = new URL(value); } catch { throw error(); }
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.href.includes('?') || url.href.includes('#') ||
      !url.pathname.endsWith('/inference')) throw error();
  return url.href;
}

export function customSpeechConfig({ baseUrl, model, key } = {}) {
  const urlError = () => new Error('Gunakan URL HTTPS endpoint transkripsi, misalnya https://api.openai.com/v1, tanpa kredensial, query, atau fragmen.');
  if (typeof baseUrl !== 'string' || baseUrl.length > 500) throw urlError();
  let url;
  try { url = new URL(baseUrl); } catch { throw urlError(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw urlError();
  if (typeof model !== 'string' || !/^[\w./:-]{1,200}$/.test(model.trim())) {
    throw new Error('Masukkan ID model transkripsi, misalnya whisper-1.');
  }
  if (typeof key !== 'string' || !key || key.length > 2_000) throw new Error('Isi API key provider transkripsi.');
  url.pathname = `${url.pathname.replace(/\/+$/, '').replace(/\/audio\/transcriptions$/, '')}/audio/transcriptions`;
  return { provider: 'custom', endpoint: url.href, model: model.trim(), key };
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length];
}

export function applyDictionary(text, dictionary) {
  if (typeof text !== 'string' || !Array.isArray(dictionary) || !dictionary.length) return text;
  let result = text;
  const terms = [];
  for (const raw of dictionary) {
    if (typeof raw !== 'string') continue;
    const term = raw.trim();
    if (term.length < 2 || terms.some(item => item.toLowerCase() === term.toLowerCase())) continue;
    terms.push(term);
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    result = result.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'giu'), term);
  }
  const fuzzy = terms.filter(term => term.length >= 6);
  if (!fuzzy.length) return result;
  return result.replace(/[\p{L}\p{N}]+/gu, word => {
    if (word.length < 5) return word;
    const lower = word.toLowerCase();
    for (const term of fuzzy) {
      if (lower === term.toLowerCase()) return term;
      if (Math.abs(word.length - term.length) <= 1 && editDistance(lower, term.toLowerCase()) <= 1) return term;
    }
    return word;
  });
}

export async function testSpeech(config, request = fetch) {
  if (config?.provider === 'groq') {
    await cloudJson('https://api.groq.com/openai/v1/models', {
      method: 'GET', headers: { Authorization: `Bearer ${config.key}` }, signal: AbortSignal.timeout(8_000),
    }, 'Groq', request);
    return { ok: true, message: 'Terhubung ke Groq. Kredensial diterima.' };
  }
  if (config?.provider === 'deepgram') {
    await cloudJson('https://api.deepgram.com/v1/projects', {
      method: 'GET', headers: { Authorization: `Token ${config.key}` }, signal: AbortSignal.timeout(8_000),
    }, 'Deepgram', request);
    return { ok: true, message: 'Terhubung ke Deepgram. Kredensial diterima.' };
  }
  if (config?.provider === 'whisper') {
    const endpoint = whisperEndpoint(config.endpoint);
    try {
      const response = await request(endpoint, { method: 'GET', signal: AbortSignal.timeout(8_000) });
      return { ok: true, message: `Server Whisper lokal dapat dihubungi (HTTP ${response.status}).` };
    } catch (error) {
      if (error.name === 'TimeoutError') throw new Error('Whisper lokal terlalu lama merespons.');
      throw new Error('Whisper lokal tidak dapat dihubungi. Pastikan whisper-server berjalan.');
    }
  }
  if (config?.provider === 'custom') {
    const models = new URL(customSpeechConfig({ baseUrl: config.endpoint, model: config.model, key: config.key }).endpoint);
    models.pathname = models.pathname.replace(/\/audio\/transcriptions$/, '/models');
    await cloudJson(models.href, {
      method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${config.key}` },
      signal: AbortSignal.timeout(8_000),
    }, 'Transkripsi cloud', request);
    return { ok: true, message: 'Terhubung ke endpoint transkripsi. Kredensial diterima.' };
  }
  throw new Error('Provider transkripsi tidak dikenal.');
}

export function encodeWave(pcm) {
  if (!(pcm instanceof ArrayBuffer) || pcm.byteLength < 2 || pcm.byteLength > 16 * sampleRate * 2 || pcm.byteLength % 2) {
    throw new Error('Potongan audio tidak valid.');
  }
  const output = Buffer.allocUnsafe(44 + pcm.byteLength);
  output.write('RIFF', 0);
  output.writeUInt32LE(output.length - 8, 4);
  output.write('WAVEfmt ', 8);
  output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20);
  output.writeUInt16LE(1, 22);
  output.writeUInt32LE(sampleRate, 24);
  output.writeUInt32LE(sampleRate * 2, 28);
  output.writeUInt16LE(2, 32);
  output.writeUInt16LE(16, 34);
  output.write('data', 36);
  output.writeUInt32LE(pcm.byteLength, 40);
  Buffer.from(pcm).copy(output, 44);
  return output;
}

export async function transcribeChunk(pcm, { provider, key, endpoint, model, dictionary }, request = fetch) {
  const wave = encodeWave(pcm);
  const signal = AbortSignal.timeout(30_000);
  let text;
  if (provider === 'deepgram') {
    const data = await cloudJson('https://api.deepgram.com/v1/listen?model=nova-3&detect_language=true&punctuate=true', {
      method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': 'audio/wav' }, body: wave, signal,
    }, 'Deepgram', request);
    text = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  } else if (provider === 'groq' || provider === 'whisper' || provider === 'custom') {
    const body = new FormData();
    body.set('file', new Blob([wave], { type: 'audio/wav' }), 'speech.wav');
    body.set('response_format', 'json');
    const local = provider === 'whisper';
    if (provider === 'groq') body.set('model', 'whisper-large-v3-turbo');
    if (provider === 'custom') body.set('model', model);
    const target = local ? whisperEndpoint(endpoint)
      : provider === 'custom' ? customSpeechConfig({ baseUrl: endpoint, model, key }).endpoint
        : 'https://api.groq.com/openai/v1/audio/transcriptions';
    const data = await cloudJson(target, {
      method: 'POST', ...(local ? {} : { headers: { Authorization: `Bearer ${key}` } }), body, signal,
    }, local ? 'Whisper lokal' : provider === 'custom' ? 'Transkripsi cloud' : 'Groq', request);
    text = data?.text;
  } else {
    throw new Error('Pilih provider transkripsi yang tersedia.');
  }
  if (typeof text !== 'string' || text.length > 10_000) throw new Error('Respons transkripsi tidak valid.');
  return applyDictionary(text.trim(), dictionary);
}
