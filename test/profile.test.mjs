import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { detectGithubProjects, openProfile, parseMatchScore, preparationQuestion } from '../src/profile.mjs';

test('profile sources persist, but reach meetings only after enabling them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sela-profile-'));
  const path = join(dir, 'profile.sqlite');
  let profile = openProfile(path);
  try {
    profile.save('resume', 'CV.md', 'Membuat layanan katalog.');
    profile.save('role', 'Deskripsi pekerjaan', 'Perlu pengalaman katalog dan perbaikan pencarian.');
    profile.save('project', 'GitHub org/search', 'Fungsi indeks di src/search.mjs.');
    assert.equal(profile.meetingContext('Apa fungsi indeks?'), undefined);
    profile.enable(true);
    profile.close();
    profile = openProfile(path);
    const state = profile.view();
    assert.equal(state.enabled, true);
    assert.equal(state.role, 'Perlu pengalaman katalog dan perbaikan pencarian.');
    assert.match(profile.meetingContext('Apa fungsi indeks?').find(source => source.kind === 'project').excerpt, /src\/search\.mjs/);
    profile.enable(false);
    assert.equal(profile.meetingContext('Apa fungsi indeks?'), undefined);
    assert.match(profile.preparationContext().find(source => source.kind === 'resume').excerpt, /layanan katalog/);
    profile.remove(state.sources.find(source => source.kind === 'resume').id);
    assert.equal(profile.preparationContext().some(source => source.kind === 'resume'), false);
  } finally {
    profile.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('project entries can be refreshed at the five-repository limit', () => {
  const profile = openProfile(':memory:');
  try {
    for (let index = 0; index < 5; index++) profile.save('project', `GitHub owner/repo${index}`, 'Ringkasan lama');
    assert.throws(() => profile.save('project', 'GitHub owner/another', 'Ringkasan baru'), /Maksimum lima proyek/);
    const state = profile.save('project', 'GitHub owner/repo0', 'Cuplikan baru');
    assert.equal(state.sources.length, 5);
    assert.equal(profile.preparationContext().find(source => source.name === 'GitHub owner/repo0').excerpt, 'Cuplikan baru');
    assert.match(preparationQuestion('negotiation', 'Tawaran Rp20 juta'), /Tawaran Rp20 juta/);
  } finally {
    profile.close();
  }
});

test('proyek GitHub di CV terdeteksi tanpa duplikat dan saran hilang setelah ditambahkan', () => {
  const profile = openProfile(':memory:');
  try {
    const detected = detectGithubProjects('Lihat https://github.com/org/alpha, https://github.com/org/alpha.git dan https://github.com/settings/profile serta https://github.com/org/beta/tree/main.');
    assert.deepEqual(detected, ['https://github.com/org/alpha', 'https://github.com/org/beta']);
    profile.save('resume', 'CV.md', 'Portofolio: https://github.com/org/alpha dan https://github.com/org/beta');
    assert.deepEqual(profile.view().projectSuggestions, ['https://github.com/org/alpha', 'https://github.com/org/beta']);
    profile.save('project', 'GitHub org/alpha', 'Ringkasan alpha');
    assert.deepEqual(profile.view().projectSuggestions, ['https://github.com/org/beta']);
  } finally { profile.close(); }
});

test('riwayat persiapan menyimpan hasil terstruktur, dibatasi 20 entri, dan menghitung skor', () => {
  const profile = openProfile(':memory:');
  try {
    assert.throws(() => profile.savePreparation('role', '', ''), /tidak valid/);
    assert.throws(() => profile.savePreparation('unknown', '', 'Isi'), /tidak dikenal/);
    assert.match(preparationQuestion('match', ''), /objek JSON valid/);
    assert.equal(parseMatchScore('bukan json'), null);
    assert.equal(parseMatchScore('{"score":120}'), null);
    const match = parseMatchScore('```json\n{"score":78.4,"summary":"Cocok","matched":["Katalog"],"partial":[],"missing":["Go"],"next":["Latihan"]}\n```');
    assert.deepEqual(match, { score: 78, summary: 'Cocok', matched: ['Katalog'], partial: [], missing: ['Go'], next: ['Latihan'] });
    const state = profile.savePreparation('match', '  Posisi backend  ', '{"score":78}', match);
    assert.equal(state.preparations.length, 1);
    assert.equal(state.preparations[0].task, 'match');
    const record = profile.preparation(state.preparations[0].id);
    assert.equal(record.detail, 'Posisi backend');
    assert.equal(record.structured.score, 78);
    assert.throws(() => profile.preparation(999), /tidak ditemukan/);
    for (let index = 0; index < 21; index++) profile.savePreparation('letter', '', `Surat ${index}`);
    const list = profile.view().preparations;
    assert.equal(list.length, 20);
    assert.equal(list[0].preview, 'Surat 20');
    profile.removePreparation(list[0].id);
    assert.equal(profile.view().preparations.length, 19);
    assert.throws(() => profile.preparation(list[0].id), /tidak ditemukan/);
  } finally { profile.close(); }
});
