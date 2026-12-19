const stopWords = new Set((
  'yang dan di itu ini dengan untuk dari pada atau juga akan sudah belum bisa dapat tidak bukan ' +
  'dalam oleh sebagai karena agar jika maka saat para kami kita saya anda mereka dia nya pun ' +
  'the and for with from that this are was were has have had not but our you your they their ' +
  'will can into about over after before between during under again more most some such only own ' +
  'same than too very just should now then also there here when where why how all any both each ' +
  'few other into out up down off on off is are be been being been'
).split(/\s+/).filter(Boolean));

const sourceLabels = new Set(['mikrofon', 'sistem', 'speaker', 'me', 'saya', 'interviewer', 'user']);

function cleanText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[*_`>#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(text) {
  return (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
    .filter(word => !stopWords.has(word));
}

function termSet(text) {
  return new Set(tokens(text));
}

function overlap(lineTerms, sectionTerms) {
  let score = 0;
  for (const word of lineTerms) if (sectionTerms.has(word)) score++;
  return score;
}

export function splitSections(body) {
  const lines = String(body ?? '').split(/\r?\n/);
  const sections = [];
  let current = { heading: '', text: [] };
  for (const line of lines) {
    const match = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    const bold = !match && /^\s*\*\*([^*]{2,80})\*\*:?\s*$/.exec(line);
    if (match || bold) {
      if (current.heading || current.text.some(row => row.trim())) {
        sections.push({ heading: current.heading, text: current.text.join('\n').trim() });
      }
      current = { heading: cleanText(match ? match[2] : bold[1]), text: [] };
    } else {
      current.text.push(line);
    }
  }
  if (current.heading || current.text.some(row => row.trim())) {
    sections.push({ heading: current.heading, text: current.text.join('\n').trim() });
  }
  return sections.filter(section => section.heading || section.text);
}

function sourceLines(meeting) {
  const rows = [];
  for (const raw of String(meeting.transcript ?? '').split(/\r?\n/)) {
    const line = cleanText(raw);
    if (line.length < 12) continue;
    rows.push({ source: 'Transkrip', text: line });
  }
  for (const raw of String(meeting.notes ?? '').split(/\r?\n|(?<=[.!?])\s+/)) {
    const line = cleanText(raw.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, ''));
    if (line.length < 12) continue;
    if (/^(?:catatan|ringkasan|keputusan|tindak lanjut|pertanyaan terbuka)\s*:?$/i.test(line)) continue;
    rows.push({ source: 'Catatan', text: line });
  }
  return rows;
}

function truncate(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trim()}...`;
}

export function recapEvidence({ recap, transcript = '', notes = '' }) {
  const body = typeof recap === 'string' ? recap : recap?.body ?? '';
  if (!body.trim()) return [];
  const lines = sourceLines({ transcript, notes });
  if (!lines.length) return [];
  const sections = splitSections(body);
  const results = [];
  const seen = new Set();
  const candidates = sections.length ? sections : [{ heading: '', text: body }];
  for (const section of candidates) {
    if (results.length >= 6) break;
    const sectionTerms = termSet(`${section.heading} ${section.text}`);
    if (!sectionTerms.size) continue;
    let best;
    for (const line of lines) {
      if (seen.has(line.text)) continue;
      const lineTerms = new Set(tokens(line.text));
      const score = overlap(lineTerms, sectionTerms);
      if (!score) continue;
      const rank = score * 100 - Math.min(line.text.length, 300) * 0.01;
      if (!best || rank > best.rank) best = { ...line, rank };
    }
    if (!best) continue;
    seen.add(best.text);
    results.push({
      heading: section.heading || 'Ringkasan',
      quote: truncate(best.text, 240),
      source: best.source,
    });
  }
  if (!results.length) {
    const bodyTerms = termSet(body);
    const ranked = lines
      .map(line => ({ ...line, score: overlap(new Set(tokens(line.text)), bodyTerms) }))
      .filter(line => line.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    for (const line of ranked) {
      results.push({ heading: 'Ringkasan', quote: truncate(line.text, 240), source: line.source });
    }
  }
  return results;
}

export function carryOverItems(body) {
  if (typeof body !== 'string' || !body.trim()) return [];
  const sections = splitSections(body);
  const relevant = /(?:tindak\s+lanjut|pertanyaan\s+terbuka|langkah\s+berikutnya|next\s+steps?|action\s+items?|open\s+questions?|follow[\s-]?up|todo|to-do)/i;
  const items = [];
  const seen = new Set();
  for (const section of sections) {
    if (!relevant.test(section.heading)) continue;
    for (const raw of section.text.split(/\r?\n/)) {
      const match = /^\s*(?:[-*+]\s+|\d+[.)]\s+)(.+)$/.exec(raw);
      if (!match) continue;
      const value = cleanText(match[1]);
      if (value.length < 4) continue;
      if (/^(?:tidak ada|none|n\/a|tidak disebut)\b/i.test(value)) continue;
      const clipped = truncate(value, 200);
      if (seen.has(clipped.toLowerCase())) continue;
      seen.add(clipped.toLowerCase());
      items.push(clipped);
      if (items.length >= 5) return items;
    }
  }
  return items;
}

export function deriveTitle(notes, transcript, max = 80) {
  const candidates = [];
  for (const raw of String(notes ?? '').split(/\r?\n/)) {
    const value = raw.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/, '').trim();
    if (value) candidates.push(value);
  }
  for (const raw of String(transcript ?? '').split(/\r?\n/)) {
    let value = raw.trim();
    const colon = value.indexOf(':');
    if (colon > 0 && colon <= 24 && sourceLabels.has(value.slice(0, colon).trim().toLowerCase())) {
      value = value.slice(colon + 1).trim();
    }
    if (value) candidates.push(value);
  }
  for (const candidate of candidates) {
    const line = cleanText(candidate.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, ''));
    if (line.length < 6) continue;
    if (/^(?:tidak ada|none|n\/a|catatan|ringkasan)$/i.test(line)) continue;
    const sentence = line.split(/(?<=[.!?])\s+/)[0] ?? line;
    const title = truncate(sentence.replace(/[.!?]+$/, ''), max);
    if (title.length >= 6) return title;
  }
  return null;
}
