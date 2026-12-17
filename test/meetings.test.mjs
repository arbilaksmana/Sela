import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { meetingMarkdown, openMeetings } from '../src/meetings.mjs';

test('sebuah rapat dapat dipulihkan setelah aplikasi ditutup lalu diselesaikan dan diekspor', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sela-test-'));
  const path = join(dir, 'meetings.sqlite');
  let repo = openMeetings(path);
  try {
    const id = repo.start('Kesiapan rilis');
    repo.save(id, 'Tunggu audit distribusi.', 'Nina: Rilis setelah audit selesai.');
    repo.appendTranscript(id, 'Mikrofon: Siapkan catatan rilis.');
    repo.addAnswer(id, 'Kapan rilis?', 'Setelah audit selesai.', 'gemma4');
    repo.close();
    repo = openMeetings(path);
    assert.throws(() => repo.start('Rapat kedua'), /Akhiri rapat aktif/);
    assert.equal(repo.get(id).ended_at, null);
    repo.end(id);
    const ended = repo.get(id);
    assert.match(ended.ended_at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(ended.transcript, 'Nina: Rilis setelah audit selesai.\nMikrofon: Siapkan catatan rilis.');
    assert.throws(() => repo.appendTranscript(id, 'Baris setelah rapat berakhir.'), /Rapat sudah berakhir/);
    assert.match(meetingMarkdown(ended), /## Jawaban asisten\n\n### Kapan rilis\?\n\nModel: gemma4\n\nSetelah audit selesai\./);
    const next = repo.start('Rapat kedua');
    assert.equal(repo.list()[0].id, next);
  } finally {
    repo.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('referensi menemukan bagian relevan di akhir file dan tidak bocor antar rapat', () => {
  const repo = openMeetings(':memory:');
  try {
    const previous = repo.start('Rapat lama');
    const [old] = repo.addReference(previous, 'gaji.txt', 'Referensi khusus rapat terdahulu');
    repo.end(previous);
    const current = repo.start('Rapat baru');
    repo.addReference(current, 'kebijakan.txt', 'Pengantar. '.repeat(200) + 'Perubahan kontrak disetujui.');
    assert.match(repo.referenceText(current, 'kontrak')[0].excerpt, /Perubahan kontrak disetujui/);
    repo.removeReference(current, old.id);
    assert.deepEqual(repo.get(previous).references.map(row => row.name), ['gaji.txt']);
    assert.deepEqual(repo.get(current).references.map(row => row.name), ['kebijakan.txt']);
    repo.removeReference(current, repo.get(current).references[0].id);
    assert.deepEqual(repo.referenceText(current, 'kontrak'), []);
  } finally {
    repo.close();
  }
});

test('folder rapat dibuat tanpa membedakan huruf besar, disaring di riwayat, dan bisa dilepas', () => {
  const repo = openMeetings(':memory:');
  try {
    const first = repo.start('Alpha');
    repo.save(first, 'Catatan Alpha', '');
    assert.equal(repo.setFolder(first, 'Klien'), 'Klien');
    repo.end(first);
    const second = repo.start('Beta');
    repo.save(second, 'Catatan Beta', '');
    assert.equal(repo.setFolder(second, 'klien'), 'Klien');
    repo.end(second);
    const third = repo.start('Gamma');
    repo.save(third, 'Catatan Gamma', '');
    repo.end(third);
    const folders = repo.folders();
    assert.deepEqual(folders.map(folder => folder.name), ['Klien']);
    assert.equal(repo.get(first).folder, 'Klien');
    assert.equal(repo.get(second).folder, 'Klien');
    assert.equal(repo.get(third).folder, null);
    assert.deepEqual(repo.list('', String(folders[0].id)).map(item => item.id), [second, first]);
    assert.deepEqual(repo.list('', 'none').map(item => item.id), [third]);
    assert.deepEqual(repo.list('Gamma', 'none').map(item => item.id), [third]);
    assert.deepEqual(repo.list('Alpha', String(folders[0].id)).map(item => item.id), [first]);
    assert.deepEqual(repo.list('Alpha', 'none'), []);
    assert.equal(repo.setFolder(second, ''), null);
    assert.equal(repo.get(second).folder, null);
    assert.deepEqual(repo.list('', 'none').map(item => item.id), [third, second]);
    assert.throws(() => repo.setFolder(third, 'x'.repeat(61)), /Nama folder/);
  } finally { repo.close(); }
});

test('saringan folder diterapkan sebelum batas 100 agar rapat lama tetap ditemukan', () => {
  const repo = openMeetings(':memory:');
  try {
    let target;
    for (let index = 0; index < 105; index++) {
      const id = repo.start(`Rapat ${index}`);
      repo.save(id, index === 0 ? 'Kata kunci unik Nol' : `Kata kunci unik ${index}`, '');
      repo.end(id);
      if (index === 0) {
        target = id;
        repo.setFolder(target, 'Lama');
      }
    }
    const folder = repo.folders()[0];
    assert.deepEqual(repo.list('', String(folder.id)).map(row => row.id), [target]);
    assert.equal(repo.list('', 'none').length, 100);
    assert.deepEqual(repo.list('Kata kunci unik', String(folder.id)).map(row => row.id), [target]);
    assert.equal(repo.list('Kata kunci unik', 'none').length, 100);
    assert.deepEqual(repo.list('Nol', '').map(row => row.id), [target]);
  } finally { repo.close(); }
});

test('jawaban menyimpan sumber dokumen dan web serta menandai pencarian gagal', () => {
  const repo = openMeetings(':memory:');
  try {
    const id = repo.start('Sumber jawaban');
    repo.addAnswer(id, 'Apa keputusan?', 'Demo disetujui.', 'model', [
      { type: 'reference', name: 'demo.txt' },
      { type: 'web', title: 'Rilis terbaru', url: 'https://example.test/rilis' },
      { type: 'web-error', name: 'Pencarian web gagal' },
      { type: 'unknown', name: 'Diabaikan' },
      { type: 'web', title: 'Duplikat url', url: 'javascript:alert(1)' },
    ]);
    const saved = repo.get(id).answers[0];
    assert.deepEqual(saved.sources, [
      { type: 'reference', name: 'demo.txt' },
      { type: 'web', title: 'Rilis terbaru', url: 'https://example.test/rilis' },
      { type: 'web-error', name: 'Pencarian web gagal' },
      { type: 'web', title: 'Duplikat url' },
    ]);
    assert.match(repo.active().lastSources, /demo\.txt/);
    assert.match(meetingMarkdown(repo.get(id)), /Sumber: Dokumen: demo\.txt · Rilis terbaru \(https:\/\/example\.test\/rilis\) · Pencarian web gagal · Duplikat url/);
  } finally { repo.close(); }
});

test('pengaturan nama pembicara otomatis tersimpan dan menolak nilai bukan boolean', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.autoSpeakerNamesEnabled(), false);
    assert.equal(repo.setAutoSpeakerNamesEnabled(true), true);
    assert.equal(repo.autoSpeakerNamesEnabled(), true);
    assert.equal(repo.setAutoSpeakerNamesEnabled(false), false);
    assert.throws(() => repo.setAutoSpeakerNamesEnabled('ya'), /pilihan nama pembicara otomatis/);
  } finally { repo.close(); }
});

test('pengaturan pengingat kalender tersimpan dan menolak nilai bukan boolean', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.calendarRemindersEnabled(), false);
    assert.equal(repo.setCalendarRemindersEnabled(true), true);
    assert.equal(repo.calendarRemindersEnabled(), true);
    assert.equal(repo.setCalendarRemindersEnabled(false), false);
    assert.throws(() => repo.setCalendarRemindersEnabled(1), /pilihan pengingat kalender/);
  } finally { repo.close(); }
});

