import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

const protocolVersion = '2025-03-26';

const tools = [
  {
    name: 'list_meetings',
    description: 'List recent finished Sela meetings with id, title, and timestamps.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } },
      additionalProperties: false,
    },
  },
  {
    name: 'search_meetings',
    description: 'Search finished Sela meetings by keyword and return matching excerpts.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 200 },
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 6 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_meeting',
    description: 'Read the notes, transcript, recap, and answers of one finished Sela meeting.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer', minimum: 1 } },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function safeTokenEqual(left, right) {
  const a = Buffer.from(String(left ?? ''));
  const b = Buffer.from(String(right ?? ''));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

function clampInt(value, min, max, fallback) {
  const numeric = Number(value);
  if (!Number.isInteger(numeric)) return fallback;
  return Math.max(min, Math.min(max, numeric));
}

function toolResult(text) {
  return { content: [{ type: 'text', text }] };
}

function callTool(meetings, name, args = {}) {
  if (name === 'list_meetings') {
    const limit = clampInt(args.limit, 1, 50, 10);
    const rows = meetings.list('').filter(row => row.ended_at).slice(0, limit).map(row => ({
      id: row.id, title: row.title, started_at: row.started_at, ended_at: row.ended_at, folder: row.folder ?? null,
    }));
    return toolResult(JSON.stringify({ meetings: rows }, null, 2));
  }
  if (name === 'search_meetings') {
    if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 200) {
      throw new Error('query is required (1-200 characters).');
    }
    const limit = clampInt(args.limit, 1, 20, 6);
    const rows = meetings.recall(args.query.trim()).slice(0, limit).map(row => ({
      id: row.id, title: row.title, started_at: row.started_at, excerpt: row.excerpt,
    }));
    return toolResult(JSON.stringify({ query: args.query.trim(), results: rows }, null, 2));
  }
  if (name === 'get_meeting') {
    if (!Number.isSafeInteger(args.id) || args.id < 1) throw new Error('id must be a positive integer.');
    const meeting = meetings.get(args.id);
    if (!meeting.ended_at) throw new Error('Meeting is still active. Only finished meetings can be read.');
    return toolResult(JSON.stringify({
      id: meeting.id, title: meeting.title, started_at: meeting.started_at, ended_at: meeting.ended_at,
      folder: meeting.folder ?? null, notes: meeting.notes, transcript: meeting.transcript,
      recap: meeting.recap?.state === 'ready' ? meeting.recap.body : '', answers: meeting.answers,
    }, null, 2));
  }
  throw new Error(`Unknown tool: ${name}`);
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function handleRpc(meetings, message) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return rpcError(message?.id, -32600, 'Invalid Request');
  }
  const id = message.id;
  const isNotification = id === undefined || id === null;
  try {
    if (message.method === 'initialize') {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: message.params?.protocolVersion || protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'sela', version: '0.1.0' },
          instructions: 'Read and search the user local Sela meeting notes. Meetings stay on this computer.',
        },
      };
    }
    if (message.method === 'notifications/initialized' || message.method === 'notifications/cancelled') return null;
    if (message.method === 'ping') return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    if (message.method === 'tools/list') {
      if (isNotification) return null;
      return { jsonrpc: '2.0', id, result: { tools } };
    }
    if (message.method === 'tools/call') {
      if (isNotification) return null;
      try {
        const result = callTool(meetings, message.params?.name, message.params?.arguments ?? {});
        return { jsonrpc: '2.0', id, result };
      } catch (error) {
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: error.message }], isError: true } };
      }
    }
    if (isNotification) return null;
    return rpcError(id, -32601, 'Method not found');
  } catch (error) {
    return isNotification ? null : rpcError(id, -32603, error.message || 'Internal error');
  }
}

