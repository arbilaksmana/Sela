import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openCalendar } from '../src/calendar.mjs';
import { authorizeOutlook, outlookCalendar, outlookClient, outlookUpcoming } from '../src/outlook-calendar.mjs';

const clientId = '01234567-abcd-4321-9876-abcdef123456';
const requiredScope = 'https://graph.microsoft.com/Calendars.ReadBasic offline_access';
const now = Date.parse('2026-12-01T00:00Z');
const until = Date.parse('2026-12-15T00:00Z');
const start = { dateTime: '2026-12-04T10:45:00.0000000', timeZone: 'UTC' };
const end = { dateTime: '2026-12-04T12:00:00.0000000', timeZone: 'UTC' };
const event = { id: 'fixture-occurrence', start, end, subject: 'Design', type: 'occurrence',
  onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/fixture' },
  attendees: [{ type: 'required', emailAddress: { name: 'Rizki', address: 'private@example.test' } }],
};

test('Outlook public-client authorization uses PKCE and rejects duplicate or unrelated state', async () => {
  const client = outlookClient({ clientId });
  let auth;
  const result = await authorizeOutlook(client, async target => {
    auth = new URL(target);
    assert.equal(auth.origin + auth.pathname, 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    assert.equal(auth.searchParams.get('scope'), requiredScope);
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(auth.searchParams.get('client_secret'), null);
    const redirect = new URL(auth.searchParams.get('redirect_uri'));
    assert.equal(redirect.hostname, 'localhost');
    assert.equal(redirect.pathname, '/oauth/outlook');
    const state = auth.searchParams.get('state');
    redirect.search = new URLSearchParams({ code: 'ignored', state: 'wrong' });
    assert.equal((await fetch(redirect)).status, 400);
    redirect.search = new URLSearchParams([['code', 'ignored'], ['state', state], ['state', state]]);
    assert.equal((await fetch(redirect)).status, 400);
    redirect.search = new URLSearchParams({ code: 'fixture-code', state });
    assert.match(await (await fetch(redirect)).text(), /Izin diterima/);
  }, AbortSignal.timeout(4_000), async (url, options) => {
    assert.equal(url, 'https://login.microsoftonline.com/common/oauth2/v2.0/token');
    const body = options.body;
    assert.equal(body.get('grant_type'), 'authorization_code');
    assert.equal(body.get('code'), 'fixture-code');
    assert.equal(body.get('scope'), requiredScope);
    assert.equal(body.get('redirect_uri'), auth.searchParams.get('redirect_uri'));
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), auth.searchParams.get('code_challenge'));
    assert.equal(body.get('client_secret'), null);
    return Response.json({ refresh_token: 'initial-token' });
  });
  assert.deepEqual(result, { client, refresh: 'initial-token' });
  assert.throws(() => outlookClient({ clientId, tenantId: '/wrong' }), /Directory/);
});

test('Outlook reads recurring instances, all-day events and supported links without exposing email addresses', async () => {
  let requests = 0;
  const events = await outlookUpcoming('fixture-access', now, until, async (input, options) => {
    const target = new URL(input);
    assert.equal(target.pathname, '/v1.0/me/calendarView');
    assert.equal(options.method, undefined);
    assert.equal(options.headers.Prefer, 'outlook.timezone="UTC"');
    assert.equal(options.headers.Authorization, 'Bearer fixture-access');
    if (++requests === 1) {
      assert.equal(target.searchParams.get('startDateTime'), new Date(now).toISOString());
      return Response.json({ value: [
        { ...event, id: 'declined', responseStatus: { response: 'declined' } },
        { ...event, id: 'cancelled', isCancelled: true },
        { ...event, id: 'master', type: 'seriesMaster' },
      ], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?$skiptoken=fixture' });
    }
    assert.equal(target.searchParams.get('$skiptoken'), 'fixture');
    return Response.json({ value: [event, { ...event, id: 'all-day', isAllDay: true, subject: 'Libur',
      start: { dateTime: '2026-12-05T00:00:00.0000000' }, end: { dateTime: '2026-12-06T00:00:00.0000000' },
      onlineMeeting: null, location: { displayName: 'https://teams.microsoft.com.example.test/wrong' } }] });
  });
  assert.deepEqual(events.map(item => [item.source, item.title, item.allDay, item.start, item.join]), [
    ['outlook', 'Design', false, `${start.dateTime}Z`, event.onlineMeeting.joinUrl],
    ['outlook', 'Libur', true, '2026-12-05', ''],
  ]);
  assert.deepEqual(events[0].attendees, ['Rizki']);
  assert.doesNotMatch(JSON.stringify(events), /private@example/);
  let attempted = 0;
  await assert.rejects(outlookUpcoming('fixture-access', now, until, async () => {
    attempted++;
    return Response.json({ value: [], '@odata.nextLink': 'https://elsewhere.example.test/v1.0/me/calendarView' });
  }), /Tautan halaman/);
  assert.equal(attempted, 1);
});

test('Outlook rotation stays encrypted, survives reopening and drops the account locally when disconnected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sela-outlook-'));
  const file = join(directory, 'outlook.bin');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async data => Buffer.from(data).reverse(),
    decryptStringAsync: async data => ({ result: Buffer.from(data).reverse().toString() }),
  };
  const openBrowser = async input => {
    const target = new URL(input);
    const redirect = new URL(target.searchParams.get('redirect_uri'));
    redirect.search = new URLSearchParams({ code: 'code', state: target.searchParams.get('state') });
    await (await fetch(redirect)).text();
  };
  const used = [];
  const request = async (url, options) => {
    if (url.endsWith('/token')) {
      const refresh = options.body.get('refresh_token');
      if (!refresh) return Response.json({ refresh_token: 'original-refresh' });
      used.push(refresh);
      return Response.json({ access_token: 'memory-access', refresh_token: 'rotated-refresh', expires_in: 3600 });
    }
    assert.equal(options.headers.Authorization, 'Bearer memory-access');
    return Response.json({ value: [{ ...event, start: { dateTime: new Date(Date.now() + 60_000).toISOString() },
      end: { dateTime: new Date(Date.now() + 180_000).toISOString() } }] });
  };
  try {
    const outlook = outlookCalendar(file, storage, openBrowser, request);
    const calendar = openCalendar(join(directory, 'calendar.ics'), { hasToken: async () => false },
      { hasFeed: async () => false }, outlook);
    const view = await calendar.connectOutlook({ clientId });
    assert.equal(view.outlookConnected, true);
    assert.equal(view.events[0].title, 'Design');
    assert.doesNotMatch(await readFile(file, 'utf8'), /original-refresh|rotated-refresh|memory-access/);
    assert.deepEqual(used, ['original-refresh']);
    const afterRestart = outlookCalendar(file, storage, openBrowser, request);
    await afterRestart.events(now, until);
    assert.deepEqual(used, ['original-refresh', 'rotated-refresh']);
    const disconnected = await calendar.disconnectOutlook();
    assert.equal(disconnected.outlookConnected, false);
    assert.deepEqual(disconnected.events, []);
    assert.equal(await afterRestart.hasToken(), false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
