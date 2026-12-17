import { cloudResponse } from './cloud.mjs';

export const defaultSearchEndpoint = 'https://www.bing.com/search';
const duckDuckGoEndpoint = 'https://html.duckduckgo.com/html/';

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

function plainText(html) {
  return decodeHtml(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ').trim();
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

export function parseSearchResults(html, limit = 5) {
  if (typeof html !== 'string' || !html) return [];
  const safeLimit = Math.max(1, Math.min(10, limit));
  if (/\bresult__a\b/.test(html)) {
    const results = parseDuckDuckGo(html, safeLimit);
    if (results.length) return results;
  }
  return parseBing(html, safeLimit);
}

async function runSearch(endpoint, query, { limit, signal, request }) {
  const target = new URL(endpoint);
  target.searchParams.set('q', query.replace(/\s+/g, ' ').trim().slice(0, 400));
  const timeout = AbortSignal.timeout(6_000);
  const response = await cloudResponse(target.href, {
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sela/0.1',
    },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }, 'Pencarian web', request);
  let html;
  try { html = (await response.text()).slice(0, 400_000); }
  catch { throw new Error('Pencarian web mengirim respons yang tidak valid.'); }
  return parseSearchResults(html, limit);
}

export async function webSearch(query, { endpoint, limit = 5, signal, request = fetch } = {}) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('Pertanyaan pencarian web kosong.');
  const safeLimit = Math.max(1, Math.min(10, limit));
  if (endpoint) return runSearch(safeSearchEndpoint(endpoint), query, { limit: safeLimit, signal, request });
  const attempts = [defaultSearchEndpoint, duckDuckGoEndpoint];
  let lastError;
  for (const candidate of attempts) {
    try {
      const results = await runSearch(candidate, query, { limit: safeLimit, signal, request });
      if (results.length) return results;
    } catch (error) {
      lastError = error;
      if (signal?.aborted) throw error;
    }
  }
  if (lastError) throw lastError;
  return [];
}