async function readJsonBody(req, limit = 1_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  if (!chunks.length) return null;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function mcpServer({ meetings, path, port = 51277, host = '127.0.0.1' }) {
  let config;
  let server;
  let boundPort;
  let error = '';
  let starting;
  const sseSessions = new Map();

  async function load() {
    if (config) return config;
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8'));
      config = { enabled: parsed?.enabled === true, token: typeof parsed?.token === 'string' ? parsed.token : '' };
    } catch (err) {
      if (err.code !== 'ENOENT') throw new Error('Konfigurasi MCP tidak dapat dibaca.');
      config = { enabled: false, token: '' };
    }
    return config;
  }

  async function persist() {
    await writeFile(`${path}.tmp`, JSON.stringify(config), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }

  function newToken() {
    return randomBytes(24).toString('base64url');
  }

  function authorized(req, url) {
    const header = req.headers.authorization ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const query = url.searchParams.get('token') ?? '';
    const provided = bearer || query;
    return Boolean(config?.token) && safeTokenEqual(provided, config.token);
  }

  function urlFor() {
    const actual = boundPort ?? port;
    return `http://${host}:${actual}/mcp`;
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', `http://${host}${boundPort ? `:${boundPort}` : ''}`);
    if (!config || !authorized(req, url)) {
      json(res, 401, { error: 'Unauthorized. Provide the Sela MCP token.' });
      return;
    }
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') {
        json(res, 405, { error: 'Use POST /mcp with a JSON-RPC request.' });
        return;
      }
      let message;
      try { message = await readJsonBody(req); }
      catch (err) { json(res, 400, rpcError(undefined, -32700, err.message)); return; }
      if (Array.isArray(message)) {
        const replies = message.map(item => handleRpc(meetings, item)).filter(Boolean);
        if (!replies.length) { res.writeHead(202); res.end(); return; }
        json(res, 200, replies);
        return;
      }
      const reply = handleRpc(meetings, message);
      if (!reply) { res.writeHead(202); res.end(); return; }
      json(res, 200, reply);
      return;
    }
    if (url.pathname === '/sse' && req.method === 'GET') {
      const sessionId = randomBytes(12).toString('base64url');
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store',
        Connection: 'keep-alive',
      });
      res.write(`event: endpoint\ndata: /messages?sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(config.token)}\n\n`);
      sseSessions.set(sessionId, res);
      req.on('close', () => { sseSessions.delete(sessionId); });
      return;
    }
    if (url.pathname === '/messages' && req.method === 'POST') {
      const sessionId = url.searchParams.get('sessionId');
      const stream = sseSessions.get(sessionId);
      if (!stream) { json(res, 404, { error: 'Unknown SSE session.' }); return; }
      let message;
      try { message = await readJsonBody(req); }
      catch (err) { json(res, 400, rpcError(undefined, -32700, err.message)); return; }
      const reply = handleRpc(meetings, message);
      if (reply) stream.write(`event: message\ndata: ${JSON.stringify(reply)}\n\n`);
      json(res, 202, { accepted: true });
      return;
    }
    json(res, 404, { error: 'Not found. Use /mcp or /sse.' });
  }

  async function start() {
    if (server) return view();
    const current = await load();
    if (!current.enabled) return view();
    if (!current.token) { current.token = newToken(); await persist(); }
    if (starting) return starting;
    starting = new Promise((resolve, reject) => {
      const next = createServer((req, res) => {
        void handle(req, res).catch(err => {
          if (!res.headersSent) json(res, 500, { error: err.message || 'Internal error' });
          else res.end();
        });
      });
      next.on('error', err => {
        error = err.code === 'EADDRINUSE' ? `Port ${port} sedang dipakai aplikasi lain.` : 'MCP server gagal dimulai.';
        try { next.close(); } catch { /* ignore */ }
        reject(new Error(error));
      });
      next.listen(port, host, () => {
        server = next;
        boundPort = next.address().port;
        error = '';
        resolve(view());
      });
    }).finally(() => { starting = undefined; });
    return starting;
  }

  async function stop() {
    for (const stream of sseSessions.values()) { try { stream.end(); } catch { /* ignore */ } }
    sseSessions.clear();
    if (!server) { boundPort = undefined; return; }
    const closing = server;
    server = undefined;
    boundPort = undefined;
    await new Promise(resolve => closing.close(() => resolve()));
  }

  async function view() {
    await load();
    return {
      enabled: Boolean(config?.enabled),
      running: Boolean(server),
      url: urlFor(),
      token: config?.token ?? '',
      error,
    };
  }

  async function configure(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan MCP server yang tersedia.');
    const current = await load();
    if (enabled) {
      current.enabled = true;
      if (!current.token) current.token = newToken();
      await persist();
      try { await start(); }
      catch (err) {
        current.enabled = false;
        await persist();
        throw err;
      }
    } else {
      current.enabled = false;
      await persist();
      await stop();
    }
    return view();
  }

  async function rotate() {
    const current = await load();
    current.token = newToken();
    await persist();
    return view();
  }

  return { view, start, stop, configure, rotate };
}
