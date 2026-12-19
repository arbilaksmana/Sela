import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import QRCode from 'qrcode';

const files = new Map([
  ['/', ['phone.html', 'text/html; charset=utf-8']],
  ['/phone.mjs', ['phone.mjs', 'text/javascript; charset=utf-8']],
  ['/answer-sources.mjs', ['answer-sources.mjs', 'text/javascript; charset=utf-8']],
  ['/phone.css', ['phone.css', 'text/css; charset=utf-8']],
  ['/inter.woff2', ['../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'font/woff2']],
]);

const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function localAddresses(lan) {
  const addresses = ['127.0.0.1'];
  if (lan) {
    for (const adapter of Object.values(networkInterfaces()).flat()) {
      if (adapter.family === 'IPv4' && !adapter.internal) addresses.push(adapter.address);
    }
  }
  return [...new Set(addresses)];
}

function json(res, status, payload) {
  res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function authorized(header, token) {
  const match = /^Bearer ([0-9a-zA-Z_-]{43})$/.exec(header ?? '');
  return Boolean(token && match && timingSafeEqual(Buffer.from(match[1]), Buffer.from(token)));
}

export function createPhoneMirror({ state, action, history = {}, port = 4123 }) {
  let instance;
  let changing = false;
  let busy = false;
  const status = () => {
    if (!instance) return { enabled: false, lan: false, addresses: [] };
    const { lan, server } = instance;
    return { enabled: true, lan, port: server.address().port, addresses: localAddresses(lan) };
  };
  function writeEvent(res, payload) {
    if (res.writableEnded || res.destroyed) return false;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
      return true;
    } catch {
      return false;
    }
  }
  function closeClient(owner, client) {
    clearInterval(client.ping);
    owner.clients.delete(client);
    if (!client.res.writableEnded) {
      try { client.res.end(); } catch { /* Connection already closed. */ }
    }
  }
  async function stop() {
    if (!instance) return;
    const current = instance;
    instance = undefined;
    clearInterval(current.stateTimer);
    for (const client of [...current.clients]) closeClient(current, client);
    await new Promise(resolve => {
      current.server.close(resolve);
      current.server.closeAllConnections();
    });
  }

  async function handle(req, res) {
    const current = status();
    const origin = `http://${req.headers.host}`;
    const hosts = current.addresses.map(address => `http://${address}:${current.port}`);
    if (!hosts.includes(origin) || (req.headers.origin && req.headers.origin !== origin)) {
      return json(res, 403, { error: 'Alamat tidak diizinkan.' });
    }
    const url = new URL(req.url, origin);
    const pathname = url.pathname;
    const file = files.get(pathname);
    if (file && req.method === 'GET') {
      const bytes = await readFile(new URL(file[0], import.meta.url));
      res.writeHead(200, { ...headers, 'Content-Type': file[1] });
      res.end(bytes);
      return;
    }
    const snapshot = pathname === '/state' && req.method === 'GET';
    const stream = pathname === '/events' && req.method === 'GET';
    const command = pathname === '/action' && req.method === 'POST';
    const historyList = pathname === '/history' && req.method === 'GET';
    const historyDetail = pathname === '/meeting' && req.method === 'GET';
    if (!snapshot && !stream && !command && !historyList && !historyDetail) {
      return json(res, 404, { error: 'Halaman tidak ditemukan.' });
    }
    const token = instance?.token;
    if (!authorized(req.headers.authorization, token)) return json(res, 401, { error: 'Pindai kode pairing yang aktif.' });
    if (historyList) {
      return json(res, 200, { meetings: typeof history.list === 'function' ? history.list() : [] });
    }
    if (historyDetail) {
      const id = Number(url.searchParams.get('id'));
      if (!Number.isSafeInteger(id) || id < 1) return json(res, 400, { error: 'Rapat tidak valid.' });
      let meeting = null;
      try { meeting = typeof history.get === 'function' ? history.get(id) : null; } catch { meeting = null; }
      if (!meeting) return json(res, 404, { error: 'Rapat selesai tidak ditemukan.' });
      return json(res, 200, { meeting });
    }
    if (snapshot) return json(res, 200, { meeting: state() });
    if (stream) {
      const owner = instance;
      res.writeHead(200, {
        ...headers, 'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
      });
      const client = { res, last: '', ping: undefined };
      const meeting = state();
      const serialized = JSON.stringify({ type: 'state', meeting });
      client.last = serialized;
      res.write(`data: ${serialized}\n\n`);
      client.ping = setInterval(() => {
        if (res.writableEnded || res.destroyed) {
          closeClient(owner, client);
          return;
        }
        res.write(': ping\n\n');
      }, 15_000);
      client.ping.unref?.();
      owner.clients.add(client);
      res.on('close', () => closeClient(owner, client));
      return;
    }
    if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: 'Format permintaan tidak didukung.' });
    const length = Number(req.headers['content-length']);
    if (!Number.isInteger(length) || length < 2 || length > 16_000) {
      return json(res, 413, { error: 'Permintaan terlalu panjang.' });
    }
    let payload;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return json(res, 400, { error: 'Permintaan tidak valid.' });
    }
    if (instance?.token !== token) return json(res, 401, { error: 'Pindai kode pairing yang aktif.' });
    if (busy) return json(res, 409, { error: 'Tunggu sampai aksi sebelumnya selesai.' });
    busy = true;
    const owner = instance;
    const progress = text => {
      if (instance !== owner || typeof text !== 'string' || !text || text.length > 100_000) return;
      const message = { type: 'progress', id: payload.id, text };
      for (const client of [...owner.clients]) {
        if (!writeEvent(client.res, message)) closeClient(owner, client);
      }
    };
    try {
      await action(payload, progress);
      json(res, 200, { ok: true });
    } catch (error) {
      json(res, 400, { error: error.message });
    } finally {
      busy = false;
    }
  }

  return {
    status,
    async configure(enabled, lan) {
      if (changing || typeof enabled !== 'boolean' || typeof lan !== 'boolean') {
        throw new Error('Pengaturan Phone Mirror tidak dapat diubah saat ini.');
      }
      if (instance && enabled && instance.lan === lan) return status();
      changing = true;
      try {
        await stop();
        if (!enabled) return status();
        const server = createServer({ headersTimeout: 5_000, requestTimeout: 8_000 }, (req, res) => {
          void handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'Phone Mirror tidak dapat memproses permintaan.' }); });
        });
        server.maxConnections = 12;
        server.listen(port, lan ? '0.0.0.0' : '127.0.0.1');
        try {
          await once(server, 'listening');
        } catch {
          throw new Error(`Port ${port} tidak dapat dibuka. Tutup layanan lain yang memakainya lalu coba lagi.`);
        }
        instance = { server, lan, token: randomBytes(32).toString('base64url'), clients: new Set() };
        instance.stateTimer = setInterval(() => {
          if (!instance || instance.server !== server || instance.clients.size === 0) return;
          let meeting;
          try { meeting = state(); } catch { return; }
          const serialized = JSON.stringify({ type: 'state', meeting });
          for (const client of [...instance.clients]) {
            if (client.last === serialized) continue;
            client.last = serialized;
            if (!writeEvent(client.res, { type: 'state', meeting })) closeClient(instance, client);
          }
        }, 300);
        instance.stateTimer.unref?.();
        return status();
      } finally {
        changing = false;
      }
    },
    async pair(address) {
      const current = status();
      if (!current.addresses.includes(address)) throw new Error('Pilih alamat jaringan yang aktif.');
      const link = `http://${address}:${current.port}/#${instance.token}`;
      return { link, qr: await QRCode.toDataURL(link, { width: 192 }) };
    },
    reset() {
      if (!instance) return status();
      instance.token = randomBytes(32).toString('base64url');
      for (const client of [...instance.clients]) closeClient(instance, client);
      return status();
    },
    stop,
  };
}
