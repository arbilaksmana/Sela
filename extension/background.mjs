import { codingPage, codingSelectors, readCodingPage } from './coding-page.mjs';

const endpoint = 'ws://127.0.0.1:4124/smart';
const reconnectAlarm = 'sela-smart-browser';
let socket;
let opening = false;
let refreshAgain = false;
let revision = 0;

async function capture() {
  const { smartSites } = await chrome.storage.local.get('smartSites');
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
  const page = codingPage(tab?.url);
  if (!page || !smartSites?.includes(page.permission) || !Number.isInteger(tab.id) ||
      !await chrome.permissions.contains({ origins: [page.permission] })) return null;
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, func: readCodingPage, args: [page, codingSelectors(page.host)],
  });
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
  const latest = codingPage(active?.url);
  if (active?.id !== tab.id || latest?.origin !== page.origin || latest?.path !== page.path ||
      !await chrome.permissions.contains({ origins: [page.permission] })) return null;
  return frame?.frameId === 0 ? frame.result ?? null : null;
}

function connect(token) {
  const next = socket = new WebSocket(endpoint);
  const handshake = setTimeout(() => next.close(), 4_000);
  let heartbeat;
  next.addEventListener('open', () => next.send(JSON.stringify({ type: 'auth', token })));
  next.addEventListener('message', async ({ data }) => {
    if (socket !== next) return;
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (message.type === 'ready') {
      clearTimeout(handshake);
      heartbeat ??= setInterval(() => {
        if (socket === next && next.readyState === WebSocket.OPEN) next.send('{"type":"heartbeat"}');
      }, 20_000);
      return;
    }
    if (message.type !== 'capture' || typeof message.requestId !== 'string') return;
    const result = await capture().catch(() => null);
    if (socket === next && next.readyState === WebSocket.OPEN) {
      next.send(JSON.stringify({ type: 'capture-result', requestId: message.requestId, result }));
    }
  });
  next.addEventListener('close', () => {
    clearTimeout(handshake);
    clearInterval(heartbeat);
    if (socket === next) socket = undefined;
  });
}

async function refresh() {
  if (opening) { refreshAgain = true; return; }
  opening = true;
  const current = revision;
  try {
    const { token, smartSites } = await chrome.storage.local.get(['token', 'smartSites']);
    if (current !== revision) return;
    const granted = new Set((await chrome.permissions.getAll()).origins ?? []);
    if (!token || !smartSites?.some(site => granted.has(site))) {
      await chrome.alarms.clear(reconnectAlarm);
      return;
    }
    if (!await chrome.alarms.get(reconnectAlarm)) await chrome.alarms.create(reconnectAlarm, { periodInMinutes: .5 });
    if (current === revision && !socket) connect(token);
  } finally {
    opening = false;
    if (refreshAgain) { refreshAgain = false; wake(); }
  }
}

function wake() { void refresh().catch(() => {}); }
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || (!changes.token && !changes.smartSites)) return;
  revision++;
  const previous = socket;
  socket = undefined;
  previous?.close();
  wake();
});
chrome.permissions.onRemoved.addListener(() => {
  // Existing requests also recheck the grant before replying.
  revision++;
  const previous = socket;
  socket = undefined;
  previous?.close();
  wake();
});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === reconnectAlarm) wake(); });
chrome.runtime.onStartup.addListener(wake);
chrome.runtime.onInstalled.addListener(wake);
wake();
