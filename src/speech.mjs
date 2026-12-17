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

export async function transcribeChunk(pcm, { provider, key, endpoint }, request = fetch) {
  const wave = encodeWave(pcm);
  const signal = AbortSignal.timeout(30_000);
  let text;
  if (provider === 'deepgram') {
    const data = await cloudJson('https://api.deepgram.com/v1/listen?model=nova-3&detect_language=true&punctuate=true', {
      method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': 'audio/wav' }, body: wave, signal,
    }, 'Deepgram', request);
    text = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  } else if (provider === 'groq' || provider === 'whisper') {
    const body = new FormData();
    body.set('file', new Blob([wave], { type: 'audio/wav' }), 'speech.wav');
    body.set('response_format', 'json');
    const local = provider === 'whisper';
    if (!local) body.set('model', 'whisper-large-v3-turbo');
    const data = await cloudJson(local ? whisperEndpoint(endpoint) : 'https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', ...(local ? {} : { headers: { Authorization: `Bearer ${key}` } }), body, signal,
    }, local ? 'Whisper lokal' : 'Groq', request);
    text = data?.text;
  } else {
    throw new Error('Pilih provider transkripsi yang tersedia.');
  }
  if (typeof text !== 'string' || text.length > 10_000) throw new Error('Respons transkripsi tidak valid.');
  return text.trim();
}
