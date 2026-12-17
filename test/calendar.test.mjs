import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseCalendar } from '../src/calendar.mjs';
import { calendarFeed, calendarFeedUrl } from '../src/calendar-feed.mjs';
import { authorizeGoogle, googleDesktopClient, googleUpcoming } from '../src/google-calendar.mjs';
import { openMeetings } from '../src/meetings.mjs';

test('calendar import handles repeat exceptions, all-day dates, and conferencing links', async () => {
  const data = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:standup
DTSTART:20261201T090000Z
DTEND:20261201T100000Z
RRULE:FREQ=DAILY;COUNT=5
EXDATE:20261202T090000Z
SUMMARY:Standup
URL:https://meet.google.com/abc-defg-hij
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID:20261203T090000Z
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID:20261204T090000Z
DTSTART:20261204T120000Z
DTEND:20261204T130000Z
SUMMARY:Moved standup
LOCATION:https://zoom.us/j/123
ATTENDEE;CN=Rina:mailto:private@example.org
END:VEVENT
BEGIN:VEVENT
UID:holiday
DTSTART;VALUE=DATE:20261206
SUMMARY:All day
URL:https://meet.google.com.evil.example/call
END:VEVENT
END:VCALENDAR`;
  const events = await parseCalendar(data, Date.parse('2026-12-02T00:00:00Z'), Date.parse('2026-12-08T00:00:00Z'));
  assert.deepEqual(events.map(event => [event.title, event.start, event.join]), [
    ['Moved standup', '2026-12-04T12:00:00.000Z', 'https://zoom.us/j/123'],
    ['Standup', '2026-12-05T09:00:00.000Z', 'https://meet.google.com/abc-defg-hij'],
    ['All day', '2026-12-06', ''],
  ]);
  const repo = openMeetings(':memory:');
  try {
    const id = repo.start(events[0].title, events[0]);
    repo.end(id);
    assert.deepEqual(repo.get(id).calendar.attendees, ['Rina']);
    assert.doesNotMatch(JSON.stringify(repo.get(id)), /private@example.org/);
  } finally { repo.close(); }
});

test('Google desktop authorization rejects the wrong state and binds the exchange to PKCE', async () => {
  const client = googleDesktopClient({ installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'dev-client' } });
  let challenge;
  const result = await authorizeGoogle(client, async target => {
    const auth = new URL(target);
    assert.equal(auth.origin, 'https://accounts.google.com');
    assert.equal(auth.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.events.readonly');
    challenge = auth.searchParams.get('code_challenge');
    const redirect = new URL(auth.searchParams.get('redirect_uri'));
    assert.equal(redirect.hostname, '127.0.0.1');
    redirect.search = new URLSearchParams({ code: 'ignored-code', state: 'wrong-state' });
    assert.equal((await fetch(redirect)).status, 400);
    redirect.search = new URLSearchParams({ code: 'good-code', state: auth.searchParams.get('state') });
    assert.equal((await fetch(redirect)).status, 200);
  }, AbortSignal.timeout(5_000), async (url, options) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(options.body.get('code'), 'good-code');
    const verifier = options.body.get('code_verifier');
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenge);
    return Response.json({ refresh_token: 'test-refresh' });
  });
  assert.deepEqual(result, { client, refresh: 'test-refresh' });
  assert.throws(() => googleDesktopClient({ web: client }), /Desktop app/);
});

test('Google agenda pages only read the primary calendar and omit declined meetings', async () => {
  const base = { summary: 'Planning', start: { dateTime: '2026-12-04T09:00:00-05:00' }, end: { dateTime: '2026-12-04T09:30:00-05:00' } };
  const events = await googleUpcoming('test-token', Date.parse('2026-12-04T00:00Z'), Date.parse('2026-12-05T00:00Z'), async (target, options) => {
    const url = new URL(target);
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events');
    assert.equal(options.method, undefined);
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(url.searchParams.get('singleEvents'), 'true');
    if (!url.searchParams.get('pageToken')) return Response.json({
      items: [{ ...base, id: 'declined', attendees: [{ self: true, responseStatus: 'declined' }] }], nextPageToken: 'two',
    });
    assert.equal(url.searchParams.get('pageToken'), 'two');
    return Response.json({ items: [{ ...base, id: 'accepted', hangoutLink: 'https://meet.google.com/abc-defg-hij' }] });
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Planning');
  assert.equal(events[0].join, 'https://meet.google.com/abc-defg-hij');
});

test('calendar feed converts webcal to HTTPS, encrypts the URL, and caps a chunked download', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sela-calendar-feed-'));
  const path = join(dir, 'feed.bin');
  const storage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'test',
    encryptStringAsync: async data => Buffer.from(data).reverse(),
    decryptStringAsync: async data => ({ result: Buffer.from(data).reverse().toString() }),
  };
  const data = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR';
  let response = data;
  const feed = calendarFeed(path, storage, 50, async (url, options) => {
    assert.equal(url, 'https://calendar.example/events.ics?token=test-secret');
    assert.equal(options.redirect, 'error');
    return new Response(response);
  });
  try {
    assert.throws(() => calendarFeedUrl('http://calendar.example/events.ics'), /HTTPS/);
    await feed.connect('webcal://calendar.example/events.ics?token=test-secret', async text => assert.equal(text, data));
    assert.equal(await feed.hasFeed(), true);
    assert.doesNotMatch(await readFile(path, 'utf8'), /test-secret/);
    assert.equal(await feed.data(), data);
    response = 'calendar'.repeat(9);
    await assert.rejects(feed.data(), /terlalu besar/);
    await feed.disconnect();
    assert.equal(await feed.hasFeed(), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
