import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { codingPage, runFields } from '../extension/coding-page.mjs';
import { smartBrowserChannel } from './smart-browser-channel.mjs';

const token = () => randomBytes(32).toString('base64url');
const validToken = /^[\w-]{43}$/;
const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/;

function secretMatches(actual, expected) {
  return typeof actual === 'string' && validToken.test(actual) && expected &&
    timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

function redact(content) {
  return content
    .replace(/((?:api[_ -]?key|password|secret|access[_ -]?token)\s*[:=]\s*)[^\s,;]+/gi, '$1[disembunyikan]')
    .replace(/\bBearer\s+[a-z\d._~+/-]{12,}=*/gi, 'Bearer [disembunyikan]');
}

export function sanitizeCapture(value) {
  const title = value?.title;
  const text = value?.text;
  if (typeof title !== 'string' || title.length > 300 || typeof text !== 'string' ||
      !text.trim() || text.length > 16_000 || typeof value.url !== 'string' || value.url.length > 2_000) {
    throw new Error('Cuplikan tab kosong atau melebihi batas.');
  }
  let url;
  try { url = new URL(value.url); } catch { throw new Error('Alamat tab tidak valid.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Alamat tab tidak dapat dikirim.');
  return { title: redact(title.trim()) || url.hostname, site: url.hostname, text: redact(text.trim()) };
}

function sanitizeCodingCapture(value) {
  const page = typeof value?.url === 'string' && value.url.length <= 2_000 && codingPage(value.url);
  if (!page || typeof value.text !== 'string' || value.text.length > 11_000 ||
      typeof value.title !== 'string' || value.title.length > 300) throw new Error('Tab latihan tidak valid.');
  const run = {};
  for (const key of runFields) {
    if (typeof value.run?.[key] === 'string' && value.run[key].trim()) run[key] = redact(value.run[key].trim().slice(0, 1_000));
  }
  const hasRun = Object.keys(run).length > 0;
  if (!value.text.trim() && !hasRun) throw new Error('Tab latihan kosong.');
  return { title: redact(value.title.trim()) || page.slug, site: page.host,
    text: redact(value.text.trim()), ...(hasRun ? { run } : {}) };
}

export function captureQueue() {
  let entry;
  return {
    attach(id, value) { entry = { id, content: sanitizeCapture(value), inUse: false }; },
    attachCoding(id, content) { entry = { id, content, kind: 'coding', inUse: false }; },
    attachImage(id, crop) {
      const images = entry?.id === id && !entry.inUse ? entry.content.images ?? [] : [];
      if (images.length >= 4) throw new Error('Maksimal empat potongan layar per pertanyaan. Kirim pertanyaan atau lepas potongan yang ada.');
      entry = { id, content: { images: [...images, crop()] }, inUse: false };
    },
    describe(id) {
      if (!entry || entry.id !== id) return null;
      if (entry.content.images) return { kind: 'screen', count: entry.content.images.length };
      const { title, site } = entry.content;
      return { title, site, ...(entry.kind ? { kind: entry.kind, hasRun: Boolean(entry.content.run) } : {}) };
    },
    clear(id) { if (entry?.id === id) entry = undefined; },
    clearBrowser(id) { if (entry?.id === id && entry && !entry.content.images) entry = undefined; },
    take(id) {
      if (!entry || entry.id !== id || entry.inUse) return;
      const selected = entry;
      selected.inUse = true;
      return {
        content: selected.content,
        settle(success) {
          if (entry !== selected) return;
          if (success) entry = undefined;
          else selected.inUse = false;
        },
      };
    },
  };
}

export function createBrowserCompanion({ active, attach, onPair = () => {}, onStatus = () => {}, port = 4124 }) {
  let server;
  let code;
  let connection;
  let changing = false;
  const status = () => ({ enabled: Boolean(server), connected: Boolean(connection), smart: smart.ready(), port: server?.address()?.port });
  const smart = smartBrowserChannel({
    authenticate: (origin, secret) => connection?.origin === origin && secretMatches(secret, connection.secret),
    isActive: id => Number.isSafeInteger(id) && id === active()?.id,
    validate: sanitizeCodingCapture,
    onStatus: () => onStatus(status()),
  });
  const trustedOrigin = (req, target) => extensionOrigin.test(req.headers.origin ?? '') &&
    req.headers.host === `127.0.0.1:${target?.address()?.port}`;

  async function handle(req, res) {
    const origin = req.headers.origin;
    const trusted = trustedOrigin(req, server);
    const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' };
    if (trusted) Object.assign(headers, {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type',
      'Access-Control-Allow-Methods': 'POST', Vary: 'Origin',
    });
    const reply = (status, body) => {
      res.writeHead(status, headers);
      res.end(status === 204 ? undefined : JSON.stringify(body));
    };
    if (!trusted) return reply(403, { error: 'Hanya ekstensi Chrome atau Edge di komputer ini yang dapat terhubung.' });
    if (!['/pair', '/target', '/capture', '/disconnect'].includes(req.url)) return reply(404, {});
    if (req.method === 'OPTIONS') return reply(204, {});
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reply(415, {});
    const isPairing = req.url === '/pair';
    function paired() {
      return connection?.origin === origin && secretMatches(req.headers.authorization?.slice(7), connection.secret) &&
        req.headers.authorization.startsWith('Bearer ');
    }
    if (!isPairing && !paired()) return reply(401, { error: 'Hubungkan ulang ekstensi dari Pengaturan Sela.' });
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 2 || length > (req.url === '/capture' ? 90_000 : 512)) {
      return reply(413, { error: 'Cuplikan melebihi batas ukuran.' });
    }
    let payload;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { return reply(400, { error: 'Permintaan tidak valid.' }); }
    if (isPairing) {
      if (!code || code.expiry <= Date.now() || !secretMatches(payload?.code, code.value)) {
        return reply(401, { error: 'Kode sudah kedaluwarsa atau tidak cocok. Buat kode baru di Sela.' });
      }
      code = undefined;
      connection = { origin, secret: token() };
      smart.reset();
      onPair();
      return reply(200, { token: connection.secret });
    }
    if (!paired()) return reply(401, { error: 'Pairing tidak lagi aktif.' });
    if (req.url === '/disconnect') {
      reset();
      return reply(200, { ok: true });
    }
    const id = active()?.id;
    if (req.url === '/target') return reply(200, { id: id ?? null });
    if (!id || id !== payload?.id) return reply(409, { error: 'Rapat berubah. Ambil ulang tab saat rapat aktif.' });
    try {
      attach(id, payload);
      reply(200, { ok: true });
    } catch (error) { reply(400, { error: error.message }); }
  }

  function reset() {
    code = connection = undefined;
    smart.reset();
    const view = status();
    onStatus(view);
    return view;
  }
  async function stop() {
    reset();
    const previous = server;
    server = undefined;
    if (!previous) return;
    await new Promise(resolve => { previous.close(resolve); previous.closeAllConnections(); });
  }
  return {
    status, reset, stop, requestCoding: smart.request,
    async configure(enabled) {
      if (typeof enabled !== 'boolean' || changing) throw new Error('Pengaturan Browser Companion sedang diproses.');
      changing = true;
      try {
        if (!enabled) await stop();
        else if (!server) {
          const listener = createServer({ headersTimeout: 5_000, requestTimeout: 8_000 }, (req, res) => {
            void handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500).end(); });
          });
          listener.on('upgrade', (req, socket, head) => {
            if (req.url !== '/smart' || !trustedOrigin(req, listener) || connection?.origin !== req.headers.origin) {
              socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
              return;
            }
            smart.upgrade(req, socket, head);
          });
          listener.setTimeout(8_000);
          listener.maxConnections = 8;
          listener.listen(port, '127.0.0.1');
          try { await once(listener, 'listening'); }
          catch { throw new Error(`Port lokal ${port} tidak dapat dibuka untuk Browser Companion.`); }
          server = listener;
        }
        return status();
      } finally { changing = false; }
    },
    pair() {
      if (!server) throw new Error('Aktifkan Browser Companion terlebih dahulu.');
      code = { value: token(), expiry: Date.now() + 120_000 };
      return code.value;
    },
  };
}
