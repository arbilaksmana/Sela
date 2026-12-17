import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { outlookEvent } from './calendar-events.mjs';
import { cloudJson } from './cloud.mjs';
import { desktopAuthorizationCode } from './desktop-oauth.mjs';

const label = 'Outlook Calendar';
const scope = 'https://graph.microsoft.com/Calendars.ReadBasic offline_access';
const calendarView = 'https://graph.microsoft.com/v1.0/me/calendarView';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function outlookClient(value) {
  const clientId = typeof value?.clientId === 'string' ? value.clientId.trim() : '';
  const tenantId = typeof value?.tenantId === 'string' ? value.tenantId.trim() : '';
  if (!uuid.test(clientId)) throw new Error('Masukkan Application (client) ID dari Microsoft Entra.');
  if (tenantId && !uuid.test(tenantId)) throw new Error('Masukkan Directory (tenant) ID yang valid, atau kosongkan.');
  return { clientId, tenantId: tenantId || 'common' };
}

function exchange(client, parameters, signal, request) {
  return cloudJson(`https://login.microsoftonline.com/${client.tenantId}/oauth2/v2.0/token`, {
    method: 'POST', body: new URLSearchParams({ client_id: client.clientId, scope, ...parameters }), signal,
  }, label, request);
}

export async function authorizeOutlook(client, openBrowser, signal, request = fetch) {
  const code = await desktopAuthorizationCode({
    endpoint: `https://login.microsoftonline.com/${client.tenantId}/oauth2/v2.0/authorize`, openBrowser, signal, label,
    hostname: 'localhost', path: '/oauth/outlook', parameters: { client_id: client.clientId, scope, response_mode: 'query', prompt: 'select_account' },
  });
  const tokens = await exchange(client, { ...code, grant_type: 'authorization_code' }, signal, request);
  if (!validToken(tokens?.refresh_token)) throw new Error('Microsoft tidak memberikan akses offline. Hubungkan ulang Outlook Calendar.');
  return { client, refresh: tokens.refresh_token };
}

const validToken = value => typeof value === 'string' && value.length <= 24_000 && /^[!-~]+$/.test(value);

export async function outlookUpcoming(access, now, until, request = fetch) {
  let url = new URL(calendarView);
  url.search = new URLSearchParams({
    startDateTime: new Date(now).toISOString(), endDateTime: new Date(until).toISOString(), $top: '50',
    $select: 'id,subject,start,end,isAllDay,isCancelled,responseStatus,type,attendees,onlineMeeting,onlineMeetingUrl,location,locations',
  });
  const events = [];
  const signal = AbortSignal.timeout(12_000);
  for (let page = 0; page < 5 && events.length < 100; page++) {
    const data = await cloudJson(url.href, { headers: { Authorization: `Bearer ${access}`, Prefer: 'outlook.timezone="UTC"' }, signal }, label, request);
    if (!Array.isArray(data?.value)) throw new Error('Daftar acara Outlook Calendar tidak valid.');
    events.push(...data.value.slice(0, 100).map(outlookEvent).filter(Boolean));
    const next = data['@odata.nextLink'];
    if (!next || events.length >= 100 || page === 4) break;
    try {
      if (typeof next !== 'string' || next.length > 8_000) throw new Error();
      url = new URL(next);
      if (url.origin !== 'https://graph.microsoft.com' || url.pathname.toLowerCase() !== '/v1.0/me/calendarview' ||
          url.username || url.password || url.hash) throw new Error();
    } catch { throw new Error('Tautan halaman Outlook Calendar tidak valid.'); }
  }
  return events.slice(0, 100);
}

export function outlookCalendar(path, storage, openBrowser, request = fetch) {
  let busy = false;
  let generation = 0;
  let controller;
  let refreshWork;
  let access;

  async function hasToken() {
    try { return Boolean((await readFile(path)).length); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  }
  async function store(credential) {
    const encrypted = await storage.encryptStringAsync(JSON.stringify(credential));
    await writeFile(`${path}.tmp`, encrypted, { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }
  async function refresh(revision) {
    let credential;
    try {
      const { result } = await storage.decryptStringAsync(await readFile(path));
      credential = JSON.parse(result);
      credential.client = outlookClient({ ...credential.client, tenantId: credential.client?.tenantId === 'common' ? '' : credential.client?.tenantId });
      if (!validToken(credential.refresh)) throw new Error();
    } catch { throw new Error('Izin Outlook Calendar tidak dapat dibaca. Hubungkan ulang kalender.'); }
    const result = await exchange(credential.client, { refresh_token: credential.refresh, grant_type: 'refresh_token' },
      AbortSignal.timeout(12_000), request);
    if (!validToken(result?.access_token)) throw new Error('Token Outlook Calendar tidak valid. Hubungkan ulang kalender.');
    if (generation !== revision) return;
    if (validToken(result.refresh_token) && result.refresh_token !== credential.refresh) {
      await store({ client: credential.client, refresh: result.refresh_token });
    }
    const expires = Number(result.expires_in);
    return access = { value: result.access_token,
      expires: Date.now() + (Number.isFinite(expires) ? Math.max(0, Math.min(expires, 86_400) - 60) : 0) * 1_000 };
  }
  function cancel() { controller?.abort(); }
  return {
    hasToken, cancel, close: cancel,
    async connect(input) {
      if (busy) throw new Error('Tunggu sampai pengaturan Outlook Calendar selesai.');
      const client = outlookClient(input);
      busy = true;
      try {
        if (!await storage.isAsyncEncryptionAvailable() ||
            (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) {
          throw new Error('Penyimpanan aman perangkat tidak tersedia.');
        }
        controller = new AbortController();
        const credential = await authorizeOutlook(client, openBrowser, AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]), request);
        controller.signal.throwIfAborted();
        await refreshWork?.catch(() => {});
        await store(credential);
        generation++;
        access = undefined;
      } finally { busy = false; controller = undefined; }
    },
    async disconnect() {
      if (busy) throw new Error('Tunggu sampai pengaturan Outlook Calendar selesai.');
      busy = true;
      try {
        generation++;
        access = undefined;
        await refreshWork?.catch(() => {});
        await rm(path, { force: true });
      } finally { busy = false; }
    },
    async events(now, until) {
      const revision = generation;
      if (busy || !await hasToken() || busy || generation !== revision) return [];
      const token = access && access.expires > Date.now() ? access : await (refreshWork ??= refresh(revision)
        .finally(() => { refreshWork = undefined; }));
      if (!token || generation !== revision || busy) return [];
      const events = await outlookUpcoming(token.value, now, until, request);
      return generation === revision && !busy ? events : [];
    },
  };
}
