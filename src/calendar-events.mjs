import { createHash } from 'node:crypto';

const hosts = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft', 'webex.com'];
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export function meetingLink(...fields) {
  for (const field of fields) {
    for (const candidate of text(field, 16_000).match(/https:\/\/[^\s<>"']+/gi) ?? []) {
      try {
        const url = new URL(candidate.replace(/[),.;]+$/, ''));
        if (!url.port && !url.username && !url.password && url.href.length <= 2_000 &&
            hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) return url.href;
      } catch { /* Ignore malformed links in event text. */ }
    }
  }
  return '';
}

export function eventTime(value, allDay = false) {
  if (typeof value !== 'string') return NaN;
  return Date.parse(allDay && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
}

export function calendarEvent(source, id, start, end, values) {
  const allDay = Boolean(values.allDay);
  const begins = eventTime(start, allDay);
  const ends = eventTime(end, allDay);
  if (!id || !Number.isFinite(begins) || !Number.isFinite(ends) || begins > ends) return null;
  const attendees = Array.isArray(values.attendees)
    ? [...new Set(values.attendees.map(name => text(name, 100)).filter(Boolean))].slice(0, 30) : [];
  return {
    id: createHash('sha256').update(JSON.stringify([source, id])).digest('base64url'),
    source, start, end, allDay, attendees,
    title: text(values.title, 120) || 'Acara tanpa judul',
    join: meetingLink(...values.links),
  };
}

export function upcoming(events, now, until) {
  const start = event => eventTime(event.start, event.allDay);
  return [...new Map(events.filter(event => event && start(event) < until &&
    Math.max(eventTime(event.end, event.allDay), start(event) + 1) > now).map(event => [event.id, event])).values()]
    .sort((a, b) => start(a) - start(b)).slice(0, 100);
}

export function googleEvent(item) {
  if (!item || typeof item.id !== 'string' || item.status === 'cancelled' ||
      (item.eventType && item.eventType !== 'default')) return null;
  const attendees = Array.isArray(item.attendees) ? item.attendees : [];
  if (attendees.some(person => person?.self && person.responseStatus === 'declined')) return null;
  const allDay = typeof item.start?.date === 'string';
  const video = Array.isArray(item.conferenceData?.entryPoints)
    ? item.conferenceData.entryPoints.find(entry => entry?.entryPointType === 'video')?.uri : '';
  return calendarEvent('google', item.id, item.start?.dateTime ?? item.start?.date, item.end?.dateTime ?? item.end?.date, {
    allDay, title: item.summary,
    attendees: attendees.filter(person => person && !person.resource && person.responseStatus !== 'declined').map(person => person.displayName),
    links: [item.hangoutLink, video, item.location, item.description],
  });
}

function outlookTime(value, allDay) {
  const dateTime = value?.dateTime;
  if (typeof dateTime !== 'string') return '';
  if (allDay) return /^\d{4}-\d{2}-\d{2}T/.test(dateTime) ? dateTime.slice(0, 10) : '';
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(dateTime)) return dateTime;
  return typeof value.timeZone === 'string' && value.timeZone.toUpperCase() === 'UTC' ? `${dateTime}Z` : '';
}

export function outlookEvent(item) {
  if (!item || typeof item.id !== 'string' || !item.id || item.isCancelled ||
      item.responseStatus?.response === 'declined' || item.type === 'seriesMaster') return null;
  const allDay = item.isAllDay === true;
  const attendees = Array.isArray(item.attendees) ? item.attendees : [];
  const locations = Array.isArray(item.locations) ? item.locations : [];
  return calendarEvent('outlook', item.id, outlookTime(item.start, allDay), outlookTime(item.end, allDay), {
    allDay, title: item.subject,
    attendees: attendees.filter(person => person && person.type !== 'resource' && person.status?.response !== 'declined')
      .map(person => person.emailAddress?.name),
    links: [item.onlineMeeting?.joinUrl, item.onlineMeetingUrl, item.location?.displayName,
      ...locations.slice(0, 20).map(location => location?.displayName)],
  });
}
