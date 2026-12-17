import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMeetingExport } from '../src/meeting-export.mjs';

test('file exports include meeting content but omit stale recaps, references, and private metadata', () => {
  const meeting = {
    title: 'Rencana <Tim>', started_at: 'start', ended_at: 'end', notes: 'A&B', transcript: '<img src="https://example.test">',
    answers: [{ question: 'Kapan?', model: 'model', answer: 'Jumat' }],
    recap: { state: 'ready', body: 'Jadwal final' }, references: [{ content: 'INTERNAL_FILE' }], calendar: { url: 'INVITE_LINK' },
  };
  const json = renderMeetingExport(meeting, 'json');
  assert.equal(JSON.parse(json).recap, 'Jadwal final');
  assert.doesNotMatch(json, /INTERNAL_FILE|INVITE_LINK/);
  assert.match(renderMeetingExport(meeting, 'txt'), /Rencana <Tim>[\s\S]*Jadwal final[\s\S]*Jumat/);
  const html = renderMeetingExport(meeting, 'html');
  assert.match(html, /<h1>Rencana &lt;Tim&gt;<\/h1>/);
  assert.match(html, /&lt;img src=&quot;https:\/\/example.test&quot;&gt;/);
  assert.doesNotMatch(html, /<img|INTERNAL_FILE|INVITE_LINK/);
  assert.doesNotMatch(renderMeetingExport({ ...meeting, recap: { state: 'stale', body: 'STALE' } }, 'pdf'), /STALE/);
  assert.throws(() => renderMeetingExport(meeting, 'exe'), /format ekspor/);
});
