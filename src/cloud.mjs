export function llmConfig(env = process.env) {
  const raw = env.SELA_LLM_BASE_URL?.trim();
  const model = env.SELA_LLM_MODEL?.trim();
  const key = env.SELA_LLM_API_KEY?.trim();
  if (!raw || !model || !key) throw new Error('Pilih model di Pengaturan, atau atur variabel lingkungan SELA_LLM.');
  return modelConfig({ baseUrl: raw, model, key, local: false });
}

export function modelConfig({ baseUrl, model, key, local }) {
  if (!model || model.length > 200) throw new Error('Isi ID model, maksimum 200 karakter.');
  let url;
  try { url = new URL(baseUrl); } catch { throw new Error('URL dasar model tidak valid.'); }
  const validOrigin = local
    ? ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', '[::1]'].includes(url.hostname)
    : url.protocol === 'https:';
  if (!validOrigin || url.username || url.password || url.search || url.hash) {
    throw new Error(local
      ? 'Gunakan alamat loopback 127.0.0.1 atau [::1] tanpa kredensial, query, atau fragmen.'
      : 'Gunakan URL HTTPS tanpa kredensial, query, atau fragmen.');
  }
  if (!local && !key) throw new Error('Isi API key untuk menghubungkan model cloud.');
  url.pathname = `${url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/chat/completions`;
  return { endpoint: url.href, model, key: local ? '' : key, local };
}

export function withModel(config, model) {
  if (typeof model !== 'string' || !/^[\w./:-]{1,200}$/.test(model)) throw new Error('Pilih model yang tersedia.');
  return { ...config, model };
}

export function speechConfig(env = process.env) {
  const provider = env.SELA_SPEECH_PROVIDER?.trim() || 'groq';
  if (provider !== 'groq' && provider !== 'deepgram') throw new Error('SELA_SPEECH_PROVIDER harus groq atau deepgram.');
  const keyName = provider === 'groq' ? 'GROQ_API_KEY' : 'DEEPGRAM_API_KEY';
  const key = env[keyName]?.trim();
  if (!key) throw new Error(`Atur transkripsi di Pengaturan, atau isi ${keyName}.`);
  return { provider, key };
}

export async function cloudResponse(endpoint, options, label, request) {
  let response;
  try { response = await request(endpoint, { ...options, redirect: 'error' }); }
  catch (error) {
    if (error.name === 'TimeoutError') throw new Error(`${label} terlalu lama merespons.`);
    throw new Error(`${label} tidak dapat dihubungi. Periksa koneksi dan konfigurasi.`);
  }
  if (response.status === 401 || response.status === 403) throw new Error(`${label} menolak akses. Periksa API key dan izin.`);
  if (response.status === 429) throw new Error(`${label} membatasi permintaan. Periksa kuota API.`);
  if (!response.ok) throw new Error(`${label} gagal memproses permintaan (HTTP ${response.status}).`);
  return response;
}

export async function cloudJson(endpoint, options, label, request) {
  const response = await cloudResponse(endpoint, options, label, request);
  try { return await response.json(); }
  catch { throw new Error(`${label} mengirim respons yang tidak valid.`); }
}
