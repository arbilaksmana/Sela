import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSources, parseSources } from '../src/answer-sources.mjs';

test('source labels distinguish documents, web citations, history, and failed search', () => {
  const sources = parseSources(JSON.stringify([
    { type: 'reference', name: 'kebijakan.pdf' },
    { type: 'web', title: 'Berita', url: 'https://example.test/a' },
    { type: 'web', title: 'Berita', url: 'https://example.test/a' },
    { type: 'history', title: 'Rapat lama' },
    { type: 'profile', name: 'Profil' },
    { type: 'context', name: 'Konteks browser' },
    { type: 'web-error', name: 'Pencarian web gagal' },
  ]));
  assert.equal(formatSources(sources), 'Sumber: Dokumen: kebijakan.pdf · Berita (https://example.test/a) · Riwayat: Rapat lama · Profil · Konteks browser · Pencarian web gagal');
  assert.deepEqual(parseSources('not json'), []);
  assert.deepEqual(parseSources(null), []);
  assert.equal(formatSources([]), '');
});
