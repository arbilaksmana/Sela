import { cloudJson } from './cloud.mjs';

const origin = 'https://en.wikipedia.org';

function wikiJson(url, request) {
  return cloudJson(url, {
    headers: { 'User-Agent': 'SelaMeetings/0.1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  }, 'Wikipedia', request);
}

function validKey(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 255 &&
    !/[\x00-\x1f\x7f]/.test(value) && !['.', '..'].includes(value);
}

export async function companySearch(query, request = fetch) {
  if (typeof query !== 'string' || !query.trim() || query.length > 120) {
    throw new Error('Isi nama perusahaan, maksimum 120 karakter.');
  }
  const url = new URL('/w/rest.php/v1/search/page', origin);
  url.search = new URLSearchParams({ q: query.trim(), limit: '5' });
  const result = await wikiJson(url.href, request);
  if (!Array.isArray(result.pages)) throw new Error('Daftar hasil Wikipedia tidak valid.');
  return result.pages.filter(page => validKey(page?.key) && typeof page.title === 'string').slice(0, 5)
    .map(({ key, title, description }) => ({
      key, title: title.slice(0, 255), description: typeof description === 'string' ? description.slice(0, 250) : '',
    }));
}

const wikidataOrigin = 'https://www.wikidata.org';
const wikidataUserAgent = 'SelaMeetings/0.1.0';

function wikidataJson(url, request) {
  return cloudJson(url, {
    headers: { 'User-Agent': wikidataUserAgent, Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  }, 'Wikidata', request);
}

function claimValues(entity, property) {
  const claims = entity?.claims?.[property];
  return Array.isArray(claims) ? claims.map(claim => claim?.mainsnak?.datavalue?.value).filter(value => value !== undefined && value !== null) : [];
}

function claimEntity(value) {
  return typeof value === 'object' && typeof value?.id === 'string' && /^Q\d{1,12}$/.test(value.id) ? value.id : null;
}

function cleanFact(value) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200) : '';
}

function claimYear(value) {
  const match = typeof value === 'object' && typeof value?.time === 'string' ? /^[+-](\d{4})-/.exec(value.time) : null;
  return match ? match[1] : null;
}

function claimQuantity(value) {
  if (typeof value !== 'object' || typeof value?.amount !== 'string' || !/^[+-]?\d+(?:\.\d+)?$/.test(value.amount)) return null;
  const number = Number(value.amount);
  return Number.isFinite(number) ? new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(number) : null;
}

async function wikidataFacts(qid, request) {
  let data;
  try { data = await wikidataJson(`${wikidataOrigin}/wiki/Special:EntityData/${qid}.json`, request); }
  catch { return ''; }
  const entity = data?.entities?.[qid];
  if (!entity || typeof entity !== 'object') return '';
  const claims = property => claimValues(entity, property);
  const linked = [...new Set(['P452', 'P159', 'P17'].flatMap(property => claims(property).map(claimEntity).filter(Boolean)))].slice(0, 10);
  let labels = new Map();
  if (linked.length) {
    try {
      const url = new URL('/w/api.php', wikidataOrigin);
      url.search = new URLSearchParams({ action: 'wbgetentities', ids: linked.join('|'), props: 'labels', languages: 'en', format: 'json' }).toString();
      const result = await wikidataJson(url.href, request);
      for (const [id, item] of Object.entries(result?.entities ?? {})) {
        const label = cleanFact(item?.labels?.en?.value);
        if (label) labels.set(id, label);
      }
    } catch { labels = new Map(); }
  }
  const facts = [];
  for (const value of claims('P856')) {
    if (typeof value !== 'string') continue;
    const website = cleanFact(value);
    if (/^https?:\/\//i.test(website) && website.length <= 500) {
      facts.push(`Situs resmi: ${website}`);
      break;
    }
  }
  for (const [property, label] of [['P452', 'Industri'], ['P159', 'Kantor pusat'], ['P17', 'Negara']]) {
    const names = [...new Set(claims(property).map(claimEntity).filter(id => labels.has(id)).map(id => labels.get(id)))].slice(0, 5);
    if (names.length) facts.push(`${label}: ${names.join(', ')}`);
  }
  const founded = claims('P571').map(claimYear).find(Boolean);
  if (founded) facts.push(`Didirikan: ${founded}`);
  const employees = claims('P1128').map(claimQuantity).find(Boolean);
  if (employees) facts.push(`Karyawan: ${employees}`);
  return facts.length ? `Sumber: Wikidata (${wikidataOrigin}/wiki/${qid})\n${facts.join('\n')}` : '';
}

export async function companySource(key, request = fetch) {
  if (!validKey(key)) throw new Error('Pilih sumber Wikipedia yang valid.');
  const safe = encodeURIComponent(key);
  const result = await wikiJson(`${origin}/api/rest_v1/page/summary/${safe}`, request);
  if (result.type !== 'standard' || typeof result.title !== 'string' ||
      typeof result.extract !== 'string' || !result.extract.trim()) {
    throw new Error('Halaman itu bukan ringkasan artikel. Pilih hasil lain yang lebih spesifik.');
  }
  const revision = String(result.revision ?? '');
  const url = /^\d{1,20}$/.test(revision) ? `${origin}/w/index.php?oldid=${revision}` : `${origin}/wiki/${safe}`;
  const qid = typeof result.wikibase_item === 'string' && /^Q\d{1,12}$/.test(result.wikibase_item) ? result.wikibase_item : '';
  const facts = qid ? await wikidataFacts(qid, request) : '';
  const wikipedia = `Sumber: Wikipedia (${url})\nRingkasan berlisensi CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/\n\n${result.extract.trim().slice(0, 5_200)}`;
  return {
    name: `Perusahaan: ${result.title.trim().slice(0, 240)}`,
    content: facts ? `${wikipedia}\n\n${facts}` : wikipedia,
  };
}
