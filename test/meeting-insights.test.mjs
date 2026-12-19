import assert from 'node:assert/strict';
import test from 'node:test';
import { openMeetings } from '../src/meetings.mjs';
import { carryOverItems, deriveTitle, recapEvidence } from '../src/meeting-insights.mjs';
import { followUpDraft, followUpMessages, mailtoUrl, parseFollowUp } from '../src/follow-up.mjs';

test('auto-title derives a concise title from notes or transcript and only replaces default titles', () => {
  assert.equal(deriveTitle('Rencana peluncuran kuartal empat\nDetail lain', ''), 'Rencana peluncuran kuartal empat');
  assert.equal(deriveTitle('', 'Mikrofon: Kita setuju rilis hari Jumat.'), 'Kita setuju rilis hari Jumat');
  assert.equal(deriveTitle('   ', ''), null);
  const repo = openMeetings(':memory:');
  try {
    const first = repo.start('Rapat 19 Des 2026, 17.30');
    repo.save(first, 'Tinjau anggaran pemasaran', '');
    repo.end(first);
    assert.equal(repo.get(first).title, 'Tinjau anggaran pemasaran');
    const second = repo.start('Rapat 20 Des 2026, 09.00');
    repo.save(second, '', 'Sistem: Diskusi arsitektur rilis baru.');
    repo.end(second);
    assert.equal(repo.get(second).title, 'Diskusi arsitektur rilis baru');
    const third = repo.start('Judul khusus');
    repo.save(third, 'Catatan apa saja', '');
    repo.end(third);
    assert.equal(repo.get(third).title, 'Judul khusus');
  } finally { repo.close(); }
});

test('recap rating is stored, can be changed or cleared, and rejects unknown values', () => {
  const repo = openMeetings(':memory:');
  try {
    const id = repo.start('Rapat nilai');
    repo.end(id);
    assert.equal(repo.get(id).rating, null);
    assert.equal(repo.rateRecap(id, 'good'), 'good');
    assert.equal(repo.get(id).rating, 'good');
    assert.equal(repo.rateRecap(id, 'bad'), 'bad');
    assert.equal(repo.get(id).rating, 'bad');
    assert.equal(repo.rateRecap(id, null), null);
    assert.equal(repo.get(id).rating, null);
    assert.throws(() => repo.rateRecap(id, 'great'), /penilaian catatan/);
  } finally { repo.close(); }
});

test('recap evidence quotes relevant transcript and notes per heading', () => {
  const meeting = {
    transcript: 'Nina: Kita putuskan rilis ditunda satu minggu karena audit keamanan.\nBudi: Anggaran pemasaran tetap dipakai.',
    notes: 'Pemasaran menyiapkan kampanye baru.',
    recap: '## Keputusan\nRilis ditunda satu minggu.\n## Tindak lanjut\nPemasaran menyiapkan kampanye.',
  };
  const evidence = recapEvidence(meeting);
  assert.ok(evidence.length >= 2);
  assert.ok(evidence.some(item => item.heading === 'Keputusan' && /ditunda/.test(item.quote)));
  assert.ok(evidence.some(item => item.source === 'Transkrip' || item.source === 'Catatan'));
  assert.deepEqual(recapEvidence({ recap: '', transcript: 'Nina: Rahasia.', notes: '' }), []);
  const repo = openMeetings(':memory:');
  try {
    const id = repo.start('Bukti');
    repo.save(id, 'Catatan rapat', 'Nina: Rilis ditunda.');
    repo.end(id);
    repo.queueRecap(id);
    repo.completeRecap(id, repo.get(id), '## Keputusan\nRilis ditunda.');
    assert.match(repo.recapEvidence(id)[0].quote, /ditunda/);
  } finally { repo.close(); }
});

test('carry-over pulls open items from the previous meeting recap only when present', () => {
  assert.deepEqual(carryOverItems('## Tindak lanjut\n- Kirim proposal\n2. Cek kontrak\n## Lainnya\n- Bukan item'), ['Kirim proposal', 'Cek kontrak']);
  assert.deepEqual(carryOverItems('## Ringkasan\n- Tidak relevan'), []);
  const repo = openMeetings(':memory:');
  try {
    const first = repo.start('Rapat pertama');
    repo.save(first, 'Catatan', '');
    repo.end(first);
    repo.queueRecap(first);
    repo.completeRecap(first, repo.get(first), '## Tindak lanjut\n- Kirim proposal\n## Pertanyaan terbuka\n- Siapa penanggung jawab?');
    const second = repo.start('Rapat kedua');
    const carry = repo.get(second).carryOver;
    assert.equal(carry.id, first);
    assert.deepEqual(carry.items, ['Kirim proposal', 'Siapa penanggung jawab?']);
    repo.end(second);
    assert.equal(repo.get(second).carryOver.id, first);
  } finally { repo.close(); }
});

