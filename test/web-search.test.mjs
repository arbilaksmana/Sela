import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSearchEndpoint, enrichResults, parseSearchResults, readablePage, safeSearchEndpoint, webSearch } from '../src/web-search.mjs';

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

test('enrichResults enriches up to three top results and skips the rest', async () => {
  const calls = [];
  const results = [
    { title: 'Satu', url: 'https://one.test/a', snippet: 'a' },
    { title: 'Dua', url: 'https://two.test/b', snippet: 'b' },
    { title: 'Tiga', url: 'https://three.test/c', snippet: 'c' },
    { title: 'Empat', url: 'https://four.test/d', snippet: 'd' },
  ];
  const enriched = await enrichResults(results, {
    request: async url => {
      calls.push(url);
      return new Response(`<html><body><p>Isi halaman ${url} yang cukup panjang untuk diambil.</p></body></html>`,
        { headers: { 'content-type': 'text/html' } });
    },
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls, ['https://one.test/a', 'https://two.test/b', 'https://three.test/c']);
  assert.match(enriched[0].pageText, /Isi halaman https:\/\/one\.test\/a/);
  assert.match(enriched[2].pageText, /three\.test\/c/);
  assert.equal(enriched[3].pageText, undefined);
});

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
      if (calls.length === 2) return new Response(bingHtml, { headers: { 'content-type': 'text/html' } });
      return new Response('<html><body><p>Isi halaman berita utama.</p></body></html>', { headers: { 'content-type': 'text/html' } });
    },
  });
  assert.equal(calls.length, 3);
  assert.match(calls[0], /^https:\/\/www\.bing\.com\/search\?q=berita\+terbaru$/);
  assert.match(calls[1], /^https:\/\/html\.duckduckgo\.com\/html\/\?q=berita\+terbaru$/);
  assert.equal(calls[2], target);
  assert.equal(fallback[0].url, target);
  assert.equal(fallback[0].pageText, 'Isi halaman berita utama.');
});

test('irrelevant search engine results fall back to news and wiki sources', async () => {
  const bingHtml = '<li class="b_algo"><h2><a href="https://unrelated.test/page">Hasil tak relevan</a></h2><p>Isi lain.</p></li>';
  const newsXml = `<rss><channel><item>
    <title>Libur nasional &amp; cuti bersama 2026</title>
    <link>https://news.example.test/libur-2026</link>
    <description>&lt;p&gt;Jadwal &lt;b&gt;libur&lt;/b&gt; nasional.&lt;/p&gt;</description>
    <pubDate>Wed, 16 Dec 2026 10:00:00 GMT</pubDate>
  </item></channel></rss>`;
  const wikiPayload = JSON.stringify({ pages: [
    { title: 'Libur nasional di Indonesia', excerpt: '<span>Jadwal libur <b>2026</b>.</span>', description: 'Daftar hari libur.' },
  ] });
  const calls = [];
  const results = await webSearch('libur nasional Indonesia 2026', {
    request: async url => {
      calls.push(url);
      if (calls.length === 1) return new Response(bingHtml, { headers: { 'content-type': 'text/html' } });
      if (calls.length === 2) return new Response('', { headers: { 'content-type': 'text/html' } });
      if (calls.length === 3) return new Response(newsXml, { headers: { 'content-type': 'application/rss+xml' } });
      if (calls.length === 4) {
        assert.equal(url, 'https://news.example.test/libur-2026');
        return new Response('<html><body><script>rahasia()</script><p>Tanggal merah dan cuti bersama 2026.</p></body></html>',
          { headers: { 'content-type': 'text/html' } });
      }
      throw new Error(`unexpected fallback ${url}`);
    },
  });
  assert.equal(calls.length, 4);
  assert.deepEqual(results, [{
    title: 'Libur nasional & cuti bersama 2026',
    url: 'https://news.example.test/libur-2026',
    snippet: 'Jadwal libur nasional.',
    pageText: 'Tanggal merah dan cuti bersama 2026.',
  }]);
});

test('wiki fallback parses excerpts, descriptions, and tries English after Indonesian', async () => {
  const payload = JSON.stringify({ pages: [
    { title: 'Public holiday', excerpt: '<b>Holiday</b> list.', description: 'desc' },
    { title: '' },
  ] });
  const calls = [];
  const results = await webSearch('public holiday', {
    request: async url => {
      calls.push(url);
      if (calls.length === 1) return new Response('<html>no results</html>', { headers: { 'content-type': 'text/html' } });
      if (calls.length === 2) return new Response('<html>no results</html>', { headers: { 'content-type': 'text/html' } });
      if (calls.length === 3) return new Response('<rss></rss>', { headers: { 'content-type': 'application/rss+xml' } });
      if (calls.length === 4) return new Response('{"pages":[]}', { headers: { 'content-type': 'application/json' } });
      if (calls.length === 5) {
        assert.match(url, /^https:\/\/en\.wikipedia\.org\//);
        return new Response(payload, { headers: { 'content-type': 'application/json' } });
      }
      if (calls.length === 6) {
        assert.equal(url, 'https://en.wikipedia.org/wiki/Public_holiday');
        return new Response('blocked', { status: 403 });
      }
      throw new Error(`unexpected ${url}`);
    },
  });
  assert.equal(calls.length, 6);
  assert.deepEqual(results, [{ title: 'Public holiday', url: 'https://en.wikipedia.org/wiki/Public_holiday', snippet: 'Holiday list.' }]);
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

test('page enrichment reads text from top results, strips scripts, and ignores failed pages', async () => {
  const results = await enrichResults([
    { title: 'A', url: 'https://example.test/a', snippet: 'a' },
    { title: 'B', url: 'https://example.test/b', snippet: 'b' },
    { title: 'C', url: 'https://example.test/c', snippet: 'c' },
  ], {
    maxPages: 2,
    maxChars: 80,
    request: async url => {
      if (url.endsWith('/a')) return new Response('<html><head><style>x{}</style></head><body><script>bad()</script><p>Isi halaman A yang panjang sekali.</p></body></html>',
        { headers: { 'content-type': 'text/html' } });
      return new Response('denied', { status: 403 });
    },
  });
  assert.equal(results[0].pageText, 'Isi halaman A yang panjang sekali.');
  assert.equal(results[1].pageText, undefined);
  assert.equal(results[2].pageText, undefined);
  await assert.rejects(readablePage('http://127.0.0.1/lokal', { request: async () => new Response('') }), /tidak dapat dibaca/);
  await assert.rejects(readablePage('http://192.168.1.5/lokal', { request: async () => new Response('') }), /tidak dapat dibaca/);
  await assert.rejects(readablePage('https://example.test/file.pdf', {
    request: async () => new Response('pdf', { headers: { 'content-type': 'application/pdf' } }),
  }), /tidak didukung/);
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
