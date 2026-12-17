import assert from 'node:assert/strict';
import test from 'node:test';
import { projectBrief } from '../src/projects.mjs';

const tree = 'a'.repeat(40);
const source = 'b'.repeat(40);
const secret = 'c'.repeat(40);
const root = 'https://api.github.com/repos/example/sela';

test('Project Intel records revision and actual paths while skipping secret-like entries', async () => {
  const paths = [];
  const brief = await projectBrief('https://github.com/Example/Sela', async (url, options) => {
    paths.push(url);
    assert.equal(options.redirect, 'error');
    if (url === root) return Response.json({ private: false, default_branch: 'main' });
    if (url === root + '/git/trees/main?recursive=1') return Response.json({ sha: tree, tree: [
      { path: '.env', type: 'blob', size: 10, sha: secret },
      { path: 'src/start.ts', type: 'blob', size: 25, sha: source },
    ] });
    if (url === root + '/git/blobs/' + source) return Response.json({ encoding: 'base64', content: Buffer.from('function startSession() {}').toString('base64') });
    throw new Error('Permintaan GitHub tak terduga');
  });
  assert.equal(brief.name, 'GitHub example/sela');
  assert.match(brief.content, new RegExp(tree));
  assert.match(brief.content, /File: src\/start\.ts\nfunction startSession/);
  assert.doesNotMatch(brief.content, /\.env/);
  assert.equal(paths.length, 3);
});

test('URL lain, userinfo, dan repositori privat tidak diambil sebagai sumber proyek', async () => {
  for (const url of ['https://github.com.evil.example/owner/repo', 'https://github.com@evil.example/owner/repo', 'https://github.com/owner/.git']) {
    await assert.rejects(projectBrief(url, () => assert.fail('Tidak boleh menghubungi jaringan')), /URL repositori GitHub publik/);
  }
  await assert.rejects(projectBrief('https://github.com/example/sela', async url => {
    assert.equal(url, root);
    return Response.json({ private: true, default_branch: 'main' });
  }), /hanya menerima repositori GitHub publik/);
});
