import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import electron from 'electron';

assert.equal(process.platform, 'win32', 'This smoke test targets Electron on Windows.');
const root = await mkdtemp(join(tmpdir(), 'sela-meeting-smoke-'));
const sessions = [];
let recapRequest;
let recapPrompt;
let liveRequest;
let livePrompt;
let historyRequest;
let meetingRequest;
let localAudioRequests = 0;
let modelListRequests = 0;
let webSearchRequests = 0;
let visionImages = [];
let inferenceText = 'Cedar disebut di audio lokal.';
let automaticRequests = 0;
let releaseAnswer;
let releaseRecap;
const recapGate = new Promise(resolve => { releaseRecap = resolve; });
const server = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/hotkey-focus') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><title>Sela hotkey test foreground</title><h1>Hotkey foreground fixture</h1>');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/inference') {
      assert.match(req.headers['content-type'], /^multipart\/form-data/);
      assert.equal(req.headers.authorization, undefined);
      assert.match(body, /RIFF/);
      localAudioRequests++;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ text: inferenceText }));
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/search?')) {
      webSearchRequests++;
      const query = new URL(req.url, 'http://127.0.0.1').searchParams.get('q');
      assert.ok(query && query.length <= 400);
      if (query === 'Dapatkah Anda menyiapkan demo?') {
        res.writeHead(500).end('search unavailable');
        return;
      }
      res.setHeader('Content-Type', 'text/html');
      res.end('<a class="result__a" href="https://example.test/rilis">Rilis terbaru</a><a class="result__snippet">Rilis dijadwalkan Selasa.</a>');
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') {
      modelListRequests++;
      assert.equal(req.headers.authorization, undefined);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'fixture' }, { id: 'fixture-alt' }] }));
      return;
    }
    if (req.url === '/v1/embeddings') {
      const { input, model } = JSON.parse(body);
      assert.equal(model, 'fixture-embed');
      assert.equal(req.headers.authorization, 'Bearer fixture-embed-key');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, 0] })) }));
      return;
    }
    const { messages: [system, user], stream } = JSON.parse(body);
    visionImages = Array.isArray(user.content) ? user.content.filter(part => part.type === 'image_url') : [];
    const userText = typeof user.content === 'string' ? user.content : user.content.find(part => part.type === 'text').text;
    const parsed = JSON.parse(userText);
    const { evidence, question, conversation, live } = parsed;
    if (parsed.purpose === 'speaker-names') {
      assert.ok(parsed.speakers?.some(speaker => speaker.number === 1));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '{"1":"Rina","2":"Budi"}' } }] }));
      return;
    }
    if (parsed.tone && !question && !evidence && !conversation && !live) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: {
        content: '{"subject":"Tindak lanjut Peluncuran Produk","body":"Terima kasih atas waktunya."}',
      } }] }));
      return;
    }
    if (live) {
      assert.deepEqual(Object.keys(evidence).sort(), ['notes', 'transcript']);
      liveRequest = evidence;
      livePrompt = system.content;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'Ringkasan langsung: **Cedar** disetujui.' } }] }));
      return;
    }
    if (question === 'Buat diagram alur rilis') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: 'Berikut diagramnya:\n\n```mermaid\nflowchart TD\nA[Build] --> B[Rilis]\n```' } }] }));
      return;
    }
    if (question && evidence?.title === 'Persiapan wawancara' && /objek JSON valid/.test(question)) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '{"score":78,"summary":"Cocok untuk backend","matched":["Katalog"],"partial":["Go"],"missing":["Kubernetes"],"next":["Latihan Go"]}' } }] }));
      return;
    }
    if (question === 'Uji format streaming' || typeof conversation === 'string') {
      const automatic = typeof conversation === 'string';
      const search = automatic ? parsed.webSearch : evidence?.webSearch;
      if (automatic && parsed.question === 'Dapatkah Anda menyiapkan demo?') {
        assert.deepEqual(search?.results, []);
        assert.match(search?.error ?? '', /Pencarian web gagal/);
      } else if (search?.results?.[0]) {
        assert.equal(search.results[0].url, 'https://example.test/rilis');
      }
      assert.match((automatic ? parsed.referenceFiles : evidence?.referenceFiles)?.[0]?.excerpt ?? '', /Demo Cedar/);
      if (automatic) automaticRequests++;
      assert.equal(stream, true);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const delta = content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
      res.write(delta(automatic ? 'ANSWER\n**Siapkan demo**.\n\n' : '**Jumat**.\n\n'));
      await new Promise(resolve => { releaseAnswer = resolve; });
      res.end(delta('1. Cek build\n2. Jalankan `npm test`') + 'data: [DONE]\n\n');
      return;
    }
    if (question) {
      if (Array.isArray(evidence)) historyRequest = evidence;
      else meetingRequest = evidence;
    }
    else {
      recapRequest = evidence;
      recapPrompt = system.content;
      await recapGate;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: question ? 'Jumat [1].' : 'Keputusan: Rilis Cedar hari Jumat.' } }] }));
  } catch (error) { console.error('FIXTURE ERROR', req.url, error.message); res.writeHead(400).end(); }
}).listen(0, '127.0.0.1');
await once(server, 'listening');

async function until(action, description) {
  const deadline = Date.now() + 8_000;
  do {
    const result = await action();
    if (result) return result;
    await wait(60);
  } while (Date.now() < deadline);
  throw new Error(`Timed out: ${description}`);
}

const children = [];
function launch(binary, args) {
  let stderr = '';
  const child = spawn(binary, [...args, '--remote-debugging-port=0'], { stdio: ['ignore', 'ignore', 'pipe'] });
  children.push(child);
  child.stderr.on('data', chunk => { stderr += chunk; });
  return until(() => {
    if (child.exitCode !== null) throw new Error(stderr);
    return /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(stderr)?.[1];
  }, `${binary} startup`);
}

async function connect(port, file) {
  const target = await until(async () => {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return pages.find(item => typeof file === 'function' ? file(item.url) : item.url.endsWith(`/${file}`));
  }, `find ${file}`);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  sessions.push(socket);
  await once(socket, 'open');
  const errors = [];
  const pending = new Map();
  const handlers = new Map();
  let id = 0;
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.method === 'Runtime.exceptionThrown') errors.push(reply.params.exceptionDetails);
    handlers.get(reply.method)?.(reply.params);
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
  return { call, run, errors, on: (method, listener) => handlers.set(method, listener),
    click: selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`),
    text: (selector, value) => until(() => run(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(value)})`), `${selector}: ${value}`) };
}

