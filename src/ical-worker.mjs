import { parentPort, workerData } from 'node:worker_threads';
import ICAL from 'ical.js';
import { calendarEvent, eventTime, upcoming } from './calendar-events.mjs';

function parse({ data, now, until, source }) {
  const root = new ICAL.Component(ICAL.parse(data));
  if (root.name !== 'vcalendar') throw new Error();
  for (const zone of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone);
  const parts = root.getAllSubcomponents('vevent');
  const overrides = Map.groupBy(parts.filter(part => part.hasProperty('recurrence-id')), part => part.getFirstPropertyValue('uid'));
  const originals = new Set();
  const handled = new Set();
  const events = [];
  let budget = 100_000;
  const iso = value => value.isDate ? value.toString() : value.toJSDate().toISOString();

  function add(item, start, end, recurrence) {
    handled.add(item.component);
    const component = item.component;
    if (component.getFirstPropertyValue('status') === 'CANCELLED') return;
    if (!start || !end) return;
    const begins = iso(start);
    const ends = iso(end);
    const ms = eventTime(begins, start.isDate);
    if (ms >= until || Math.max(eventTime(ends, start.isDate), ms + 1) <= now) return;
    const get = key => component.getFirstPropertyValue(key);
    events.push(calendarEvent(source, `${item.uid}/${recurrence}`, begins, ends, {
      allDay: start.isDate, title: item.summary,
      attendees: component.getAllProperties('attendee')
        .filter(property => property.getParameter('partstat') !== 'DECLINED')
        .map(property => property.getParameter('cn')),
      links: [get('url'), item.location, item.description],
    }));
  }
  for (const part of parts) {
    const uid = part.getFirstPropertyValue('uid');
    if (!uid || part.hasProperty('recurrence-id')) continue;
    originals.add(uid);
    if (!part.hasProperty('dtstart') || part.getFirstPropertyValue('status') === 'CANCELLED') continue;
    const exceptions = overrides.get(uid) ?? [];
    for (const exception of exceptions) {
      if (!exception.hasProperty('dtstart') && exception.getFirstPropertyValue('status') === 'CANCELLED') {
        exception.addPropertyWithValue('dtstart', exception.getFirstPropertyValue('recurrence-id'));
      }
    }
    const event = new ICAL.Event(part, { exceptions: exceptions.filter(item => item.hasProperty('dtstart')), strictExceptions: true });
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate, event.startDate);
      continue;
    }
    const iterator = event.iterator();
    let occurrence;
    while ((occurrence = iterator.next())) {
      if (--budget < 0) throw new Error();
      if (eventTime(iso(occurrence), occurrence.isDate) >= until) break;
      const detail = event.getOccurrenceDetails(occurrence);
      add(detail.item, detail.startDate, detail.endDate, occurrence);
    }
    for (const part of overrides.get(uid) ?? []) {
      if (handled.has(part) || !part.hasProperty('dtstart') ||
          part.getFirstPropertyValue('status') === 'CANCELLED') continue;
      const exception = new ICAL.Event(part);
      add(exception, exception.startDate, exception.endDate, exception.recurrenceId);
    }
  }
  for (const [uid, parts] of overrides) {
    if (originals.has(uid)) continue;
    for (const part of parts) {
      if (!part.hasProperty('dtstart')) continue;
      const event = new ICAL.Event(part);
      add(event, event.startDate, event.endDate, event.recurrenceId);
    }
  }
  return upcoming(events, now, until);
}

try { parentPort.postMessage(parse(workerData)); }
catch { parentPort.postMessage(null); }
