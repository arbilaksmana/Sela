import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cloudResponse } from './cloud.mjs';

const notionEndpoint = 'https://api.notion.com/v1/pages';

function notionPageId(value) {
  if (typeof value !== 'string') throw new Error('Masukkan ID halaman induk Notion.');
  const id = value.trim();
  if (!/^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(id)) {
    throw new Error('Gunakan ID halaman Notion 32 karakter, bukan URL atau ID database.');
  }
  return id.toLowerCase();
}

function notionToken(value) {
  if (typeof value !== 'string' || !/^[a-z\d_-]{10,500}$/i.test(value.trim())) throw new Error('Masukkan token integrasi internal Notion.');
  return value.trim();
}

export function connectorEndpoint(kind, value) {
  if (!['slack', 'webhook'].includes(kind) || typeof value !== 'string' || value.length > 2_000) {
    throw new Error('URL konektor tidak valid.');
  }
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('Masukkan URL webhook yang valid.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      (kind === 'slack' && (url.host !== 'hooks.slack.com' || url.search ||
        !/^\/services\/[a-z\d]+\/[a-z\d]+\/[a-z\d_-]+$/i.test(url.pathname)))) {
    throw new Error(kind === 'slack' ? 'Gunakan URL Incoming Webhook dari hooks.slack.com.'
      : 'Gunakan webhook HTTPS tanpa kredensial bawaan atau fragmen.');
  }
  return url;
}

export function notePayload(meeting, kind, includeTranscript, includeRecap, pageId) {
  const notes = meeting.notes.trim();
  const recap = includeRecap === true && meeting.recap?.state === 'ready' ? meeting.recap.body.trim() : '';
  if (!meeting.ended_at) throw new Error('Akhiri rapat sebelum membagikan catatan.');
  if (includeRecap === true && !recap) throw new Error('Rangkuman berubah. Buka ulang dialog bagikan.');
  if (!notes && !recap) throw new Error('Isi catatan atau pilih rangkuman sebelum membagikan rapat.');
  const sections = [notes, recap ? `Rangkuman AI\n\n${recap}` : ''].filter(Boolean).join('\n\n');
  if (kind === 'slack') {
    if (sections.length > 11_000) throw new Error('Isi pesan Slack dibatasi 11.000 karakter. Ringkas catatan atau gunakan Webhook JSON.');
    const chunks = sections.match(/.{1,1400}/gsu);
    const section = text => ({ type: 'section', text: { type: 'plain_text', text } });
    return {
      text: 'Catatan rapat Sela', unfurl_links: false, unfurl_media: false,
      blocks: [section(meeting.title), ...chunks.map(section)],
    };
  }
  if (kind === 'notion') {
    if (sections.length > 100_000) throw new Error('Isi halaman Notion dibatasi 100.000 karakter. Ringkas catatan atau gunakan Webhook JSON.');
    const richText = content => [{ type: 'text', text: { content } }];
    return {
      parent: { type: 'page_id', page_id: notionPageId(pageId) },
      properties: { title: { type: 'title', title: richText(meeting.title) } },
      children: sections.match(/.{1,1000}/gsu).map(content => ({
        object: 'block', type: 'paragraph', paragraph: { rich_text: richText(content) },
      })),
    };
  }
  return {
    event: 'meeting.notes', title: meeting.title, startedAt: meeting.started_at, endedAt: meeting.ended_at,
    notes, ...(recap ? { recap } : {}), ...(includeTranscript === true ? { transcript: meeting.transcript } : {}),
  };
}

export function noteConnectors(path, storage, request = fetch) {
  let updating = false;
  let sending = false;
  async function load() {
    try { return JSON.parse(await readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Pengaturan konektor tidak dapat dibaca.'); }
  }
  const publicView = value => value && ({ id: value.id, kind: value.kind, host: value.host,
    ...(value.kind === 'notion' ? { pageId: value.pageId } : {}) });
  return {
    view: async () => publicView(await load()),
    async save(kind, value, pageId) {
      if (updating || sending) throw new Error('Tunggu sampai operasi konektor selesai.');
      updating = true;
      try {
        if (!await storage.isAsyncEncryptionAvailable() ||
            (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) {
          throw new Error('Penyimpanan aman perangkat tidak tersedia.');
        }
        const url = kind === 'notion' ? new URL(notionEndpoint) : connectorEndpoint(kind, value);
        const parent = kind === 'notion' ? notionPageId(pageId) : undefined;
        const encrypted = await storage.encryptStringAsync(kind === 'notion' ? notionToken(value) : url.href);
        const config = { id: randomUUID(), kind, host: url.host, pageId: parent, secret: encrypted.toString('base64') };
        await writeFile(`${path}.tmp`, JSON.stringify(config), { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        return publicView(config);
      } finally { updating = false; }
    },
    async clear() {
      if (sending || updating) throw new Error('Tunggu sampai operasi konektor selesai.');
      updating = true;
      try { await rm(path, { force: true }); }
      finally { updating = false; }
    },
    async send(meeting, destination, includeTranscript, includeRecap) {
      if (sending || updating) throw new Error('Tunggu sampai operasi konektor selesai.');
      sending = true;
      try {
        const config = await load();
        if (!config || config.id !== destination) throw new Error('Tujuan berubah. Buka ulang dialog bagikan.');
        const payload = notePayload(meeting, config.kind, includeTranscript, includeRecap, config.pageId);
        const headers = { 'Content-Type': 'application/json' };
        let url;
        try {
          const { result } = await storage.decryptStringAsync(Buffer.from(config.secret, 'base64'));
          if (config.kind === 'notion') {
            url = notionEndpoint;
            headers.Authorization = `Bearer ${notionToken(result)}`;
            headers['Notion-Version'] = '2025-09-03';
          } else url = connectorEndpoint(config.kind, result).href;
        } catch { throw new Error('Kredensial konektor tidak dapat dibuka. Simpan ulang tujuan.'); }
        const response = await cloudResponse(url, {
          method: 'POST', headers, body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15_000),
        }, 'Konektor', request);
        await response.body?.cancel().catch(() => {});
      } finally { sending = false; }
    },
  };
}
