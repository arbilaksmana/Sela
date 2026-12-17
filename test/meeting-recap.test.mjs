import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { meetingMarkdown, openMeetings } from '../src/meetings.mjs';
import { recapQueue, summarizeLiveMeeting, summarizeMeeting } from '../src/meeting-recap.mjs';
import { createLiveRecapScheduler } from '../src/live-recap-scheduler.mjs';
import { answerHistory } from '../src/history-answer.mjs';
import { recapTemplateGroups } from '../src/recap-templates.mjs';

const config = { endpoint: 'https://model.example/v1/chat/completions', model: 'fixture' };

test('enabled recaps recover after reopening; only fresh summaries are searchable and exported', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'sela-recap-'));
  const path = join(directory, 'meetings.sqlite');
  let db = openMeetings(path);
  try {
    const optedOut = db.start('Before opting in');
    db.save(optedOut, 'private', '');
    db.end(optedOut);
    assert.equal(db.pendingRecap(), undefined);
    db.setRecapEnabled(true);
    const id = db.start('Launch');
    db.save(id, 'Typed notes', '');
    db.end(id);
    assert.equal(db.recap(id).state, 'pending');
    db.close();
    db = openMeetings(path);
    const queue = recapQueue(db, async () => config, () => {}, async meeting => {
      assert.equal(meeting.notes, 'Typed notes');
      return 'Decision: Cedar';
    });
    await queue.run();
    assert.equal(db.recap(id).state, 'ready');
    assert.equal(db.recap(optedOut), null);
    assert.deepEqual(db.list('Cedar').map(item => item.id), [id]);
    assert.match(meetingMarkdown(db.get(id)), /## Rangkuman AI\n\nDecision: Cedar/);
    db.save(id, 'Revised typed notes', '');
    assert.equal(db.recap(id).state, 'stale');
    assert.deepEqual(db.list('Cedar'), []);
    assert.doesNotMatch(meetingMarkdown(db.get(id)), /Decision: Cedar/);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('generation failures preserve old notes; retry cannot publish a result from edited input', async () => {
  const db = openMeetings(':memory:');
  try {
    const id = db.start('Failure');
    db.save(id, 'First version', '');
    assert.throws(() => db.queueRecap(id), /Akhiri rapat/);
    db.end(id);
    db.queueRecap(id);
    const queue = recapQueue(db, async () => config, () => {}, async () => { throw new Error('Provider offline'); });
    await queue.run();
    assert.equal(db.get(id).notes, 'First version');
    assert.match(db.recap(id).error, /offline/);
    db.queueRecap(id);
    const retry = recapQueue(db, async () => config, () => {}, async () => {
      db.save(id, 'New version', '');
      return 'Based on old notes';
    });
    await retry.run();
    assert.match(db.recap(id).error, /berubah/);
    assert.equal(db.recap(id).body, '');
  } finally { db.close(); }
});

test('long meetings summarize both ends and the middle of the transcript before combining', async () => {
  const transcript = `Opening ${'a'.repeat(14_000)}\nMiddle ${'b'.repeat(14_000)}\nClosing ${'c'.repeat(14_000)}`;
  const evidence = [];
  await summarizeMeeting({ title: 'Long', notes: 'Written reminder', transcript }, config, undefined, async (_url, options) => {
    evidence.push(JSON.parse(JSON.parse(options.body).messages[1].content).evidence);
    return Response.json({ choices: [{ message: { content: `Summary part ${evidence.length}` } }] });
  });
  assert.ok(evidence.some(part => part.notes === 'Written reminder'));
  const covered = evidence.flatMap(part => part.transcript ?? []).join('');
  assert.equal(covered, transcript);
  assert.ok(evidence.at(-1).drafts.length > 2);
});

test('an interrupted recap is not sent to a model that replaced the original destination', async () => {
  const db = openMeetings(':memory:');
  try {
    const id = db.start('Private');
    db.save(id, 'Private notes', '');
    db.end(id);
    db.queueRecap(id);
    const first = recapQueue(db, async () => config, () => {}, async () => {
      first.close();
      return 'Not persisted after quit';
    });
    await first.run();
    assert.equal(db.recap(id).state, 'pending');
    let sent = false;
    const restarted = recapQueue(db, async () => ({ ...config, endpoint: 'https://different.example/v1/chat/completions' }),
      () => {}, async () => { sent = true; return 'Should not send'; });
    await restarted.run();
    assert.equal(sent, false);
    assert.match(db.recap(id).error, /Model berubah/);
  } finally { db.close(); }
});

test('resuming a finished meeting preserves its answers and rejects the previous session recap and history evidence', async () => {
  const db = openMeetings(':memory:');
  try {
    db.setRecapEnabled(true);
    const id = db.start('Planning');
    const started = db.get(id).started_at;
    db.save(id, 'Orientasi Rabu', 'Sistem: Pembahasan awal');
    db.addAnswer(id, 'Kapan?', 'Rabu', 'fixture');
    db.end(id);
    let remaining;
    const complete = new Promise(resolve => { remaining = resolve; });
    let reached;
    const asked = new Promise(resolve => { reached = resolve; });
    let observed = 0;
    const queue = recapQueue(db, async () => config, () => {}, async () => {
      if (++observed === 1) {
        reached();
        return complete;
      }
      return 'New session recap';
    });
    const job = queue.run();
    await asked;
    const other = db.start('Other');
    assert.throws(() => db.resume(id), /Akhiri rapat aktif/);
    db.end(other);
    assert.equal(db.resume(id), id);
    assert.equal(db.active().lastAnswer, 'Rabu');
    assert.equal(db.get(id).started_at, started);
    assert.equal(db.get(id).transcript, 'Sistem: Pembahasan awal');
    assert.equal(db.recap(id).state, 'stale');
    const historyResult = await answerHistory(db, async () => config, 'Orientasi', '', async () => {
      assert.fail('Do not send history evidence from a resumed meeting');
    }, async () => [{ id, title: 'Planning', started_at: started, excerpt: 'Old semantic match' }]);
    assert.deepEqual(historyResult.sources, []);
    db.end(id);
    remaining('Obsolete recap');
    await job;
    assert.equal(observed, 2);
    assert.equal(db.recap(id).body, 'New session recap');
    assert.equal(db.list('Planning')[0].id, id);
    assert.ok(db.list('Planning')[0].prior_ms >= 0);
  } finally { db.close(); }
});

test('a Notepad meeting keeps its template for automatic generation and can be rewritten without changing the source', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'sela-template-'));
  const path = join(directory, 'meetings.sqlite');
  let db = openMeetings(path);
  try {
    assert.equal(new Set(recapTemplateGroups.flatMap(group => group.templates.map(template => template.id))).size, 29);
    const id = db.start('Daily', undefined, true);
    db.save(id, 'Tim menyelesaikan tugas.', 'Sistem: Pengujian berjalan.');
    db.setRecapTemplate(id, 'standup');
    db.setRecapEnabled(true);
    db.end(id);
    assert.throws(() => db.setRecapTemplate(id, 'board'), /Tunggu/);
    db.close();
    db = openMeetings(path);
    assert.equal(db.get(id).notepad, true);
    const prompts = [];
    const queue = recapQueue(db, async () => config, () => {}, (meeting, config, signal) => summarizeMeeting(meeting, config, signal,
      async (_url, options) => {
        const [system, user] = JSON.parse(options.body).messages;
        prompts.push(system.content);
        assert.deepEqual(JSON.parse(user.content).evidence, {
          notes: 'Tim menyelesaikan tugas.', transcript: 'Sistem: Pengujian berjalan.',
        });
        return Response.json({ choices: [{ message: { content: 'Rangkuman ' + meeting.recapTemplate } }] });
      }));
    await queue.run();
    assert.match(prompts[0], /Pembaruan per orang[\s\S]*Lewati bagian/);
    assert.throws(() => db.setRecapTemplate(id, 'not-a-template'), /Pilih templat/);
    db.setRecapTemplate(id, 'board');
    assert.equal(db.recap(id).state, 'stale');
    db.queueRecap(id);
    await queue.run();
    assert.match(prompts[1], /Arahan strategis[\s\S]*Keputusan dewan/);
    assert.equal(db.recap(id).body, 'Rangkuman board');
    db.resume(id);
    assert.equal(db.get(id).notepad, true);
    assert.equal(db.get(id).recapTemplate, 'board');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('custom recap templates validate input, drive summaries, and fall back when deleted', async () => {
  const db = openMeetings(':memory:');
  try {
    assert.throws(() => db.addCustomTemplate({ title: 'X', context: 'C', sections: [] }), /1 sampai 10/);
    assert.throws(() => db.addCustomTemplate({ title: 'X', context: 'C', sections: ['A', 'a'] }), /tidak boleh sama/);
    assert.throws(() => db.addCustomTemplate({ title: '', context: 'C', sections: ['A'] }), /Nama templat/);
    const template = db.addCustomTemplate({ title: 'Rapat vendor', context: 'Tinjauan pemasok.', sections: ['Ringkasan', 'Risiko', 'Langkah'] });
    assert.equal(template.id, 'custom:1');
    assert.deepEqual(db.customTemplates().map(item => [item.id, item.title, item.sections]), [['custom:1', 'Rapat vendor', ['Ringkasan', 'Risiko', 'Langkah']]]);
    const id = db.start('Vendor');
    db.save(id, 'Kontrak diperpanjang.', '');
    db.setRecapTemplate(id, template.id);
    assert.throws(() => db.setRecapTemplate(id, 'custom:99'), /Pilih templat/);
    db.end(id);
    db.queueRecap(id);
    const prompts = [];
    const queue = recapQueue(db, async () => config, () => {}, (meeting, _config, signal, _request, resolved) => {
      assert.equal(resolved.title, 'Rapat vendor');
      return summarizeMeeting(meeting, _config, signal, async (_url, options) => {
        const [system] = JSON.parse(options.body).messages;
        prompts.push(system.content);
        return Response.json({ choices: [{ message: { content: 'Rangkuman vendor' } }] });
      }, resolved);
    });
    await queue.run();
    assert.match(prompts[0], /Tinjauan pemasok[\s\S]*Risiko; Langkah/);
    assert.equal(db.recap(id).state, 'ready');
    db.removeCustomTemplate(template.id);
    assert.deepEqual(db.customTemplates(), []);
    assert.equal(db.get(id).recapTemplate, 'general');
    assert.equal(db.recap(id).state, 'stale');
    assert.throws(() => db.removeCustomTemplate(template.id), /tidak ditemukan/);
  } finally { db.close(); }
});

test('live summaries use only the latest transcript with the chosen template and clear on resume', async () => {
  const db = openMeetings(':memory:');
  try {
    assert.equal(db.liveRecapEnabled(), false);
    assert.equal(db.setLiveRecapEnabled(true), true);
    assert.equal(db.liveRecapEnabled(), true);
    const id = db.start('Live sync');
    assert.deepEqual(db.get(id).liveRecap, null);
    assert.throws(() => db.saveLiveRecap(id, ''), /Ringkasan langsung/);
    const transcript = `PENANDA-AWAL${'x'.repeat(17_000)}TERBARU`;
    assert.ok(transcript.length > 16_000);
    db.save(id, `Catatan penting ${'x'.repeat(9_000)} akhir`, transcript);
    const evidence = [];
    let systemContent = '';
    const summary = await summarizeLiveMeeting({ title: 'Live sync', notes: db.get(id).notes, transcript },
      config, undefined, async (_url, options) => {
        const [system, user] = JSON.parse(options.body).messages;
        systemContent = system.content;
        const payload = JSON.parse(user.content);
        assert.equal(payload.live, true);
        evidence.push(payload.evidence);
        return Response.json({ choices: [{ message: { content: 'Sedang berjalan' } }] });
      }, { context: 'Sinkronisasi mingguan.', sections: ['Kemajuan', 'Hambatan'] });
    assert.equal(summary, 'Sedang berjalan');
    assert.match(systemContent, /Sinkronisasi mingguan[\s\S]*Kemajuan; Hambatan/);
    assert.equal(evidence[0].transcript.length <= 16_000, true);
    assert.match(evidence[0].transcript, /TERBARU$/);
    assert.equal(evidence[0].transcript.includes('PENANDA-AWAL'), false);
    assert.match(evidence[0].notes, /akhir$/);
    assert.equal(evidence[0].notes.length <= 8_000, true);
    const saved = db.saveLiveRecap(id, 'Kemajuan: **Cedar** disetujui.');
    assert.equal(saved.body, 'Kemajuan: **Cedar** disetujui.');
    assert.match(saved.updated_at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(db.get(id).liveRecap.body, saved.body);
    db.end(id);
    assert.throws(() => db.saveLiveRecap(id, 'Terlambat'), /selama rapat aktif/);
    db.resume(id);
    assert.equal(db.get(id).liveRecap, null);
  } finally { db.close(); }
});

test('automatic live recaps run only when content changes and stop after disable or end', async () => {
  let meeting = { id: 1, notes: 'A', transcript: '', recapTemplate: 'general' };
  let enabled = true;
  let active = true;
  let calls = 0;
  const saved = [];
  const published = [];
  const scheduler = createLiveRecapScheduler({
    meetings: {
      isActive: id => active && id === 1,
      active: () => active ? { id: 1 } : null,
      get: () => ({ ...meeting }),
      template: id => ({ id, title: 'Umum', context: 'Rapat umum.', sections: ['Ringkasan'] }),
      liveRecapEnabled: () => enabled,
      saveLiveRecap: (id, body) => {
        const recap = { body, updated_at: new Date().toISOString() };
        saved.push(recap);
        return recap;
      },
    },
    provider: async () => ({ model: 'fixture' }),
    summarize: async snapshot => `Live ${++calls} ${snapshot.notes}`,
    publish: (id, recap) => published.push(recap.body),
    intervalMs: 10,
  });
  async function waitFor(predicate) {
    const deadline = Date.now() + 1_000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('Live recap scheduler timed out.');
      await wait(5);
    }
  }
  try {
    scheduler.schedule(1);
    await waitFor(() => calls === 1);
    assert.equal(saved[0].body, 'Live 1 A');
    assert.deepEqual(published, ['Live 1 A']);
    await wait(40);
    assert.equal(calls, 1);
    meeting = { ...meeting, notes: 'AB' };
    await waitFor(() => calls === 2);
    assert.equal(saved[1].body, 'Live 2 AB');
    enabled = false;
    await wait(60);
    meeting = { ...meeting, notes: 'ABC' };
    await wait(40);
    assert.equal(calls, 2);
    enabled = true;
    active = false;
    scheduler.schedule(1);
    await wait(40);
    assert.equal(calls, 2);
    assert.equal(await scheduler.run(1, true), null);
    await assert.rejects(scheduler.run(1, false), /selama rapat aktif/);
    active = true;
    meeting = { ...meeting, notes: 'ABCD' };
    scheduler.schedule(1);
    await waitFor(() => calls === 3);
    assert.equal(saved[2].body, 'Live 3 ABCD');
  } finally {
    scheduler.clear();
  }
});
