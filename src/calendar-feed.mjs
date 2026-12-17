import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cloudResponse } from './cloud.mjs';

export function calendarFeedUrl(value) {
  if (typeof value !== 'string' || value.length > 2_000) throw new Error('Tautan kalender tidak valid.');
  let url;
  try { url = new URL(value.trim().replace(/^webcal:/i, 'https:')); }
  catch { throw new Error('Masukkan tautan kalender .ics yang valid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('Gunakan tautan kalender HTTPS atau webcal tanpa kredensial bawaan atau fragmen.');
  }
  return url.href;
}

export function calendarFeed(path, storage, limit, request = fetch) {
  const read = async () => {
    try { return await readFile(path); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };

  async function download(url) {
    const response = await cloudResponse(url, { signal: AbortSignal.timeout(10_000),
      headers: { Accept: 'text/calendar, application/octet-stream;q=0.9' } }, 'Tautan kalender', request);
    if (Number(response.headers.get('Content-Length')) > limit || !response.body) {
      await response.body?.cancel();
      throw new Error('Unduhan kalender kosong atau melebihi 1 MB.');
    }
    const bytes = [];
    let length = 0;
    try {
      for await (const chunk of response.body) {
        length += chunk.byteLength;
        if (length > limit) throw new Error();
        bytes.push(chunk);
      }
      return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(bytes));
    } catch { throw new Error('Unduhan kalender terputus, terlalu besar, atau bukan teks UTF-8.'); }
  }

  return {
    hasFeed: async () => Boolean(await read()),
    async data() {
      const bytes = await read();
      if (!bytes) return;
      let url;
      try {
        const { result } = await storage.decryptStringAsync(bytes);
        url = calendarFeedUrl(result);
      } catch { throw new Error('Tautan kalender tidak dapat dibaca. Simpan ulang di Pengaturan.'); }
      return download(url);
    },
    async connect(value, validate) {
      const url = calendarFeedUrl(value);
      if (!await storage.isAsyncEncryptionAvailable() ||
          (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) {
        throw new Error('Penyimpanan aman perangkat tidak tersedia.');
      }
      await validate(await download(url));
      const encrypted = await storage.encryptStringAsync(url);
      await writeFile(`${path}.tmp`, encrypted, { mode: 0o600 });
      await rename(`${path}.tmp`, path);
    },
    disconnect: () => rm(path, { force: true }),
  };
}
