import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { cloudJson } from './cloud.mjs';
import { googleEvent } from './calendar-events.mjs';
import { desktopAuthorizationCode } from './desktop-oauth.mjs';

const scope = 'https://www.googleapis.com/auth/calendar.events.readonly';
const authorization = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const eventsEndpoint = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export function googleDesktopClient(json) {
  const client = json?.installed;
  if (typeof client?.client_id !== 'string' || client.client_id.length > 256 ||
      !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(client.client_id) ||
      typeof client.client_secret !== 'string' || !/^[\w-]{1,256}$/.test(client.client_secret)) {
    throw new Error('Pilih JSON dari klien OAuth Google dengan jenis Desktop app.');
  }
  return { client_id: client.client_id, client_secret: client.client_secret };
}

export async function authorizeGoogle(client, openBrowser, signal, request = fetch) {
  try {
    const code = await desktopAuthorizationCode({ endpoint: authorization, openBrowser, signal, label: 'Google Calendar',
      path: '/oauth/google', parameters: { client_id: client.client_id, scope, access_type: 'offline', prompt: 'consent' } });
    const tokens = await exchange({ ...client, ...code, grant_type: 'authorization_code' }, signal, request);
    if (typeof tokens.refresh_token !== 'string' || !tokens.refresh_token) {
      throw new Error('Google tidak memberikan akses offline. Hubungkan kembali akun.');
    }
    return { client, refresh: tokens.refresh_token };
  } catch (error) {
    if (signal.aborted) throw new Error('Penghubungan Google Calendar dibatalkan atau kedaluwarsa.');
    throw error;
  }
}

async function exchange(params, signal, request) {
  return cloudJson(tokenEndpoint, { method: 'POST', body: new URLSearchParams(params), signal }, 'Google Calendar', request);
}

export async function googleUpcoming(access, now, until, request = fetch) {
  const url = new URL(eventsEndpoint);
  url.search = new URLSearchParams({
    timeMin: new Date(now).toISOString(), timeMax: new Date(until).toISOString(), singleEvents: 'true', orderBy: 'startTime',
    maxResults: '100', fields: 'nextPageToken,items(id,status,eventType,summary,start,end,attendees(displayName,self,resource,responseStatus),hangoutLink,conferenceData(entryPoints),location,description)',
  });
  const events = [];
  const signal = AbortSignal.timeout(12_000);
  for (let page = 0; page < 5 && events.length < 100; page++) {
    const result = await cloudJson(url.href, { headers: { Authorization: `Bearer ${access}` }, signal }, 'Google Calendar', request);
    if (result.items != null && !Array.isArray(result.items)) throw new Error('Daftar acara Google Calendar tidak valid.');
    events.push(...(result.items ?? []).map(googleEvent).filter(Boolean));
    if (!result.nextPageToken) break;
    url.searchParams.set('pageToken', result.nextPageToken);
  }
  return events;
}

export function googleCalendar(path, storage, openBrowser, request = fetch) {
  let access;
  let pending;
  let busy = false;
  let generation = 0;
  async function hasToken() {
    try { return Boolean((await readFile(path)).length); }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  }
  return {
    hasToken,
    cancel: () => pending?.abort(),
    close: () => pending?.abort(),
    async connect(client) {
      if (busy) throw new Error('Tunggu sampai pengaturan Google Calendar selesai.');
      busy = true;
      try {
        if (!await storage.isAsyncEncryptionAvailable() ||
            (process.platform === 'linux' && storage.getSelectedStorageBackend() === 'basic_text')) {
          throw new Error('Penyimpanan aman perangkat tidak tersedia.');
        }
        pending = new AbortController();
        const credentials = await authorizeGoogle(client, openBrowser,
          AbortSignal.any([pending.signal, AbortSignal.timeout(120_000)]), request);
        const encrypted = await storage.encryptStringAsync(JSON.stringify(credentials));
        await writeFile(`${path}.tmp`, encrypted, { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        generation++;
        access = undefined;
      } finally {
        pending = undefined;
        busy = false;
      }
    },
    async disconnect() {
      if (busy) throw new Error('Tunggu sampai pengaturan Google Calendar selesai.');
      busy = true;
      try {
        await rm(path, { force: true });
        generation++;
        access = undefined;
      } finally { busy = false; }
    },
    async events(now, until) {
      const revision = generation;
      if (!await hasToken()) return [];
      if (!access || access.expires <= Date.now()) {
        let credential;
        try {
          const { result } = await storage.decryptStringAsync(await readFile(path));
          credential = JSON.parse(result);
        } catch { throw new Error('Izin Google Calendar tidak dapat dibaca. Hubungkan ulang kalender.'); }
        const result = await exchange({ ...credential.client, refresh_token: credential.refresh, grant_type: 'refresh_token' },
          AbortSignal.timeout(12_000), request);
        if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('Token Google Calendar tidak valid.');
        if (generation !== revision) return [];
        access = { value: result.access_token, expires: Date.now() + Math.max(0, Number(result.expires_in) - 60) * 1_000 };
      }
      const events = await googleUpcoming(access.value, now, until, request);
      return generation === revision ? events : [];
    },
  };
}
