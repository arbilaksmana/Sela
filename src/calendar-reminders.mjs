export const reminderLeadMs = 10 * 60_000;

export function reminderPlan(events, now = Date.now(), leadMs = reminderLeadMs) {
  if (!Array.isArray(events)) return [];
  const plan = [];
  const seen = new Set();
  for (const event of events) {
    if (!event || typeof event !== 'object' || !event.id || typeof event.start !== 'string' || event.allDay) continue;
    const start = new Date(event.start).getTime();
    if (!Number.isFinite(start)) continue;
    const at = start - leadMs;
    if (at <= now) continue;
    const key = `${event.id}:${event.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    plan.push({
      id: event.id, start: event.start, at,
      title: typeof event.title === 'string' && event.title.trim() ? event.title.trim().slice(0, 200) : 'Acara kalender',
      join: typeof event.join === 'string' && event.join ? event.join : null,
    });
  }
  return plan.sort((left, right) => left.at - right.at).slice(0, 50);
}