try {
  process.env.SELA_WEB_SEARCH_URL = `http://127.0.0.1:${server.address().port}/search`;
  process.env.SELA_SMOKE = '1';
  const port = await launch(electron, ['.', `--user-data-dir=${root}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']);
  const main = await connect(port, 'index.html');
  await until(() => main.run("document.readyState === 'complete' && Boolean(window.sela)"), 'launcher ready');
  await main.call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
  assert.ok(await main.run("Math.abs(document.querySelector('#search').getBoundingClientRect().left + document.querySelector('#search').offsetWidth / 2 - innerWidth / 2) < 2"));
  await main.call('Emulation.clearDeviceMetricsOverride');
  if (process.env.SELA_VISUAL_DIR) {
    await main.run("document.documentElement.dataset.theme = 'dark'");
    await saveVisual(main, 'dashboard-dark', 1200, 800);
    await saveVisual(main, 'dashboard-narrow-dark', 390, 750);
  }
  await main.run(`sela.saveProvider('llm', { kind: 'local', baseUrl: 'http://127.0.0.1:${server.address().port}/v1', model: 'fixture' })`);
  await main.click('#open-settings');
  await main.click('[data-settings="recaps"]');
  await until(() => main.run("!document.querySelector('#auto-recap').disabled"), 'recap settings ready');
  assert.equal(await main.run("document.querySelector('#auto-recap').checked"), false);
  await main.click('#auto-recap');
  await main.text('#auto-recap-status', 'aktif');
  await until(() => main.run("!document.querySelector('#auto-live-recap').disabled"), 'live recap settings ready');
  assert.equal(await main.run("document.querySelector('#auto-live-recap').checked"), false);
  await main.click('#auto-live-recap');
  await main.text('#auto-live-recap-status', 'Ringkasan langsung diperbarui otomatis');
  await until(() => main.run("!document.querySelector('#auto-live-recap').disabled"), 'live recap toggle ready');
  await main.click('#auto-live-recap');
  await main.text('#auto-live-recap-status', 'Ringkas sekarang');
  await main.click('[data-settings="llm"]');
  await until(() => main.run("!document.querySelector('#web-search').disabled"), 'web search setting ready');
  assert.equal(await main.run("document.querySelector('#web-search').checked"), false);
  await main.click('#web-search');
  await main.text('#web-search-status', 'Pencarian web aktif');
  assert.equal(await main.run('sela.webSearchEnabled()'), true);
  await main.run(`document.querySelector('#llm-fallback-kind').value = 'local';
    document.querySelector('#llm-fallback-kind').dispatchEvent(new Event('change'));
    document.querySelector('#llm-fallback-url').value = 'http://127.0.0.1:${server.address().port}/v1';
    document.querySelector('#llm-fallback-model').value = 'backup-fixture';
    document.querySelector('#llm-settings').requestSubmit()`);
  await main.text('#settings-status', 'Pengaturan tersimpan.');
  assert.equal(await main.run("sela.providers().then(view => view.llm.fallback.model)"), 'backup-fixture');
  await main.click('#llm-test');
  await main.text('#llm-test-status', 'Terhubung');
  await main.click('#llm-model-fetch');
  await main.text('#llm-model-status', 'model tersedia');
  assert.equal(await main.run("document.querySelectorAll('#llm-model-options option').length >= 2"), true, 'model picker populated from provider');
  await settingsReflow('Model jawaban');
  await main.click('[data-settings="recaps"]');
  await main.run(`document.querySelector('#custom-template-title').value = 'Rapat vendor';
    document.querySelector('#custom-template-context').value = 'Tinjauan pemasok.';
    document.querySelector('#custom-template-sections').value = 'Ringkasan; Risiko';
    document.querySelector('#custom-template-form').requestSubmit()`);
  await main.text('#custom-template-status', 'Templat kustom disimpan.');
  await main.text('#custom-template-list', 'Rapat vendor');
  await until(() => main.run("[...document.querySelector('#recap-template').options].some(option => option.textContent === 'Rapat vendor')"), 'custom template reaches the meeting selector');
  await settingsReflow('Catatan rapat');
  await main.click('[data-settings="appearance"]');
  await until(() => main.run("!document.querySelector('#overlay-protection').disabled"), 'appearance settings ready');
  assert.equal(await main.run("document.querySelector('#overlay-protection').checked"), false);
  await main.click('#overlay-protection');
  await main.text('#overlay-protection-status', 'disembunyikan dari tangkapan layar');
  assert.equal(await main.run('sela.overlayProtection()'), true);
  await until(() => main.run("!document.querySelector('#overlay-protection').disabled"), 'panel protection saved');
  await main.click('#overlay-protection');
  await main.text('#overlay-protection-status', 'terlihat seperti biasa');
  assert.equal(await main.run('sela.overlayProtection()'), false);
  await until(() => main.run("sela.overlayOpacity().then(value => document.querySelector('#overlay-opacity').value === String(value))"), 'overlay opacity loaded');
  await main.run(`(() => {
    const slider = document.querySelector('#overlay-opacity');
    slider.value = '55';
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
  })()`);
  await main.text('#overlay-opacity-status', 'disimpan');
  assert.equal(await main.run('sela.overlayOpacity()'), 55);
  await main.run(`document.querySelector('#overlay-action-label').value = 'Ringkas cepat';
    document.querySelector('#overlay-action-prompt').value = 'Ringkas dalam tiga poin.';
    document.querySelector('#overlay-action-form').requestSubmit()`);
  await main.text('#overlay-action-status', 'ditambahkan');
  assert.equal(await main.run("sela.overlayActions().then(rows => rows.length === 1 && rows[0].label === 'Ringkas cepat')"), true);
  await settingsReflow('Tampilan');
  await main.click('[data-settings="recaps"]');
  await main.run(`document.querySelector('#history-index-endpoint').value = 'http://127.0.0.1:${server.address().port}/v1';
    document.querySelector('#history-index-model').value = 'fixture-embed';
    document.querySelector('#history-index-key').value = 'fixture-embed-key';
    document.querySelector('#history-index-form').requestSubmit()`);
  await main.text('#history-index-state', 'Indeks embedding: 0 dari 0');
  assert.equal(await main.run("sela.providers().then(view => view.embedding.hasKey && view.embedding.model === 'fixture-embed' && !JSON.stringify(view).includes('fixture-embed-key'))"), true);
  await main.click('#screen-snapshot');
  await main.text('#screen-snapshot-status', 'setiap 10 detik');
  assert.equal(await main.run("sela.screenSnapshotEnabled()"), true);
  await main.click('#screen-snapshot');
  await main.text('#screen-snapshot-status', 'dimatikan');
  assert.equal(await main.run("sela.screenSnapshotEnabled()"), false);
  await main.click('#auto-transcribe');
  await main.text('#auto-transcribe-status', 'transkripsi otomatis');
  assert.equal(await main.run("localStorage.getItem('sela-auto-transcribe')"), '1');
  await main.click('#auto-transcribe');
  await main.text('#auto-transcribe-status', 'dimatikan');
  assert.equal(await main.run("localStorage.getItem('sela-auto-transcribe')"), null);
  await main.click('#screen-snapshot');
  await main.text('#screen-snapshot-status', 'setiap 10 detik');
  await main.click('#auto-transcribe');
  await main.text('#auto-transcribe-status', 'transkripsi otomatis');
  await main.click('[data-settings="speech"]');
  await main.run(`document.querySelector('#speech-kind').value = 'custom';
    document.querySelector('#speech-kind').dispatchEvent(new Event('change'));
    document.querySelector('#speech-base-url').value = 'https://speech.example/v1';
    document.querySelector('#speech-base-url').dispatchEvent(new Event('input'));
    document.querySelector('#speech-model').value = 'whisper-1';
    document.querySelector('#speech-model').dispatchEvent(new Event('input'));
    document.querySelector('#speech-key').value = 'fixture-cloud-speech';
    document.querySelector('#speech-settings').requestSubmit()`);
  await main.text('#settings-status', 'tersimpan');
  const customSpeech = await main.run("sela.providers().then(view => JSON.stringify({ kind: view.speech.kind, baseUrl: view.speech.baseUrl, model: view.speech.model, hasKey: view.speech.hasKey, leaked: JSON.stringify(view).includes('fixture-cloud-speech') }))");
  assert.deepEqual(JSON.parse(customSpeech), { kind: 'custom', baseUrl: 'https://speech.example/v1', model: 'whisper-1', hasKey: true, leaked: false });
  await main.text('#settings-status', '');
  await main.run(`document.querySelector('#speech-kind').value = 'whisper';
    document.querySelector('#speech-kind').dispatchEvent(new Event('change'));
    document.querySelector('#speech-endpoint').value = 'http://127.0.0.1:${server.address().port}/inference';
    document.querySelector('#speech-settings').requestSubmit()`);
  await main.text('#settings-status', 'tersimpan');
  await until(() => main.run("!document.querySelector('#auto-speaker-names').disabled"), 'auto speaker setting ready');
  assert.equal(await main.run("document.querySelector('#auto-speaker-names').checked"), false);
  await main.click('#auto-speaker-names');
  await main.text('#auto-speaker-names-status', 'dianalisis otomatis');
  assert.equal(await main.run('sela.autoSpeakerNamesEnabled()'), true);
  async function settingsReflow(section) {
    const tree = await main.call('Accessibility.getFullAXTree');
    assert.ok(tree.nodes.some(node => node.role?.value === 'heading' && node.name?.value === section));
    for (const width of [320, 390, 800]) {
      await main.call('Emulation.setDeviceMetricsOverride', { width, height: 650, deviceScaleFactor: 1, mobile: false });
      assert.equal(await main.run("document.querySelector('#settings').scrollWidth <= document.querySelector('#settings').clientWidth"),
        true, `${section} at ${width}px`);
    }
    await main.call('Emulation.clearDeviceMetricsOverride');
  }
  await main.click('[data-settings="shortcuts"]');
  await main.text('#shortcut-status', 'berlaku saat rapat aktif');
  await main.run(`
    document.querySelector('#shortcut-overlay-modifiers').value = 'CommandOrControl+Shift';
    document.querySelector('#shortcut-overlay-key').value = 'F9';
    document.querySelector('#shortcut-capture-enabled').click();
    document.querySelector('#shortcut-capture-key').value = 'F10';
    document.querySelector('#shortcut-form').requestSubmit();
  `);
  await main.text('#shortcut-status', 'Pintasan disimpan');
  await settingsReflow('Pintasan panel');
  await main.click('[data-settings="calendar"]');
  await until(() => main.run("!document.querySelector('#calendar-reminders').disabled"), 'calendar reminder setting ready');
  assert.equal(await main.run("document.querySelector('#calendar-reminders').checked"), false);
  await main.click('#calendar-reminders');
  await main.text('#calendar-reminders-status', 'Pengingat kalender aktif');
  assert.equal(await main.run('sela.calendarRemindersEnabled()'), true);
  assert.equal(await main.run("document.querySelector('#outlook-calendar-form').checkValidity()"), false);
  await main.run(`document.querySelector('#outlook-client').value = '01234567-abcd-4321-9876-abcdef123456'`);
  assert.equal(await main.run("document.querySelector('#outlook-calendar-form').checkValidity()"), true);
  assert.equal(await main.run('sela.calendar().then(view => view.outlookConnected)'), false);
  await settingsReflow('Outlook Calendar');
  await main.click('#settings .settings-header button');
  await main.run(`(async () => {
    await sela.importResume('cv.md', new TextEncoder().encode('Pengalaman katalog dan https://github.com/org/alpha').buffer);
    await sela.saveRole('Perlu pengalaman katalog dan Go.');
  })()`);
  await main.click('#open-profile');
  await main.text('#profile-suggestion-list', 'https://github.com/org/alpha');
  await main.click('[data-prep="match"]');
  await main.text('#prep-answer', 'Skor kecocokan: 78/100');
  assert.match(await main.run("document.querySelector('#prep-answer').textContent"), /Belum ada bukti[\s\S]*Kubernetes/);
  await main.text('#profile-status', 'Hasil persiapan tersedia.');
  await main.text('#prep-history', 'Skor kecocokan');
  await main.click('#prep-history button');
  await main.text('#profile-status', 'dari riwayat ditampilkan');
  for (const width of [320, 390, 800]) {
    await main.call('Emulation.setDeviceMetricsOverride', { width, height: 650, deviceScaleFactor: 1, mobile: false });
    assert.equal(await main.run("document.querySelector('#profile').scrollWidth <= document.querySelector('#profile').clientWidth"), true, `profile at ${width}px`);
  }
  await main.call('Emulation.clearDeviceMetricsOverride');
  await main.run("document.querySelector('#profile .settings-header button').click()");
  await main.click('#open-guide');
  await until(() => main.run("document.querySelector('#guide-dialog').open && document.querySelectorAll('#guide-list li').length === 4"), 'guide dialog opens with checklist');
  assert.match(await main.run("document.querySelector('#guide-list').textContent"), /Model jawaban/);
  await main.click('#guide-dialog .settings-header button');
  await until(() => main.run("!document.querySelector('#guide-dialog').open"), 'guide dialog closes');
  await main.run("document.querySelector('#title').value = 'Peluncuran Produk'; document.querySelector('#create').requestSubmit()");
  await main.text('#meeting-title', 'Peluncuran Produk');
  await until(() => main.run("!document.querySelector('#end').disabled"), 'meeting controls ready');
  await main.run(`document.querySelector('#meeting-folder').value = 'Peluncuran';
    document.querySelector('#meeting-folder').dispatchEvent(new Event('change'))`);
  await main.text('#status', 'Folder disimpan: Peluncuran.');
  await until(() => main.run("[...document.querySelector('#folder-options').options].some(option => option.value === 'Peluncuran')"), 'folder saved and offered');
  const overlay = await connect(port, 'overlay.html');
  await overlay.text('#title', 'Peluncuran Produk');
  await overlay.text('#custom-actions', 'Ringkas cepat');
  assert.equal(await overlay.run("getComputedStyle(document.documentElement).getPropertyValue('--overlay-opacity').trim()"), '0.55');
  await main.click('#model-refresh');
  await main.text('#status', 'Model siap dipilih');
  await until(() => main.run("[...document.querySelector('#model').options].some(option => option.value === 'fixture-alt')"), 'provider model list ready');
  assert.ok(modelListRequests >= 1);
  assert.equal(await main.run("document.querySelector('#model').value"), 'fixture');
  await main.run("document.querySelector('#model').value = 'fixture-alt'");
  await main.click('#model-refresh');
  await wait(150);
  assert.equal(await main.run("document.querySelector('#model').value"), 'fixture-alt', 'model refresh must keep the user-selected model');
  assert.deepEqual(await main.run('sela.shortcuts()'), {
    overlay: 'CommandOrControl+Shift+F9', capture: 'CommandOrControl+Shift+F10',
    active: true, registered: { overlay: true, capture: true },
  });
  if (process.env.SELA_TEST_OS_KEYS) await testGlobalKeys(main, overlay);
  await main.run("window.sela.list('').then(meetings => { window.smokeMeetingId = meetings[0].id; })");
  await main.run(`sela.addReference(window.smokeMeetingId, 'demo-cedar.txt',
    new TextEncoder().encode('Demo Cedar disetujui untuk pelanggan. Kirim demo pada hari Jumat.').buffer)
    .then(rows => { if (rows.length !== 1 || rows[0].name !== 'demo-cedar.txt') throw Error('reference not saved'); })`);
  await main.run(`(async () => {
    const id = (await sela.list(''))[0].id;
    const pcm = new Int16Array([15, -15]).buffer;
    await sela.transcribe(id, 'Mikrofon', pcm).then(() => { throw Error('Audio accepted before start'); }, () => {});
  })()`);
  await main.run(`document.querySelector('#microphone').checked = true;
    document.querySelector('#system').checked = false;
    document.querySelector('#capture-toggle').click();`);
  await main.text('#capture-state', 'Merekam (mikrofon) · Transkripsi aktif');
  await overlay.text('#recording-state', 'Merekam (mikrofon)');
  await until(() => main.run("document.querySelector('#transcript').value.includes('Cedar disebut di audio lokal')"), 'microphone test WAV reaches Whisper loopback and updates transcript');
  assert.equal(localAudioRequests, 1);
  await main.run(`document.querySelector('#question').value = 'Uji format streaming';
    document.querySelector('#ask').requestSubmit()`);
  await main.text('#answer-preview strong', 'Jumat');
  assert.ok(visionImages.length >= 1, 'screen snapshot attached to manual answer while enabled');
  assert.ok(visionImages.every(part => part.image_url.url.startsWith('data:image/jpeg;base64,')), 'snapshot sent as JPEG data URL');
  assert.equal(await main.run("document.querySelector('#capture-toggle').disabled"), false, 'can stop recording during a streaming answer');
  await main.click('#capture-toggle');
  await main.text('#capture-state', 'Transkripsi berhenti');
  assert.equal(await overlay.run("document.querySelector('#recording-state').hidden"), true, 'overlay recording badge clears on stop');
  releaseAnswer();
  await main.text('#answers code', 'npm test');
  assert.equal(await main.run("document.querySelector('#answers ol').children.length"), 2);
  assert.equal(await main.run("sela.get(window.smokeMeetingId).then(meeting => meeting.answers[0].model)"), 'fixture-alt');
  const workspaceSources = await main.run("document.querySelector('#answers .answer-sources')?.textContent ?? ''");
  assert.match(workspaceSources, /Dokumen: demo-cedar\.txt/);
  assert.match(workspaceSources, /Rilis terbaru \(https:\/\/example\.test\/rilis\)/);
  await main.run("document.querySelector('#question').value = 'Buat diagram alur rilis'; document.querySelector('#ask').requestSubmit()");
  await until(() => main.run("document.querySelector('#answers .mermaid-diagram svg') !== null"), 'Mermaid answer rendered as inline SVG');
  assert.match(await main.run("document.querySelector('#answers .mermaid-diagram').textContent"), /Build.*Rilis/s);
  await until(() => overlay.run("[...document.querySelector('#model').options].some(option => option.value === 'fixture')"), 'overlay model ready');
  assert.equal(await overlay.run("document.querySelector('#model').value"), 'fixture');
  assert.equal(await overlay.run("document.querySelector('#workspace').textContent.trim()"), 'Catatan');
  await overlay.run("document.querySelector('#model').value = 'fixture'");
  assert.equal(await overlay.run("window.selaOverlay.dictate(new ArrayBuffer(0)).then(() => false, error => /Rekaman dikte tidak valid/.test(error.message))"), true);
  inferenceText = 'Tolong jelaskan langkah rilis.';
  await overlay.click('#dictate');
  await overlay.text('#status', 'Mendengarkan');
  await wait(350);
  await overlay.click('#dictate');
  await overlay.text('#status', 'Dikte ditambahkan');
  assert.equal(await overlay.run("document.querySelector('#question').value"), 'Tolong jelaskan langkah rilis.');
  await overlay.run("document.querySelector('#question').value = ''");
  await overlay.run("document.querySelector('#auto').checked = true");
  inferenceText = 'Dapatkah Anda menyiapkan demo?';
  await main.run(`navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ audio: true });
    document.querySelector('#microphone').checked = false;
    document.querySelector('#system').checked = true;
    document.querySelector('#capture-toggle').click()`);
  await main.text('#capture-state', 'Transkripsi aktif');
  await overlay.text('#answer strong', 'Siapkan demo');
  assert.equal(await overlay.run("document.querySelector('#answer code') === null"), true, 'only the first auto answer chunk is available');
  assert.equal(await overlay.run("document.querySelector('#answer').textContent.includes('ANSWER')"), false);
  inferenceText = 'Tolong jelaskan langkah rilis.';
  await until(() => main.run("sela.get(window.smokeMeetingId).then(meeting => meeting.transcript.includes('Tolong jelaskan langkah rilis'))"), 'second system question arrives', 8000);
  inferenceText = 'Baik, saya catat.';
  releaseAnswer();
  await until(() => automaticRequests === 2, 'queued auto answer starts after the first finishes', 8000);
  releaseAnswer();
  await overlay.text('#answer code', 'npm test');
  await overlay.text('#status', 'Jawaban tersimpan').catch(async error => {
    throw new Error(`${error.message}; ${await overlay.run("document.querySelector('#error').textContent")}`);
  });
  await until(() => main.run("sela.get(window.smokeMeetingId).then(meeting => meeting.answers.at(-1)?.question === 'Tolong jelaskan langkah rilis.' && meeting.answers.length === 3)"), 'queued automatic answer is saved after the first finishes', 8000);
  assert.equal(automaticRequests, 2);
  assert.ok(webSearchRequests >= 2, 'manual and automatic answers both run live web search');
  await overlay.text('#answer-sources', 'Dokumen: demo-cedar.txt');
  await overlay.text('#answer-sources', 'Rilis terbaru');
  const overlayTree = await overlay.call('Accessibility.getFullAXTree');
  assert.ok(overlayTree.nodes.some(node => node.role?.value === 'region' && node.name?.value === 'Jawaban asisten'));
  await overlay.call('Emulation.setDeviceMetricsOverride', { width: 320, height: 560, deviceScaleFactor: 1, mobile: false });
  assert.equal(await overlay.run(`(() => {
    const area = document.querySelector('#answer-area');
    return area.scrollWidth <= area.clientWidth && document.documentElement.scrollWidth <= innerWidth;
  })()`), true);
  await overlay.call('Emulation.clearDeviceMetricsOverride');
  await main.click('#capture-toggle');
  await main.text('#capture-state', 'Transkripsi berhenti');
  inferenceText = 'Cedar disebut di audio lokal.';
  console.log('Windows: Markdown streams, reflows at 320px, and exposes a named answer region; automatic reply filters in one request and recording stops independently.');
  await main.run("document.querySelector('#notes').value = 'Tim menyetujui pengiriman Cedar.'");
  liveRequest = undefined;
  await main.click('#live-recap-generate');
  await main.text('#live-recap-body', 'Ringkasan langsung');
  assert.match(liveRequest.notes, /menyetujui pengiriman Cedar/);
  assert.match(liveRequest.transcript, /Cedar disebut di audio lokal/);
  assert.match(livePrompt, /ringkasan sementara/);
  await main.text('#live-recap-state', 'Diperbarui');
  await until(() => main.run("!document.querySelector('#copy-markdown').disabled"), 'live recap operation finished');
  await main.click('#copy-markdown');
  await main.text('#status', 'Markdown rapat disalin ke clipboard.');
  await main.run(`(async () => {
    const id = window.smokeMeetingId;
    await sela.save(id, document.querySelector('#notes').value,
      'Sistem (Pembicara 1): Halo, saya Rina. Cedar disebut di audio lokal.\\nSistem (Pembicara 2): Saya Budi.');
    await sela.startSpeech(id, false, false);
    await sela.stopSpeech(id);
  })()`);
  await until(() => main.run("sela.get(window.smokeMeetingId).then(meeting => meeting.transcript.includes('Pembicara 1 - Rina') && meeting.transcript.includes('Pembicara 2 - Budi'))"), 'auto speaker names applied after transcription stop');
  await until(() => main.run("document.querySelector('#transcript').value.includes('Pembicara 1 - Rina') && document.querySelector('#transcript').value.includes('Pembicara 2 - Budi')"), 'auto speaker names reach workspace');
  await overlay.click('#stop');
  await main.text('#meeting-state', 'Selesai');
  assert.deepEqual(await main.run('sela.shortcuts().then(state => state.registered)'), { overlay: false, capture: false });
  await main.text('#recap-state', 'Menyiapkan');
  await until(() => recapRequest, 'receive recap request');
  assert.match(recapRequest.notes, /menyetujui pengiriman Cedar/);
  assert.match(recapRequest.transcript, /Cedar disebut di audio lokal/);
  assert.match(recapRequest.transcript, /Pembicara 1 - Rina/);
  releaseRecap();
  await main.text('#recap-body', 'Jumat');
  await until(() => main.run("!document.querySelector('#toggle-evidence').hidden"), 'recap tools visible');
  await main.click('#rate-good');
  await until(() => main.run("document.querySelector('#rate-good').getAttribute('aria-pressed') === 'true'"), 'recap rating saved');
  assert.equal(await main.run('sela.get(window.smokeMeetingId).then(meeting => meeting.rating)'), 'good');
  await main.click('#toggle-evidence');
  await main.text('#recap-evidence-list', 'Cedar');
  assert.equal(await main.run("document.querySelector('#recap-evidence').hidden"), false);
  await main.click('#toggle-evidence');
  assert.equal(await main.run("document.querySelector('#recap-evidence').hidden"), true);
  await until(() => main.run("!document.querySelector('#follow-up').disabled"), 'follow-up ready');
  await main.click('#follow-up');
  await until(() => main.run("document.querySelector('#followup-subject').value === 'Tindak lanjut Peluncuran Produk'"), 'follow-up subject ready');
  assert.equal(await main.run("document.querySelector('#followup-body').value.includes('Terima kasih')"), true);
  assert.equal(await main.run("document.querySelector('#followup-dialog').open"), true);
  await main.click('#followup-dialog .settings-header button');
  await until(() => main.run("!document.querySelector('#followup-dialog').open"), 'follow-up dialog closed');
  await main.click('#new');
  await until(() => main.run("!document.querySelector('#history').hidden && !document.querySelector('#open-history-chat').disabled"), 'history ready');
  await until(() => main.run("[...document.querySelector('#folder-filter').options].some(option => option.textContent === 'Peluncuran')"), 'folder filter loaded');
  await main.run(`(() => {
    const filter = document.querySelector('#folder-filter');
    filter.value = [...filter.options].find(option => option.textContent === 'Peluncuran').value;
    filter.dispatchEvent(new Event('change'));
  })()`);
  await until(() => main.run("document.querySelectorAll('#meetings li').length === 1 && document.querySelector('#meetings').textContent.includes('Peluncuran Produk')"), 'folder filter shows assigned meeting');
  assert.equal(await main.run("document.querySelector('#meetings .folder-tag')?.textContent"), 'Peluncuran');
  await main.run(`(() => {
    const filter = document.querySelector('#folder-filter');
    filter.value = 'none';
    filter.dispatchEvent(new Event('change'));
  })()`);
  await main.text('#history-state', 'Tidak ada rapat di folder ini.');
  await main.run(`(() => {
    const filter = document.querySelector('#folder-filter');
    filter.value = '';
    filter.dispatchEvent(new Event('change'));
  })()`);
  await until(() => main.run("document.querySelectorAll('#meetings li').length === 1 && document.querySelector('#meetings').textContent.includes('Peluncuran Produk')"), 'history restored after clearing folder filter');
  await main.run(`document.querySelector('#query').value = 'Kapan peluncuran Cedar?';
    document.querySelector('#open-history-chat').focus()`);
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await main.call('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r' });
  await main.call('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
  await until(() => main.run("document.activeElement.id === 'history-question'"), 'keyboard opens and focuses the history dialog');
  assert.equal(await main.run("document.activeElement.value"), 'Kapan peluncuran Cedar?');
  await main.run("document.querySelector('#history-question').value = 'Persetujuan final?'");
  await until(() => main.run("sela.historyIndexState().then(state => !state.working && state.indexed === 1)"), 'semantic index builds automatically after ending');
  await main.click('#history-send');
  await main.text('.history-answer', 'Jumat [1]');
  assert.equal(historyRequest.length, 1);
  assert.equal(historyRequest[0].title, 'Peluncuran Produk');
  for (const width of [320, 390, 800]) {
    await main.call('Emulation.setDeviceMetricsOverride', { width, height: 650, deviceScaleFactor: 1, mobile: false });
    assert.equal(await main.run("document.documentElement.scrollWidth <= innerWidth && document.querySelector('#history-chat').scrollWidth <= document.querySelector('#history-chat').clientWidth"), true, `${width}px dialog overflow`);
  }
  await main.call('Emulation.clearDeviceMetricsOverride');
  const tree = await main.call('Accessibility.getFullAXTree');
  assert.ok(tree.nodes.some(node => node.role?.value === 'button' && node.name?.value === 'Peluncuran Produk'));
  await main.click('.history-sources button');
  await main.text('#recap-body', 'Jumat');
  assert.equal(await main.run('document.activeElement.id'), 'meeting-title');
  await main.click('#resume-meeting');
  await main.text('#meeting-state', 'Rapat aktif');
  const resumed = await connect(port, 'overlay.html');
  await resumed.text('#title', 'Peluncuran Produk');
  assert.equal(await main.run("document.querySelector('#transcript').value.includes('Cedar disebut di audio lokal')"), true);
  assert.equal(await main.run("document.querySelector('#capture-toggle').textContent"), 'Mulai transkripsi');
  assert.equal(await main.run("sela.list('').then(meetings => meetings.length === 1 && meetings[0].id === window.smokeMeetingId)"), true);
  await resumed.click('#stop');
  await main.text('#meeting-state', 'Selesai');
  await main.text('#recap-state', 'Rangkuman tersimpan');
  await main.click('#export');
  assert.deepEqual(await main.run("Array.from(document.querySelector('#export-format').options, option => option.value)"),
    ['md', 'json', 'txt', 'html', 'pdf']);
  assert.equal(await main.run('document.activeElement.id'), 'export-format');
  await main.click('#export-dialog .settings-header button');
  const pageId = '12345678-1234-1234-1234-123456781234';
  await main.click('#open-settings');
  await main.click('[data-settings="connectors"]');
  await main.run(`const kind = document.querySelector('#connector-kind'); kind.value = 'notion';
    kind.dispatchEvent(new Event('change'));
    document.querySelector('#notion-page').value = ${JSON.stringify(pageId)};
    document.querySelector('#connector-url').value = 'ntn_fixture_only';
    document.querySelector('#connector-form').requestSubmit()`);
  await main.text('#connector-status', 'Tujuan disimpan');
  await main.click('#settings .settings-header button');
  await main.click('#share-notes');
  await main.text('#share-destination', pageId);
  await main.text('#share-recap-text', 'Jumat');
  assert.ok(await main.run("document.querySelector('#share-transcript-field').hidden && !document.querySelector('#share-recap').checked"));
  assert.deepEqual([...main.errors, ...overlay.errors, ...resumed.errors], []);
  console.log('Windows: shortcut settings, Outlook form, meeting resume, loopback speech, recap, semantic history and Notion preview passed.');
  if (process.env.SELA_CHROMIUM) {
    await testBrowser(main, port);
    await main.click('#screen-dialog .settings-header button');
    await main.click('#end');
    await main.text('#meeting-state', 'Selesai');
  } else await main.click('#share-dialog .settings-header button');
  await testNotepad(main, port);
  const probe = join(root, 'probe');
  await mkdir(probe);
  await writeFile(join(probe, 'package.json'), '{"name":"sela-pdf-probe","type":"module","main":"probe.mjs"}');
  await writeFile(join(probe, 'probe.mjs'), `import ${JSON.stringify(pathToFileURL(resolve('scripts/electron-export-ocr-probe.mjs')).href)};`);
  const jpeg = await main.run(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 820; canvas.height = 130;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 820, 130);
    ctx.fillStyle = '#000'; ctx.font = 'bold 60px Arial';
    ctx.fillText('RAPAT HARI JUMAT', 28, 88);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  })()`);
  const ocrInput = join(probe, 'fixture.jpg');
  await writeFile(ocrInput, Buffer.from(jpeg, 'base64'));
  const exportProbe = spawn(electron, [probe, `--user-data-dir=${join(root, 'pdf')}`, `--ocr-input=${ocrInput}`],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(exportProbe);
  let result = '';
  exportProbe.stdout.on('data', chunk => { result += chunk; process.stdout.write(chunk); });
  const [exit] = await once(exportProbe, 'close', { signal: AbortSignal.timeout(40_000) });
  assert.equal(exit, 0);
  assert.match(result, /offline JPEG OCR recognized/);
} finally {
  releaseRecap();
  releaseAnswer?.();
  server.closeAllConnections();
  server.close();
  for (const socket of sessions) socket.close();
  for (const child of children.reverse()) {
    if (child.exitCode === null && child.pid) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
  }
  await rm(root, { recursive: true, force: true, maxRetries: 6 });
}

