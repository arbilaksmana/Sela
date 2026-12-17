import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { eventTime, upcoming } from './calendar-events.mjs';

export const maxCalendarSize = 1_000_000;
const fortnight = 14 * 86_400_000;

export function parseCalendar(data, now = Date.now(), until = now + fortnight, source = 'ics') {
  if (typeof data !== 'string' || !data.trim() || Buffer.byteLength(data) > maxCalendarSize) {
    throw new Error('File kalender kosong atau melebihi 1 MB.');
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ical-worker.mjs', import.meta.url), {
      workerData: { data, now, until, source }, env: process.env.TZ ? { TZ: process.env.TZ } : {},
      resourceLimits: { maxOldGenerationSizeMb: 96 }, execArgv: [],
    });
    const timeout = setTimeout(() => finish(), 5_000);
    function finish(events) {
      clearTimeout(timeout);
      void worker.terminate();
      if (Array.isArray(events)) resolve(events);
      else reject(new Error('File iCalendar tidak valid atau terlalu rumit untuk dibuka.'));
    }
    worker.once('message', finish);
    worker.once('error', () => finish());
    worker.once('exit', () => finish());
  });
}

export function openCalendar(path, google, feed, outlook) {
  let local;
  let loaded = false;
  let cache = [];
  let checked = 0;
  let pending;
  let mutation = false;
  let freshFeed;
  async function load() {
    if (loaded) return local;
    try { local = await readFile(path, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    loaded = true;
    return local;
  }
  async function status() {
    const [file, googleConnected, subscribed, outlookConnected] = await Promise.all([load(), google.hasToken(), feed.hasFeed(), outlook.hasToken()]);
    return { imported: Boolean(file), googleConnected, subscribed, outlookConnected };
  }
  async function refresh(force = false) {
    const settings = await status();
    if (mutation || (!force && Date.now() - checked < 60_000)) {
      return { ...settings, events: cache, errors: [] };
    }
    if (pending) return pending;
    const now = Date.now();
    pending = (async () => {
      const results = await Promise.allSettled([
        local ? parseCalendar(local, now, now + fortnight) : [],
        settings.googleConnected ? google.events(now, now + fortnight) : [],
        settings.outlookConnected ? outlook.events(now, now + fortnight) : [],
        settings.subscribed ? freshFeed ?? feed.data().then(data => parseCalendar(data, now, now + fortnight, 'feed')) : [],
      ]);
      freshFeed = undefined;
      const errors = results.filter(result => result.status === 'rejected').map(result => result.reason.message);
      cache = upcoming(results.flatMap(result => result.status === 'fulfilled' ? result.value : []), now, now + fortnight);
      checked = errors.length ? 0 : now;
      return { ...settings, events: cache, errors };
    })().finally(() => { pending = undefined; });
    return pending;
  }
  async function change(task) {
    if (mutation) throw new Error('Tunggu sampai pengaturan kalender selesai.');
    mutation = true;
    try {
      await pending;
      await task();
      checked = 0;
      cache = [];
    } finally { mutation = false; }
    return refresh(true);
  }
  function get(id) {
    const event = cache.find(item => item.id === id);
    if (!event || eventTime(event.end, event.allDay) + 60_000 <= Date.now()) {
      throw new Error('Acara sudah berakhir atau tidak tersedia. Muat ulang kalender.');
    }
    return event;
  }
  return {
    status, refresh, get,
    import: text => change(async () => {
      await parseCalendar(text);
      await writeFile(`${path}.tmp`, text, { mode: 0o600 });
      await rename(`${path}.tmp`, path);
      local = text;
      loaded = true;
    }),
    remove: () => change(async () => { await rm(path, { force: true }); local = undefined; loaded = true; }),
    connect: client => change(() => google.connect(client)),
    disconnect: () => change(google.disconnect),
    connectOutlook: input => change(() => outlook.connect(input)),
    disconnectOutlook: () => change(outlook.disconnect),
    subscribe: value => change(() => feed.connect(value, async data => {
      const now = Date.now();
      freshFeed = await parseCalendar(data, now, now + fortnight, 'feed');
    }).catch(error => { freshFeed = undefined; throw error; })),
    unsubscribe: () => change(feed.disconnect),
    matchNow() {
      const now = Date.now();
      const during = cache.filter(event => event.join && !event.allDay && eventTime(event.start) <= now &&
        eventTime(event.end) > now);
      return during.length === 1 ? during[0] : undefined;
    },
  };
}
