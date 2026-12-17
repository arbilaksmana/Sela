import assert from 'node:assert/strict';
import test from 'node:test';
import { reminderLeadMs, reminderPlan } from '../src/calendar-reminders.mjs';

test('calendar reminder plan uses 10-minute lead, skips all-day and past events, and sorts by time', () => {
  const now = Date.parse('2026-12-17T09:00:00');
  const future = new Date(now + 60 * 60_000).toISOString();
  const sooner = new Date(now + 30 * 60_000).toISOString();
  const past = new Date(now - 60_000).toISOString();
  const soon = new Date(now + 5 * 60_000).toISOString();
  const plan = reminderPlan([
    { id: 'all-day', title: 'Libur', start: future, allDay: true },
    { id: 'past', title: 'Lama', start: past },
    { id: 'soon', title: 'Segera', start: soon },
    { id: 'later', title: 'Nanti', start: future, join: 'https://meet.example/abc' },
    { id: 'invalid', title: 'Rusak', start: 'not-a-date' },
    { id: 'sooner', title: '  Lebih cepat  ', start: sooner },
  ], now);
  assert.equal(reminderLeadMs, 10 * 60_000);
  assert.deepEqual(plan.map(item => item.id), ['sooner', 'later']);
  assert.equal(plan[0].title, 'Lebih cepat');
  assert.equal(plan[1].join, 'https://meet.example/abc');
  assert.equal(plan[0].at, Date.parse(sooner) - reminderLeadMs);
  assert.equal(plan[1].start, future);
  assert.deepEqual(reminderPlan(null, now), []);
});
