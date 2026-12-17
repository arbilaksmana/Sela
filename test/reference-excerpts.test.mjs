import assert from 'node:assert/strict';
import test from 'node:test';
import { referenceExcerpts } from '../src/reference-excerpts.mjs';

test('relevant document excerpts are ranked first and total context stays bounded', () => {
  const files = [
    { name: 'umum.txt', content: 'Pengantar umum tanpa istilah yang ditanyakan. '.repeat(80) },
    { name: 'kontrak.txt', content: `${'Pasal lain. '.repeat(500)}Perubahan kontrak disetujui direksi.` },
    { name: 'lain.txt', content: 'Dokumen lain. '.repeat(200) },
  ];
  const selected = referenceExcerpts(files, 'Bagaimana perubahan kontrak?');
  assert.equal(selected[0].name, 'kontrak.txt');
  assert.match(selected[0].excerpt, /Perubahan kontrak disetujui/);
  assert.ok(selected.reduce((total, file) => total + file.excerpt.length, 0) <= 8_000);
  const small = referenceExcerpts(files, '', { maxChars: 500 });
  assert.equal(small.length, 1);
  assert.equal(small[0].name, 'umum.txt');
  assert.equal(small[0].excerpt.length, 500);
});