test('auto-end setting persists and rejects non-boolean values', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.autoEndEnabled(), false);
    assert.equal(repo.setAutoEndEnabled(true), true);
    assert.equal(repo.autoEndEnabled(), true);
    assert.equal(repo.setAutoEndEnabled(false), false);
    assert.throws(() => repo.setAutoEndEnabled('yes'), /akhiri otomatis/);
  } finally { repo.close(); }
});

test('call detection setting persists and rejects non-boolean values', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.callDetectEnabled(), false);
    assert.equal(repo.setCallDetectEnabled(true), true);
    assert.equal(repo.callDetectEnabled(), true);
    assert.equal(repo.setCallDetectEnabled(false), false);
    assert.throws(() => repo.setCallDetectEnabled('yes'), /deteksi panggilan/);
  } finally { repo.close(); }
});

test('screen snapshot setting persists and rejects non-boolean values', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.screenSnapshotEnabled(), false);
    assert.equal(repo.setScreenSnapshotEnabled(true), true);
    assert.equal(repo.screenSnapshotEnabled(), true);
    assert.equal(repo.setScreenSnapshotEnabled(false), false);
    assert.throws(() => repo.setScreenSnapshotEnabled(1), /snapshot layar/);
  } finally { repo.close(); }
});

test('overlay opacity and custom actions validate limits and persist', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.overlayOpacity(), 72);
    assert.equal(repo.setOverlayOpacity(55), 55);
    assert.throws(() => repo.setOverlayOpacity(20), /opacity/);
    assert.throws(() => repo.setOverlayOpacity('x'), /opacity/);
    for (const label of ['Ringkas cepat', 'Tanya risiko', 'Buat daftar', 'Saran singkat']) {
      repo.addOverlayAction(label, `Instruksi ${label}`);
    }
    assert.equal(repo.overlayActions().length, 4);
    assert.throws(() => repo.addOverlayAction('Lima', 'Instruksi'), /Maksimum empat/);
    const removed = repo.removeOverlayAction(repo.overlayActions()[0].id);
    assert.equal(removed.length, 3);
    assert.deepEqual(repo.overlayActions().map(action => action.label), ['Tanya risiko', 'Buat daftar', 'Saran singkat']);
  } finally { repo.close(); }
});

test('follow-up drafts parse structured JSON, fenced JSON, and plain text fallback', () => {
  assert.deepEqual(parseFollowUp('{"subject":"Tindak lanjut","body":"Halo tim"}'), { subject: 'Tindak lanjut', body: 'Halo tim' });
  assert.deepEqual(parseFollowUp('```json\n{"subject":"Rilis","body":"Isi rapat"}\n```'), { subject: 'Rilis', body: 'Isi rapat' });
  assert.deepEqual(parseFollowUp('Subjek: Rapat minggu ini\nKeputusan sudah disepakati.'), { subject: 'Rapat minggu ini', body: 'Keputusan sudah disepakati.' });
  assert.deepEqual(parseFollowUp('Paragraf bebas tanpa subjek.'), { subject: 'Tindak lanjut rapat', body: 'Paragraf bebas tanpa subjek.' });
  assert.throws(() => parseFollowUp('   '), /kosong/);
});

test('follow-up messages send tone and meeting context, and mailto encodes fields', async () => {
  const meeting = {
    title: 'Rapat rilis', notes: 'Catatan penting', transcript: 'Nina: Setuju rilis.',
    recap: { state: 'ready', body: '## Keputusan\nRilis Jumat.' },
  };
  const messages = followUpMessages(meeting, 'ramah');
  assert.match(messages[0].content, /ramah/);
  assert.match(messages[1].content, /Rilis Jumat/);
  assert.throws(() => followUpMessages(meeting, 'marah'), /nada email/);
  const draft = await followUpDraft(meeting, { endpoint: 'https://model.example/v1/chat/completions', model: 'fixture' }, 'formal', undefined,
    async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'fixture');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"subject":"Rilis","body":"Tim, rilis Jumat."}' } }] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    });
  assert.deepEqual(draft, { subject: 'Rilis', body: 'Tim, rilis Jumat.' });
  const url = mailtoUrl(draft, 'tim@example.com');
  assert.match(url, /^mailto:tim%40example\.com\?/);
  assert.match(url, /subject=Rilis/);
  assert.match(decodeURIComponent(url), /Tim, rilis Jumat\./);
  assert.throws(() => mailtoUrl(draft, 'bukan-email'), /Alamat email/);
});
