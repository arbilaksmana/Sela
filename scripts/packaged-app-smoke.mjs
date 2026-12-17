import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

assert.equal(process.platform, 'win32', 'This packaged smoke test targets Windows.');
const executable = resolve(process.env.SELA_PACKAGED_EXE ?? 'dist/win-unpacked/Sela.exe');
assert.ok(existsSync(executable), `Packaged executable not found: ${executable}. Run npm run dist:dir first.`);
const appDirectory = join(executable, '..', 'resources', 'app');
for (const required of [
  'src/main.mjs', 'src/document-worker.mjs', 'src/screen-ocr-worker.mjs',
  'node_modules/pdf-parse', 'node_modules/@tesseract.js-data/eng/4.0.0_best_int',
]) {
  assert.ok(existsSync(join(appDirectory, required)), `Missing packaged file: ${required}`);
}

let requests = 0;
const server = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
    res.writeHead(404).end();
    return;
  }
  requests++;
  const data = JSON.parse(body);
  assert.equal(data.model, 'fixture');
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: 'Jawaban **paket** siap.' } }] }));
}).listen(0, '127.0.0.1');
await once(server, 'listening');

async function until(action, description) {
  const deadline = Date.now() + 10_000;
  do {
    const result = await action();
    if (result) return result;
    await wait(60);
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${description}`);
}

async function connect(port, file) {
  const target = await until(async () => {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json().catch(() => []);
    return pages.find(item => item.url.endsWith(`/${file}`));
  }, `find ${file}`);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.method === 'Runtime.exceptionThrown') errors.push(reply.params.exceptionDetails);
    pending.get(reply.id)?.(reply);
  });
  async function call(method, params) {
    const serial = ++id;
    const reply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(serial); reject(new Error(`CDP timeout: ${method}`)); }, 8_000);
      pending.set(serial, packet => {
        clearTimeout(timer);
        pending.delete(serial);
        resolve(packet);
      });
      socket.send(JSON.stringify({ id: serial, method, params }));
    });
    if (reply.error) throw new Error(reply.error.message);
    return reply.result;
  }
  async function run(expression) {
    const reply = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  }
  await call('Runtime.enable');
  return {
    call, run, errors,
    click: selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`),
    text: (selector, value) => until(() => run(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(value)})`), `${selector}: ${value}`),
  };
}

const root = await mkdtemp(join(tmpdir(), 'sela-packaged-smoke-'));
const child = spawn(executable, [
  `--user-data-dir=${root}`, '--remote-debugging-port=0',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
], { stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
child.stderr.on('data', chunk => { stderr += chunk; });

try {
  const port = await until(() => {
    if (child.exitCode !== null) throw new Error(stderr || `Packaged app exited with code ${child.exitCode}`);
    return /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1];
  }, 'packaged app startup');
  const main = await connect(port, 'index.html');
  await until(() => main.run("document.readyState === 'complete' && Boolean(window.sela)"), 'packaged launcher ready');
  assert.equal(await main.run("document.querySelector('#home-title').textContent"), 'Sela');
  await main.run(`sela.saveProvider('llm', { kind: 'local', baseUrl: 'http://127.0.0.1:${server.address().port}/v1', model: 'fixture' })`);
  await main.run("document.querySelector('#title').value = 'Uji Paket'; document.querySelector('#create').requestSubmit()");
  await main.text('#meeting-title', 'Uji Paket');
  const overlay = await connect(port, 'overlay.html');
  await overlay.text('#title', 'Uji Paket');
  await main.run("document.querySelector('#notes').value = 'Pengujian aplikasi terpaket.'");
  await main.run("document.querySelector('#model-refresh').click()");
  await main.text('#status', 'Model siap dipilih');
  await main.run(`document.querySelector('#question').value = 'Apa kesimpulan?'; document.querySelector('#ask').requestSubmit()`);
  await main.text('#answers', 'Jawaban');
  await main.text('#answers', 'paket');
  assert.ok(requests >= 1);
  await overlay.click('#stop');
  await main.text('#meeting-state', 'Selesai');
  assert.equal(await main.run("document.querySelector('#transcript').value"), '');
  assert.deepEqual([...main.errors, ...overlay.errors], []);
  console.log('Windows packaged: Sela.exe starts, creates a meeting, answers through the configured model, and ends from the overlay.');
} finally {
  server.closeAllConnections();
  server.close();
  if (child.exitCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  await rm(root, { recursive: true, force: true, maxRetries: 6 });
}
