import { createHash, randomBytes } from 'node:crypto';
import { on, once } from 'node:events';
import { createServer } from 'node:http';

export async function desktopAuthorizationCode({ endpoint, parameters, hostname = '127.0.0.1', path, openBrowser, signal, label }) {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const listener = new AbortController();
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 8_000 });
  server.maxConnections = 12;
  server.setTimeout(8_000);
  // Microsoft compares the registered localhost path but ignores ephemeral ports.
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening', { signal });
    const origin = `http://${hostname}:${server.address().port}`;
    const redirect = `${origin}${path}`;
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ ...parameters, redirect_uri: redirect, response_type: 'code',
      state, code_challenge: challenge, code_challenge_method: 'S256' });
    async function receiveCode() {
      for await (const [req, res] of on(server, 'request', { signal: AbortSignal.any([signal, listener.signal]) })) {
        const target = new URL(`${origin}${req.url?.startsWith('/') ? req.url : '/'}`);
        const valid = req.method === 'GET' && req.headers.host === new URL(origin).host && target.pathname === path &&
          target.searchParams.getAll('state').length === 1 && target.searchParams.get('state') === state;
        const codes = valid ? target.searchParams.getAll('code') : [];
        const code = codes.length === 1 && codes[0].length <= 4_000 ? codes[0] : '';
        res.writeHead(code ? 200 : 400, {
          'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
        });
        if (valid) await new Promise(resolve => {
          res.once('close', resolve);
          res.end(code ? 'Izin diterima. Kembali ke aplikasi Sela.' : 'Otorisasi tidak dapat dilanjutkan.', resolve);
        });
        else res.end('Otorisasi tidak dapat dilanjutkan.');
        if (code) return code;
        if (valid && target.searchParams.has('error')) throw new Error(`Akses ${label} tidak diberikan.`);
      }
    }
    const [code] = await Promise.all([receiveCode(), openBrowser(url.href)]);
    return { code, code_verifier: verifier, redirect_uri: redirect };
  } catch (error) {
    if (signal.aborted) throw new Error(`Penghubungan ${label} dibatalkan atau kedaluwarsa.`);
    throw error;
  } finally {
    listener.abort();
    server.close();
    server.closeAllConnections();
  }
}
