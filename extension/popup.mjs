import { codingOrigins } from './coding-page.mjs';

const $ = id => document.getElementById(id);
const origin = 'http://127.0.0.1:4124';
let { token, smartSites } = await chrome.storage.local.get(['token', 'smartSites']);
let capture;
let target;
let busy = false;

function show() {
  $('pair').hidden = Boolean(token);
  $('capture').hidden = !token;
  $('review').hidden = !capture;
}

function showSmart() {
  const enabled = Boolean(smartSites?.length);
  $('smart-state').textContent = enabled ? 'Diizinkan di browser ini' : 'Tidak aktif';
  $('smart-toggle').textContent = enabled ? 'Matikan konteks coding' : 'Aktifkan konteks coding';
}

async function request(path, data = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  try {
    response = await fetch(origin + path, {
      method: 'POST', headers, body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(4_000),
    });
  } catch { throw new Error('Buka Sela dan aktifkan Browser Companion di Pengaturan.'); }
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/pair') await forget();
  if (!response.ok) throw new Error(result.error || 'Sela menolak permintaan ekstensi.');
  return result;
}

async function forget() {
  token = capture = target = undefined;
  $('excerpt').value = '';
  await chrome.storage.local.remove('token');
  show();
}

async function disableSmart() {
  smartSites = undefined;
  await chrome.storage.local.remove('smartSites');
  await chrome.permissions.remove({ origins: codingOrigins });
  showSmart();
}

async function run(task) {
  if (busy) return;
  busy = true;
  const focus = document.activeElement;
  const buttons = document.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  $('error').textContent = $('status').textContent = '';
  try { await task(); }
  catch (error) { $('error').textContent = error.message; }
  finally {
    busy = false;
    for (const button of buttons) button.disabled = false;
    if (document.activeElement === document.body && focus instanceof HTMLElement) {
      (focus.closest('[hidden]') ? $(token ? 'preview' : 'code') : focus).focus();
    }
  }
}

// Runs in the isolated world of the active tab. No token or network access is passed in.
function readTab() {
  const selection = getSelection();
  const exclude = 'input, textarea, select, option, button, form, script, style, noscript, nav, footer, [contenteditable], [aria-hidden="true"], [hidden]';
  const selected = selection?.rangeCount && !selection.getRangeAt(0).commonAncestorContainer.parentElement?.closest(exclude)
    ? selection.toString().trim() : '';
  let text = selected;
  if (!text) {
    const article = document.querySelector('main, article, [role="main"]') || document.body;
    if (!article) return {};
    const lines = [];
    let size = 0;
    for (const element of article.querySelectorAll('h1,h2,h3,h4,p,li,pre,blockquote,dt,dd,td')) {
      if (element.closest(exclude) || !element.getClientRects().length ||
          getComputedStyle(element).visibility !== 'visible' || element.querySelector(exclude) ||
          element.parentElement?.closest('p,li,pre,blockquote,td')) continue;
      const line = element.innerText?.trim();
      if (!line) continue;
      lines.push(line);
      size += line.length;
      if (size >= 16_000) break;
    }
    text = lines.join('\n');
  }
  return { title: document.title.slice(0, 300), url: location.origin, text: text.slice(0, 16_000) };
}

$('pair').addEventListener('submit', event => {
  event.preventDefault();
  void run(async () => {
    ({ token } = await request('/pair', { code: $('code').value.trim() }));
    await chrome.storage.local.set({ token });
    $('code').value = '';
    show();
    $('status').textContent = 'Terhubung ke Sela.';
  });
});
$('preview').addEventListener('click', () => void run(async () => {
  capture = target = undefined;
  show();
  const { id } = await request('/target');
  if (!id) throw new Error('Mulai rapat Sela sebelum mengambil tab.');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url || '')) throw new Error('Buka halaman web biasa lalu aktifkan ikon Companion.');
  let result;
  try { [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readTab }); }
  catch { throw new Error('Browser tidak mengizinkan akses ke halaman ini.'); }
  if (!result?.result?.text) throw new Error('Tidak ada teks yang bisa dibaca. Coba pilih teks di halaman.');
  capture = result.result;
  target = id;
  $('excerpt').value = capture.text;
  show();
  $('excerpt').focus();
}));
$('send').addEventListener('click', () => void run(async () => {
  if (!capture || !$('excerpt').value.trim()) throw new Error('Isi cuplikan sebelum melampirkannya.');
  await request('/capture', { ...capture, id: target, text: $('excerpt').value.trim() });
  capture = target = undefined;
  $('excerpt').value = '';
  show();
  $('status').textContent = 'Cuplikan dilampirkan ke permintaan manual berikutnya.';
}));
$('smart-toggle').addEventListener('click', () => void run(async () => {
  if (smartSites?.length) return disableSmart();
  if (!await chrome.permissions.request({ origins: codingOrigins })) throw new Error('Izin situs tidak diberikan. Cuplikan manual tetap tersedia.');
  smartSites = codingOrigins;
  await chrome.storage.local.set({ smartSites });
  showSmart();
}));
$('disconnect').addEventListener('click', () => void run(async () => {
  try { await request('/disconnect'); }
  catch { /* The desktop may already be disconnected. */ }
  await forget();
  await disableSmart();
}));
const grants = new Set((await chrome.permissions.getAll()).origins ?? []);
smartSites = smartSites?.filter(site => grants.has(site));
showSmart();
show();
