import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSearchEndpoint, parseSearchResults, safeSearchEndpoint, webSearch } from '../src/web-search.mjs';

const fixture = `
<html><body>
<div class="result results_links web-result">
  <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.test%2Frilis&amp;rut=abc">Rilis <b>terbaru</b></a>
  <a class="result__snippet" href="https://example.test/rilis">Catatan rilis <b>2026</b> &amp; perubahan.</a>
</div>
<div class="result results_links web-result">
  <a rel="nofollow" class="result__a" href="https://news.example.test/item?q=1">Berita kedua</a>
  <div class="result__snippet">Ringkasan berita kedua.</div>
</div>
<div class="result results_links web-result">
  <a rel="nofollow" class="result__a" href="https://example.test/rilis">Duplikat</a>
</div>
<div class="result results_links web-result">
  <a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=example.test">Iklan</a>
</div>
<a class="result__a" href="javascript:alert(1)">Tidak aman</a>
</body></html>`;

test('search result parser reads titles, snippets, decoded links, and skips duplicates and ads', () => {
  const results = parseSearchResults(fixture);
  assert.deepEqual(results, [
    { title: 'Rilis terbaru', url: 'https://example.test/rilis', snippet: 'Catatan rilis 2026 & perubahan.' },
    { title: 'Berita kedua', url: 'https://news.example.test/item?q=1', snippet: 'Ringkasan berita kedua.' },
  ]);
  assert.equal(parseSearchResults('<html>empty</html>').length, 0);
});

test('Bing HTML results decode redirect links and snippets, with DuckDuckGo fallback when Bing fails', async () => {
  const target = 'https://example.test/berita';
  const encoded = Buffer.from(target).toString('base64url');
  const bingHtml = `<ol id="b_results">
    <li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${encoded}&amp;ntb=1">Berita <strong>utama</strong></a></h2>
      <p>Cuplikan berita &amp; detail.</p></li>
    <li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${encoded}">Duplikat</a></h2></li>
    <li class="b_algo"><h2><a href="https://www.bing.com/maps?q=x">Internal</a></h2></li>
  </ol>`;
  const results = parseSearchResults(bingHtml);
  assert.deepEqual(results, [{ title: 'Berita utama', url: target, snippet: 'Cuplikan berita & detail.' }]);
  const calls = [];
  const fallback = await webSearch('berita terbaru', {
    request: async url => {
      calls.push(url);
      if (calls.length === 1) return new Response('down', { status: 500 });
      return new Response(bingHtml, { headers: { 'content-type': 'text/html' } });
    },
  });
  assert.equal(calls.length, 2);
  assert.match(calls[0], /^https:\/\/www\.bing\.com\/search\?q=berita\+terbaru$/);
  assert.match(calls[1], /^https:\/\/html\.duckduckgo\.com\/html\/\?q=berita\+terbaru$/);
  assert.equal(fallback[0].url, target);
});

test('web search requests the configured endpoint with a bounded query and returns parsed results', async () => {
  const calls = [];
  const results = await webSearch('  rilis   terbaru\napa?  ', {
    endpoint: 'https://search.example/html/',
    limit: 3,
    request: async (url, options) => {
      calls.push([url, options]);
      const parsed = new URL(url);
      assert.equal(parsed.origin + parsed.pathname, 'https://search.example/html/');
      assert.equal(parsed.searchParams.get('q'), 'rilis terbaru apa?');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.match(options.headers['User-Agent'], /Sela/);
      return new Response(fixture, { headers: { 'content-type': 'text/html' } });
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(results.length, 2);
  assert.equal(await webSearch('x'.repeat(600), { request: async url => {
    assert.equal(new URL(url).searchParams.get('q').length, 400);
    return new Response('', { headers: { 'content-type': 'text/html' } });
  } }).then(rows => rows.length), 0);
  await assert.rejects(webSearch('   '), /kosong/);
  await assert.rejects(webSearch('tes', { endpoint: 'http://example.test/search' }), /HTTPS, atau HTTP loopback/);
  await assert.rejects(webSearch('tes', { endpoint: 'https://user:pass@example.test/search' }), /HTTPS, atau HTTP loopback/);
  await assert.rejects(webSearch('tes', { endpoint: defaultSearchEndpoint, request: async () => new Response('no', { status: 500 }) }), /Pencarian web gagal/);
});

test('search endpoint validation allows HTTPS and loopback HTTP only', () => {
  assert.equal(safeSearchEndpoint(undefined), defaultSearchEndpoint);
  assert.equal(safeSearchEndpoint(''), defaultSearchEndpoint);
  assert.equal(safeSearchEndpoint('https://search.example/html/'), 'https://search.example/html/');
  assert.equal(safeSearchEndpoint('http://127.0.0.1:8080/search'), 'http://127.0.0.1:8080/search');
  assert.equal(safeSearchEndpoint('http://[::1]:8080/search'), 'http://[::1]:8080/search');
  assert.throws(() => safeSearchEndpoint('not a url'), /tidak valid/);
  assert.throws(() => safeSearchEndpoint('http://example.test/search'), /HTTPS/);
});
