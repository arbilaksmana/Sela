import assert from 'node:assert/strict';
import test from 'node:test';
import { answerHistory } from '../src/history-answer.mjs';
import { embeddingConfig, historyEmbeddings, searchLibrary } from '../src/history-embeddings.mjs';
import { openMeetings } from '../src/meetings.mjs';

const config = { endpoint: 'https://embed.example/v1', model: 'fixture-embed' };
const chat = async () => ({ endpoint: 'http://127.0.0.1:11434/v1/chat/completions', model: 'fixture-chat', local: true });

test('cloud semantic recall adds a source with no shared keywords, invalidates edits and excludes active meetings', async () => {
  const db = openMeetings(':memory:');
  let available = true;
  let key = 'embed-key';
  const observed = [];
  const index = historyEmbeddings(db, () => {}, async (url, options) => {
    assert.equal(url, 'https://embed.example/v1/embeddings');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer embed-key');
    const { input, model } = JSON.parse(options.body);
    assert.equal(model, 'fixture-embed');
    observed.push(...input);
    return available ? Response.json({ data: input.map((item, index) => ({
      index, embedding: /onboarding|orientasi/.test(item) ? [1, 0, 0] : [0, 1, 0],
    })) })
      : new Response(null, { status: 503 });
  }, async () => key);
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
    key = 'rotated-key';
    await index.start();
    assert.equal(index.status().indexed, 2);
    key = 'embed-key';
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

test('embedding config accepts HTTPS OpenAI-compatible endpoints and loopback test endpoints only', () => {
  assert.deepEqual(embeddingConfig({ endpoint: 'https://embed.example/v1/', model: 'text-embedding-3-small' }), {
    endpoint: 'https://embed.example/v1/embeddings', model: 'text-embedding-3-small',
  });
  assert.equal(embeddingConfig({ endpoint: 'http://127.0.0.1:11434/v1', model: 'fixture-embed' }).endpoint,
    'http://127.0.0.1:11434/v1/embeddings');
  for (const endpoint of ['http://embed.example/v1', 'https://user@embed.example/v1',
    'https://embed.example/v1?x=1', 'not a url', 'https://embed.example/v1#hash']) {
    assert.throws(() => embeddingConfig({ ...config, endpoint }), /URL HTTPS/);
  }
  assert.throws(() => embeddingConfig({ ...config, model: 'bad model' }), /model embedding/);
});
