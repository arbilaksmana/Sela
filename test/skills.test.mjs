import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSkillMarkdown, resolveSlashMode } from '../src/skill-import.mjs';

test('skill markdown accepts frontmatter and falls back to the filename', () => {
  const withMeta = parseSkillMarkdown(`---
name: Humanizer
description: Tulis lebih natural
---
Gunakan kalimat pendek.`, 'whatever.md');
  assert.equal(withMeta.name, 'Humanizer');
  assert.equal(withMeta.description, 'Tulis lebih natural');
  assert.equal(withMeta.prompt, 'Tulis lebih natural\n\nGunakan kalimat pendek.');
  const plain = parseSkillMarkdown('Selalu sebutkan risiko.', 'riset-pasar.md');
  assert.equal(plain.name, 'riset pasar');
  assert.equal(plain.prompt, 'Selalu sebutkan risiko.');
  assert.throws(() => parseSkillMarkdown('   ', 'x.md'), /kosong/);
  assert.throws(() => parseSkillMarkdown('x'.repeat(4_001), 'x.md'), /Maksimum 4000 karakter/);
  assert.throws(() => parseSkillMarkdown('isi', 'x.md', undefined) && parseSkillMarkdown(`---\nname: \n---\nisi`, 'filename.md'), /Nama skill/);
});

test('slash mode resolves by id, name, or hyphenated name and strips only the command', () => {
  const options = [{ id: 'general', name: 'Umum' }, { id: 'custom-1', name: 'Riset Pasar' }];
  assert.deepEqual(resolveSlashMode('/riset-pasar Apa risikonya?', options, 'general'), {
    question: 'Apa risikonya?', mode: 'custom-1',
  });
  assert.deepEqual(resolveSlashMode('/Riset-Pasar  ringkas', options, 'general'), {
    question: 'ringkas', mode: 'custom-1',
  });
  assert.deepEqual(resolveSlashMode('/tidak-ada pertanyaan', options, 'general'), {
    question: '/tidak-ada pertanyaan', mode: 'general',
  });
  assert.deepEqual(resolveSlashMode('biasa saja', options, 'general'), { question: 'biasa saja', mode: 'general' });
});