async function testNotepad(main, port) {
  const noOverlay = async () => {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return !pages.some(item => item.url.endsWith('/overlay.html'));
  };
  await main.click('#new');
  await until(() => main.run("!document.querySelector('#start-notepad').disabled"), 'notepad launcher ready');
  await main.click('#start-notepad');
  await main.text('#meeting-state', 'Rapat aktif · Catatan');
  await until(() => main.run("!document.querySelector('#end').disabled"), 'notepad controls ready');
  assert.equal(await noOverlay(), true);
  await until(() => main.run("[...document.querySelector('#recap-template').options].some(option => option.textContent === 'Rapat vendor')"), 'custom template available in Notepad');
  await main.run(`(() => {
    const select = document.querySelector('#recap-template');
    select.value = [...select.options].find(option => option.textContent === 'Rapat vendor').value;
    select.dispatchEvent(new Event('change'));
  })()`);
  await main.text('#recap-template-sections', 'Ringkasan, Risiko');
  await until(() => main.run("!document.querySelector('#recap-template').disabled"), 'custom template saved');
  await main.run(`
    document.querySelector('#recap-template').value = 'standup';
    document.querySelector('#recap-template').dispatchEvent(new Event('change'));
    document.querySelector('#transcript').value = 'Sistem (Pembicara 1): Halo, saya Rina. Rilis hari Jumat.\\nSistem (Pembicara 2): Saya Budi.';
    document.querySelector('#transcript').dispatchEvent(new Event('input'));
  `);
  await main.text('#recap-template-sections', 'Pembaruan per orang');
  await main.run(`(() => {
    const notes = document.querySelector('#notes');
    notes.value = 'Ringkasan awal\\n/stan';
    notes.focus();
    notes.setSelectionRange(notes.value.length, notes.value.length);
    notes.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await until(() => main.run("!document.querySelector('#notes-slash').hidden"), 'slash menu opens from notes');
  assert.equal(await main.run("document.querySelector('#notes-slash [aria-selected=\"true\"]').textContent.includes('Stand-up')"), true);
  await main.call('Input.dispatchKeyEvent', { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, type: 'keyDown', text: '\r', unmodifiedText: '\r' });
  await main.call('Input.dispatchKeyEvent', { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, type: 'keyUp' });
  await until(() => main.run("document.querySelector('#notes').value.includes('## Pembaruan per orang') && document.querySelector('#notes-slash').hidden"), 'slash inserts headings');
  await until(() => main.run("!document.querySelector('#name-speakers').disabled"), 'speaker editing ready');
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await main.run("document.querySelector('#name-speakers').focus()");
  await main.call('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r' });
  await main.call('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
  await until(() => main.run("document.activeElement.id === 'speaker-number'"), 'speaker dialog opens from keyboard');
  await main.call('Emulation.setDeviceMetricsOverride', { width: 320, height: 650, deviceScaleFactor: 1, mobile: false });
  assert.equal(await main.run("document.querySelector('#speaker-dialog').scrollWidth <= document.querySelector('#speaker-dialog').clientWidth"), true);
  await main.call('Emulation.clearDeviceMetricsOverride');
  await main.click('#speaker-suggest');
  await main.text('#speaker-suggest-status', 'Saran diterapkan');
  assert.match(await main.run("document.querySelector('#transcript').value"), /Pembicara 1 - Rina/);
  assert.match(await main.run("document.querySelector('#transcript').value"), /Pembicara 2 - Budi/);
  assert.equal(await main.run("document.querySelector('#speaker-name').value"), 'Rina');
  await main.run("document.querySelector('#speaker-name').value = 'Maya'; document.querySelector('#speaker-form').requestSubmit()");
  await main.text('#status', 'Nama pembicara disimpan');
  await until(() => main.run("!document.querySelector('#speaker-dialog').open"), 'speaker dialog closes after saving');
  assert.equal(await main.run('document.activeElement.id'), 'name-speakers');
  await main.click('#end');
  await main.text('#meeting-state', 'Selesai');
  await main.text('#recap-state', 'Rangkuman tersimpan');
  assert.match(recapPrompt, /Pembaruan per orang/);
  assert.match(recapRequest.transcript, /Pembicara 1 - Maya/);
  await until(() => main.run("!document.querySelector('#recap-template').disabled"), 'recap template enabled after ending');
  await main.run("document.querySelector('#recap-template').value = 'board'; document.querySelector('#recap-template').dispatchEvent(new Event('change'))");
  await main.text('#recap-state', 'versi rapat sebelumnya');
  await until(() => main.run("!document.querySelector('#generate-recap').disabled"), 'new template saved');
  await main.click('#generate-recap');
  await main.text('#recap-state', 'Rangkuman tersimpan');
  assert.match(recapPrompt, /Arahan strategis/);
  await main.click('#resume-meeting');
  await main.text('#meeting-state', 'Rapat aktif · Catatan');
  assert.equal(await noOverlay(), true);
  assert.equal(await main.run("document.querySelector('#capture-toggle').textContent"), 'Mulai transkripsi');
  await main.click('#notepad');
  const pad = await connect(port, 'notepad.html');
  await pad.text('#status', 'Siap.');
  assert.equal(await pad.run("document.querySelector('#notepad-notes').disabled"), false);
  const mainNotes = await main.run("document.querySelector('#notes').value");
  assert.equal(await pad.run("document.querySelector('#notepad-notes').value"), mainNotes);
  await pad.run(`(() => {
    const notes = document.querySelector('#notepad-notes');
    notes.value = 'Catatan dari Notepad';
    notes.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#save').click();
  })()`);
  await pad.text('#status', 'Tersimpan.');
  await until(() => main.run("document.querySelector('#notes').value === 'Catatan dari Notepad'"), 'main notes sync from separate Notepad');
  await main.run("const n = document.querySelector('#notes'); n.value = 'Catatan dari utama'; n.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#record').requestSubmit()");
  await until(() => pad.run("document.querySelector('#notepad-notes').value === 'Catatan dari utama'"), 'Notepad sync from main window');
  await pad.click('#close');
  await until(async () => {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return !pages.some(item => item.url.endsWith('/notepad.html'));
  }, 'separate Notepad closes');
  assert.equal(await main.run("document.querySelector('#snapshot-state').hidden"), false, 'snapshot indicator visible in workspace');
  await main.click('#overlay');
  const autoPanel = await connect(port, 'overlay.html');
  await until(() => autoPanel.run("document.querySelector('#snapshot-state').hidden === false"), 'snapshot indicator visible in overlay');
  await main.run("localStorage.setItem('sela-auto-transcribe', '1'); document.querySelector('#microphone').checked = true; document.querySelector('#system').checked = false;");
  inferenceText = 'Jalur otomatis merekam.';
  const requestsBeforeAuto = localAudioRequests;
  const autoMeetingId = await main.run("sela.list('').then(rows => rows.find(row => !row.ended_at).id)");
  await main.run(`sela.smokeAutoCall(${autoMeetingId})`);
  await main.text('#capture-state', 'Merekam (mikrofon)');
  await until(() => autoPanel.run("!document.querySelector('#recording-state').hidden && document.querySelector('#recording-state').textContent.includes('Merekam (mikrofon)')"), 'overlay recording badge during auto transcription');
  await until(() => main.run("document.querySelector('#transcript').value.includes('Jalur otomatis merekam.')"), 'auto transcription reaches Whisper loopback');
  assert.ok(localAudioRequests > requestsBeforeAuto, 'auto-call path started capture');
  await main.click('#capture-toggle');
  await main.text('#capture-state', 'Transkripsi berhenti');
  await until(() => autoPanel.run("document.querySelector('#recording-state').hidden"), 'overlay badge clears after auto stop');
  await main.run("localStorage.removeItem('sela-auto-transcribe')");
  await autoPanel.click('#workspace');
  await until(() => main.run("!document.querySelector('#capture-toggle').disabled"), 'workspace ready after overlay return');
  assert.ok(await main.run("document.querySelector('#notes').getBoundingClientRect().top < document.querySelector('#meeting-recap').getBoundingClientRect().top"));
  for (const width of [320, 390, 800]) {
    await main.call('Emulation.setDeviceMetricsOverride', { width, height: 650, deviceScaleFactor: 1, mobile: false });
    assert.ok(await main.run('document.documentElement.scrollWidth <= innerWidth'), `Notepad overflows at ${width}px`);
  }
  await main.call('Emulation.clearDeviceMetricsOverride');
  if (process.env.SELA_VISUAL_DIR) await saveVisual(main, 'notepad-dark', 1200, 800);
  assert.deepEqual(main.errors, []);
  console.log('Windows: Notepad stays in the workspace, named speakers persist, and recap templates apply on save and rewrite.');
}

async function saveVisual(page, file, width, height) {
  await page.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  try {
    const image = await page.call('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.SELA_VISUAL_DIR, `${file}.png`), Buffer.from(image.data, 'base64'), { flag: 'wx' });
  } finally { await page.call('Emulation.clearDeviceMetricsOverride'); }
}

async function testGlobalKeys(main, overlay) {
  assert.ok(process.env.SELA_CHROMIUM, 'SELA_TEST_OS_KEYS also needs SELA_CHROMIUM.');
  const url = `http://127.0.0.1:${server.address().port}/hotkey-focus`;
  const browserPort = await launch(process.env.SELA_CHROMIUM, ['--disable-background-networking', '--no-first-run',
    `--user-data-dir=${join(root, 'hotkeys')}`, `--app=${url}`]);
  const browserPid = children.at(-1).pid;
  const browser = await connect(browserPort, candidate => candidate === url);
  async function press(key) {
    await browser.call('Page.bringToFront');
    await until(() => browser.run('document.hasFocus()'), 'the isolated Chromium fixture has focus');
    const script = `
      $ErrorActionPreference = 'Stop'
      Add-Type @'
      using System;
      using System.Runtime.InteropServices;
      public static class SmokeForeground {
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
      }
'@
      $keyboard = New-Object -ComObject WScript.Shell
      [void]$keyboard.AppActivate(${browserPid})
      [uint32]$foreground = 0
      for ($i = 0; $i -lt 10; $i++) {
        [void][SmokeForeground]::GetWindowThreadProcessId([SmokeForeground]::GetForegroundWindow(), [ref]$foreground)
        if ($foreground -eq ${browserPid}) { break }
        Start-Sleep -Milliseconds 40
      }
      if ($foreground -ne ${browserPid}) { throw "The temporary Chromium fixture lost foreground focus (foreground PID $foreground)." }
      $keyboard.SendKeys('^+{${key}}')
    `;
    const keyboard = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')], { stdio: 'inherit', windowsHide: true });
    children.push(keyboard);
    assert.equal((await once(keyboard, 'exit', { signal: AbortSignal.timeout(6_000) }))[0], 0);
  }
  await press('F9');
  await until(() => overlay.run("document.querySelector('#hide').getAttribute('aria-expanded') === 'false'"), 'global hotkey collapses overlay from Chromium');
  await press('F9');
  await until(() => overlay.run("document.querySelector('#hide').getAttribute('aria-expanded') === 'true'"), 'global hotkey expands overlay from Chromium');
  await press('F10');
  await until(() => main.run("document.querySelector('#screen-dialog').open"), 'global capture falls back to screen picker');
  await main.run("document.querySelector('#screen-dialog').close()");
  console.log('Windows: reassigned global hotkeys fired with the isolated Chromium window in the foreground.');
}

async function testBrowser(main, electronPort) {
  await main.click('#share-dialog .settings-header button');
  await main.click('#new');
  await until(() => main.run("!document.querySelector('#open-settings').disabled"), 'launcher ready again');
  await main.click('#open-settings');
  await main.click('[data-settings="phone"]');
  await main.click('#browser-enable');
  await main.text('#browser-state', 'Menunggu pairing');
  await main.click('#browser-pair');
  const code = await until(() => main.run("document.querySelector('#browser-code').value"), 'pairing code');
  // Pregrant the declared origins in a disposable test copy; headless Chromium cannot accept the permission dialog.
  const unpacked = join(root, 'extension');
  await cp(resolve('extension'), unpacked, { recursive: true });
  const manifestPath = join(unpacked, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.host_permissions.push(...manifest.optional_host_permissions);
  delete manifest.optional_host_permissions;
  await writeFile(manifestPath, JSON.stringify(manifest));
  const browserPort = await launch(process.env.SELA_CHROMIUM, ['--headless=new', '--disable-background-networking', '--no-first-run',
    `--user-data-dir=${join(root, 'browser')}`, `--load-extension=${unpacked}`, 'about:blank']);
  const chrome = await connect(browserPort, url => url === 'about:blank');
  await chrome.call('Page.navigate', { url: 'chrome://extensions/' });
  const extensionId = await until(() => chrome.run(`document.querySelector('extensions-manager')?.shadowRoot
    ?.querySelector('extensions-item-list')?.shadowRoot?.querySelector('extensions-item')?.id`), 'unpacked extension loads');
  await chrome.call('Page.navigate', { url: `chrome-extension://${extensionId}/popup.html` });
  await until(() => chrome.run("document.readyState === 'complete' && !!document.querySelector('#code')"), 'extension popup ready');
  await chrome.run(`document.querySelector('#code').value = ${JSON.stringify(code)}; document.querySelector('#pair').requestSubmit()`);
  await chrome.text('#status', 'Terhubung');
  await chrome.click('#smart-toggle');
  await chrome.text('#smart-state', 'Diizinkan').catch(async error => {
    throw new Error(`${error.message}; ${await chrome.run("document.querySelector('#error').textContent")}`);
  });
  await main.text('#browser-state', 'konteks coding aktif');

  const fixtures = new Map([
    ['https://leetcode.com/problems/sela-fixture/', `<div data-track-load="description_content"><p>Join sorted intervals.</p>
      <textarea>PRIVATE_EDITOR</textarea><p hidden>PRIVATE_HIDDEN</p></div>
      <section data-testid="test-result"><div data-testid="result-status">Wrong Answer</div>
      <div data-testid="actual-output"><pre>0\n1</pre></div>
      <div data-testid="expected-output"><pre>0\n2</pre></div></section>`],
    ['https://www.hackerrank.com/challenges/sela-fixture/problem', `<div class="challenge_problem_statement"><p>Read the number.</p></div>
      <div class="testcase-results"><p>Compile Error</p><pre>Unknown identifier\nline 2</pre></div>`],
    ['https://leetcode.com/discuss/sela-fixture/', '<main>PRIVATE_ORDINARY_PAGE</main>'],
  ]);
  chrome.on('Fetch.requestPaused', ({ requestId, request }) => {
    const content = fixtures.get(request.url);
    const action = content ? chrome.call('Fetch.fulfillRequest', {
      requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(`<!doctype html><title>Fixture latihan</title>${content}`).toString('base64'),
    }) : chrome.call('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    void action.catch(error => chrome.errors.push(error.message));
  });
  await chrome.call('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  async function fixture(url, marker) {
    await chrome.call('Page.navigate', { url });
    await until(() => chrome.run(`document.body?.innerText.includes(${JSON.stringify(marker)})`), `fixture loaded: ${marker}`);
  }
  await fixture([...fixtures.keys()][0], 'Join sorted');
  await main.click('#settings .settings-header button');
  await main.run("document.querySelector('#title').value = 'Browser context'; document.querySelector('#create').requestSubmit()");
  const panel = await connect(electronPort, 'overlay.html');
  await panel.text('#title', 'Browser context');
  await until(() => panel.run("[...document.querySelector('#model').options].some(option => option.value === 'fixture')"), 'panel model options ready');
  await panel.run("document.querySelector('#model').value = 'fixture'");
  async function ask() {
    meetingRequest = undefined;
    await panel.run(`document.querySelector('#question').value = 'Apa hasil terbaru?'; document.querySelector('#ask').requestSubmit();`);
    await until(() => meetingRequest, 'model receives question');
    await panel.text('#status', 'Jawaban tersimpan');
    return meetingRequest;
  }
  const smart = (await ask()).browser;
  assert.equal(smart.site, 'leetcode.com');
  assert.equal(smart.text, 'Join sorted intervals.');
  assert.deepEqual(smart.run, { status: 'Wrong Answer', output: '0\n1', expected: '0\n2' });
  await fixture([...fixtures.keys()][1], 'Read the number');
  await panel.run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));`);
  await panel.text('#browser-capture-label', 'Soal dan hasil run');
  const attached = (await ask()).browser;
  assert.equal(attached.site, 'hackerrank.com');
  assert.match(attached.run.error, /Unknown identifier\nline 2/);
  await fixture([...fixtures.keys()][2], 'PRIVATE_ORDINARY_PAGE');
  assert.equal((await ask()).browser, undefined);
  await panel.click('#capture-coding');
  await until(() => main.run("document.querySelector('#screen-dialog').open"), 'screen fallback opens the source picker');
  assert.deepEqual([...panel.errors, ...chrome.errors, ...main.errors], []);
  console.log('Windows + Chromium: paired extension, allowed coding pages, structured results, Ctrl+Y, privacy and screenshot fallback passed.');
}
