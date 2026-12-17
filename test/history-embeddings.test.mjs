import assert from 'node:assert/strict';
import test from 'node:test';
import { answerHistory } from '../src/history-answer.mjs';
import { embeddingConfig, historyEmbeddings, searchLibrary } from '../src/history-embeddings.mjs';
import { openMeetings } from '../src/meetings.mjs';

const config = { endpoint: 'http://127.0.0.1:11434', model: 'fixture-embed' };
const chat = async () => ({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'fixture-chat', local: true });

test('local semantic recall adds a source with no shared keywords, invalidates edits and excludes active meetings', async () => {
  const db = openMeetings(':memory:');
  let available = true;
  const observed = [];
  const index = historyEmbeddings(db, () => {}, async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/embed');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    const { input, model } = JSON.parse(options.body);
    assert.equal(model, 'fixture-embed');
    observed.push(...input);
    return available ? Response.json({ embeddings: input.map(item => /onboarding|orientasi/.test(item) ? [1, 0, 0] : [0, 1, 0]) })
      : new Response(null, { status: 503 });
  });
  const question = 'Kapan onboarding?';
  const ask = () => answerHistory(db, chat, question, '', async (_url, options) => {
    const { evidence } = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert.equal(evidence.length, 1);
    assert.match(evidence[0].excerpt, /orientasi/);
    return Response.json({ choices: [{ message: { content: 'Rabu [1]' } }] });
  }, index.search);
  try {
    const relevant = db.start('Agenda SDM');
    db.save(relevant, 'Sesi orientasi berlangsung Rabu.', '');
    db.end(relevant);
    db.setFolder(relevant, 'SDM');
    const other = db.start('Produk');
    db.save(other, 'Perbaiki navigasi.', '');
    db.end(other);
    const live = db.start('Rapat aktif');
    db.save(live, 'Sesi orientasi Kamis. RAHASIA', '');
    assert.deepEqual(await ask(), { sources: [], answer: '' });
    assert.deepEqual(observed, []);
    index.configure(config);
    await index.start();
    assert.equal(index.status().indexed, 2);
    assert.equal((await ask()).sources[0].id, relevant);
    const semantic = await searchLibrary(db, index, 'onboarding', '');
    assert.equal(semantic.some(row => row.id === relevant && row.semantic && row.folder === 'SDM'), true);
    assert.deepEqual(await searchLibrary(db, index, 'onboarding', 'none'), []);
    assert.equal((await searchLibrary(db, index, 'onboarding', String(db.folders()[0].id))).at(-1).id, relevant);
    assert.equal((await searchLibrary(db, index, '', '')).length, 3);
    assert.doesNotMatch(observed.join('\n'), /RAHASIA/);
    available = false;
    assert.deepEqual(await ask(), { sources: [], answer: '' });
    available = true;
    db.save(relevant, 'Sesi lain, dibatalkan.', '');
    assert.deepEqual(await ask(), { sources: [], answer: '' });
    await index.start();
    assert.equal(index.status().indexed, 2);
    index.configure(null);
    assert.equal(index.status().indexed, 0);
  } finally { index.close(); db.close(); }
});

test('remote endpoints and cloud model names cannot be used for the local index', () => {
  for (const endpoint of ['https://ollama.example/api/embed', 'http://127.0.0.1:11434/api/embed?x=1',
    'http://127.0.0.1:11434/api/generate', 'http://user@127.0.0.1:11434']) {
    assert.throws(() => embeddingConfig({ ...config, endpoint }), /alamat Ollama lokal/);
  }
  assert.throws(() => embeddingConfig({ ...config, model: 'gemma:cloud' }), /model embedding lokal/);
});