test('pengaturan pencarian web tersimpan dan menolak nilai bukan boolean', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.webSearchEnabled(), false);
    assert.equal(repo.setWebSearchEnabled(true), true);
    assert.equal(repo.webSearchEnabled(), true);
    assert.equal(repo.setWebSearchEnabled(false), false);
    assert.equal(repo.webSearchEnabled(), false);
    assert.throws(() => repo.setWebSearchEnabled('ya'), /pilihan pencarian web/);
  } finally { repo.close(); }
});

test('perlindungan panel tersimpan dan mengabaikan nilai yang bukan pilihan', () => {
  const repo = openMeetings(':memory:');
  try {
    assert.equal(repo.overlayProtection(), false);
    assert.throws(() => repo.setOverlayProtection('ya'), /pilihan perlindungan panel/);
    assert.equal(repo.setOverlayProtection(true), true);
    assert.equal(repo.overlayProtection(), true);
    assert.equal(repo.setOverlayProtection(false), false);
    assert.equal(repo.overlayProtection(), false);
  } finally { repo.close(); }
});

test('pencarian memakai catatan terbaru dan riwayat tidak mengutip rapat aktif atau rapat yang sama', () => {
  const repo = openMeetings(':memory:');
  try {
    const prior = repo.start('Perencanaan');
    repo.save(prior, 'Jadwal pembelian', 'Belum ada keputusan');
    repo.end(prior);
    const current = repo.start('Pelaksanaan');
    repo.save(current, '', 'Kontrak disetujui sekarang');
    repo.save(prior, 'Kontrak harus selesai Jumat', 'Pemasok sudah dipilih');
    assert.deepEqual(repo.list('pembelian'), []);
    assert.deepEqual(repo.list('" OR kontrak*').map(row => row.id).sort(), [prior, current]);
    assert.deepEqual(repo.list('"*:'), []);
    assert.deepEqual(repo.sources(current, 'kontrak').map(row => [row.title, row.excerpt]), [['Perencanaan', 'Kontrak harus selesai Jumat']]);
    assert.deepEqual(repo.sources(prior, 'kontrak'), []);
  } finally {
    repo.close();
  }
});
