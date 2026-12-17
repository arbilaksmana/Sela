import { cloudResponse } from './cloud.mjs';

export const defaultSearchEndpoint = 'https://www.bing.com/search';
const duckDuckGoEndpoint = 'https://html.duckduckgo.com/html/';
const newsEndpoint = 'https://news.google.com/rss/search';
const wikipediaEndpoints = [
  'https://id.wikipedia.org/w/rest.php/v1/search/page',
  'https://en.wikipedia.org/w/rest.php/v1/search/page',
];
const searchStopWords = new Set(('apa apakah ada dari dan dengan di itu ini kapan ke pada pernah saja saya siapa ' +
  'yang untuk atau bagaimana berapa mana sudah belum tadi tersebut tentang the a an did do what which who when ' +
  'where how was were is are with from about in of to our we i it and or').split(' '));

function blockedHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') return true;
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  const octets = host.split('.').map(Number);
  if (octets.length === 4 && octets.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return false;
}

async function readLimitedText(response, limit) {
  if (!response.body) return (await response.text()).slice(0, limit);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length >= limit) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    text += decoder.decode();
  } catch { return ''; }
  return text.slice(0, limit);
}

export async function readablePage(url, { request = fetch, signal, limit = 1_200 } = {}) {
  const target = publicHttpUrl(url);
  if (!target || blockedHostname(target.hostname)) throw new Error('Alamat halaman tidak dapat dibaca.');
  const timeout = AbortSignal.timeout(4_000);
  const response = await request(target.href, {
    method: 'GET',
    redirect: 'error',
    headers: {
      Accept: 'text/html,text/plain;q=0.9',
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sela/0.1',
    },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error('Halaman tidak dapat dibaca.');
  const type = response.headers.get('content-type') ?? '';
  if (type && !/text\/html|text\/plain/i.test(type)) throw new Error('Format halaman tidak didukung.');
  const html = await readLimitedText(response, 160_000);
  return pageTextContent(html).slice(0, Math.max(100, Math.min(4_000, limit)));
}

export async function enrichResults(results, { request = fetch, signal, maxPages = 2, maxChars = 1_200 } = {}) {
  if (!Array.isArray(results) || !results.length) return results;
  const enriched = await Promise.all(results.map(async (result, index) => {
    if (index >= maxPages || !result?.url) return result;
    try {
      const pageText = await readablePage(result.url, { request, signal, limit: maxChars });
      return pageText ? { ...result, pageText } : result;
    } catch { return result; }
  }));
  return enriched;
}

function relevantResults(results, query) {
  const terms = new Set((query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(term => !searchStopWords.has(term)));
  if (!terms.size) return results;
  return results.filter(result => {
    const text = `${result.title} ${result.snippet}`.toLowerCase();
    for (const term of terms) if (text.includes(term)) return true;
    return false;
  });
}

export function safeSearchEndpoint(raw) {
  if (raw === undefined || raw === null || raw === '') return defaultSearchEndpoint;
  let url;
  try { url = new URL(raw); } catch { throw new Error('URL pencarian web tidak valid.'); }
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  if (url.username || url.password || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Gunakan endpoint pencarian HTTPS, atau HTTP loopback untuk pengujian.');
  }
  return url.href;
}

function decodeHtml(text) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function pageTextContent(html) {
  const main = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1] ??
    /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? html;
  const cleaned = main.replace(/<(script|style|nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const paragraphs = [...cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(match => plainText(match[1])).filter(text => text.length >= 25);
  const joined = paragraphs.join(' ');
  return joined.length >= 60 ? joined : plainText(cleaned);
}

function plainText(html) {
  const stripped = decodeHtml(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '));
  return decodeHtml(stripped.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function publicHttpUrl(raw) {
  let value = decodeHtml(raw).trim();
  if (!value) return null;
  if (value.startsWith('//')) value = `https:${value}`;
  let url;
  try { url = new URL(value, 'https://www.bing.com/'); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  return url;
}

function duckDuckGoUrl(raw) {
  const url = publicHttpUrl(raw);
  if (!url) return null;
  if (url.hostname.endsWith('duckduckgo.com') && url.pathname.startsWith('/l/')) {
    const target = url.searchParams.get('uddg');
    if (!target) return null;
    const resolved = publicHttpUrl(target);
    return resolved && resolved.hostname !== 'duckduckgo.com' && !resolved.hostname.endsWith('.duckduckgo.com')
      ? resolved.href : null;
  }
  if (url.hostname === 'duckduckgo.com' || url.hostname.endsWith('.duckduckgo.com')) return null;
  return url.href;
}

function bingUrl(raw) {
  const url = publicHttpUrl(raw);
  if (!url) return null;
  const bing = url.hostname === 'bing.com' || url.hostname.endsWith('.bing.com');
  if (bing && url.pathname.startsWith('/ck/')) {
    const value = url.searchParams.get('u');
    if (!value?.startsWith('a1')) return null;
    try {
      const target = new URL(Buffer.from(value.slice(2), 'base64url').toString('utf8'));
      if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) return null;
      if (target.hostname === 'bing.com' || target.hostname.endsWith('.bing.com')) return null;
      return target.href;
    } catch { return null; }
  }
  return bing ? null : url.href;
}

function parseDuckDuckGo(html, limit) {
  const anchors = [...html.matchAll(/<a\b[^>]*\bclass="[^"]*\bresult__a\b[^"]*"[^>]*>[\s\S]*?<\/a>/gi)];
  const results = [];
  const seen = new Set();
  for (let index = 0; index < anchors.length && results.length < limit; index++) {
    const anchor = anchors[index];
    const tag = anchor[0].slice(0, anchor[0].indexOf('>') + 1);
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const url = duckDuckGoUrl(href?.[1] ?? href?.[2] ?? '');
    if (!url || seen.has(url)) continue;
    const title = plainText(anchor[0].slice(tag.length)).slice(0, 200);
    if (!title) continue;
    const next = anchors[index + 1]?.index ?? html.length;
    const nearby = html.slice(anchor.index + anchor[0].length, Math.min(next, anchor.index + anchor[0].length + 6_000));
    const snippetMatch = /<(?:a|div)\b[^>]*\bclass="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/i.exec(nearby);
    const snippet = plainText(snippetMatch?.[1] ?? '').slice(0, 500);
    seen.add(url);
    results.push({ title, url, snippet });
  }
  return results;
}

function parseBing(html, limit) {
  const blocks = html.split(/<li\b[^>]*\bclass="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1);
  const results = [];
  const seen = new Set();
  for (const block of blocks) {
    if (results.length >= limit) break;
    const heading = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(block);
    if (!heading) continue;
    const anchor = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/i.exec(heading[1]);
    if (!anchor) continue;
    const url = bingUrl(anchor[1] ?? anchor[2] ?? '');
    const title = plainText(anchor[3]).slice(0, 200);
    if (!url || !title || seen.has(url)) continue;
    const after = block.slice(block.indexOf(heading[0]) + heading[0].length);
    const snippetMatch = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after) ||
      /<div\b[^>]*\bclass="[^"]*\bb_caption\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(after) ||
      /<div\b[^>]*\bclass="[^"]*\bb_lineclamp\w*\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(after);
    const snippet = plainText(snippetMatch?.[1] ?? '').slice(0, 500);
    seen.add(url);
    results.push({ title, url, snippet });
  }
  return results;
}

export function parseNewsResults(xml, limit = 5) {
  if (typeof xml !== 'string' || !xml) return [];
  const safeLimit = Math.max(1, Math.min(10, limit));
  const results = [];
  const seen = new Set();
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    if (results.length >= safeLimit) break;
    const item = match[1];
    const title = plainText(/<title>([\s\S]*?)<\/title>/i.exec(item)?.[1] ?? '').slice(0, 200);
    const url = publicHttpUrl(/<link>([\s\S]*?)<\/link>/i.exec(item)?.[1] ?? '')?.href;
    if (!title || !url || seen.has(url)) continue;
    const description = plainText(/<description>([\s\S]*?)<\/description>/i.exec(item)?.[1] ?? '');
    const published = /<pubDate>([\s\S]*?)<\/pubDate>/i.exec(item)?.[1]?.trim() ?? '';
    seen.add(url);
    results.push({ title, url, snippet: (description || published).slice(0, 300) });
  }
  return results;
}

export function parseWikiResults(payload, limit = 5, base = 'https://id.wikipedia.org') {
  let pages;
  try { pages = typeof payload === 'string' ? JSON.parse(payload)?.pages : payload?.pages; }
  catch { pages = undefined; }
  if (!Array.isArray(pages)) return [];
  const safeLimit = Math.max(1, Math.min(10, limit));
  const results = [];
  const seen = new Set();
  for (const page of pages.slice(0, safeLimit * 2)) {
    if (results.length >= safeLimit) break;
    const title = typeof page?.title === 'string' ? page.title.trim().slice(0, 200) : '';
    if (!title) continue;
    const url = `${base}/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`;
    if (seen.has(url)) continue;
    const excerpt = plainText(typeof page?.excerpt === 'string' ? page.excerpt : '');
    const description = typeof page?.description === 'string' ? page.description.trim() : '';
    seen.add(url);
    results.push({ title, url, snippet: (excerpt || description).slice(0, 300) });
  }
  return results;
}

export function parseSearchResults(html, limit = 5) {
  if (typeof html !== 'string' || !html) return [];
  const safeLimit = Math.max(1, Math.min(10, limit));
  if (/\bresult__a\b/.test(html)) {
    const results = parseDuckDuckGo(html, safeLimit);
    if (results.length) return results;
  }
  return parseBing(html, safeLimit);
}

async function fetchText(endpoint, params, { signal, request, accept = 'text/html,application/xhtml+xml' }) {
  const target = new URL(endpoint);
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  const timeout = AbortSignal.timeout(6_000);
  const response = await cloudResponse(target.href, {
    method: 'GET',
    headers: {
      Accept: accept,
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sela/0.1',
    },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }, 'Pencarian web', request);
  try { return (await response.text()).slice(0, 400_000); }
  catch { throw new Error('Pencarian web mengirim respons yang tidak valid.'); }
}

async function runSearch(endpoint, query, { limit, signal, request }) {
  return parseSearchResults(await fetchText(endpoint, { q: query }, { signal, request }), limit);
}

async function newsSearch(query, { limit, signal, request }) {
  return parseNewsResults(await fetchText(newsEndpoint, {
    q: query, hl: 'id', gl: 'ID', ceid: 'ID:id',
  }, { signal, request, accept: 'application/rss+xml, application/xml, text/xml' }), limit);
}

async function wikiSearch(query, { limit, signal, request }) {
  for (const endpoint of wikipediaEndpoints) {
    const base = new URL(endpoint).origin;
    const payload = await fetchText(endpoint, { q: query, limit: 10 }, {
      signal, request, accept: 'application/json',
    });
    const results = parseWikiResults(payload, limit, base);
    if (results.length) return results;
  }
  return [];
}

export async function webSearch(query, { endpoint, limit = 5, signal, request = fetch } = {}) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('Pertanyaan pencarian web kosong.');
  const safeLimit = Math.max(1, Math.min(10, limit));
  const normalized = query.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (endpoint) return runSearch(safeSearchEndpoint(endpoint), normalized, { limit: safeLimit, signal, request });
  const attempts = [
    async () => relevantResults(await runSearch(defaultSearchEndpoint, normalized, { limit: safeLimit, signal, request }), normalized),
    async () => relevantResults(await runSearch(duckDuckGoEndpoint, normalized, { limit: safeLimit, signal, request }), normalized),
    async () => relevantResults(await newsSearch(normalized, { limit: safeLimit, signal, request }), normalized),
    async () => relevantResults(await wikiSearch(normalized, { limit: safeLimit, signal, request }), normalized),
  ];
  let lastError;
  for (const attempt of attempts) {
    try {
      const results = await attempt();
      if (results.length) return enrichResults(results, { request, signal });
    } catch (error) {
      lastError = error;
      if (signal?.aborted) throw error;
    }
  }
  if (lastError) throw lastError;
  return [];
}
