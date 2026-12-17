import { completeChat } from './assistant.mjs';
import { renameSpeaker, transcriptSpeakers } from './speaker-labels.mjs';

const speakerLine = /^Sistem \(Pembicara ([1-9]\d{0,8})(?: - ([^():\r\n]{1,80}))?\): (.*)$/u;

export function speakerEvidence(transcript, maxLines = 8) {
  if (typeof transcript !== 'string' || !transcript) return [];
  const speakers = new Map();
  for (const line of transcript.split('\n')) {
    const match = speakerLine.exec(line);
    if (!match) continue;
    const number = Number(match[1]);
    const entry = speakers.get(number) ?? { number, currentName: '', lines: [] };
    if (match[2]) entry.currentName = match[2];
    const text = match[3].trim();
    if (text && entry.lines.length < maxLines) entry.lines.push(text.slice(0, 500));
    speakers.set(number, entry);
  }
  return [...speakers.values()];
}

export function speakerNameQuestion(speakers, attendees = [], title = '') {
  return JSON.stringify({
    purpose: 'speaker-names',
    title: typeof title === 'string' ? title.slice(0, 200) : '',
    attendees: Array.isArray(attendees)
      ? attendees.filter(name => typeof name === 'string').slice(0, 20).map(name => name.slice(0, 80))
      : [],
    speakers,
    instruction: 'Balas HANYA dengan satu objek JSON valid tanpa pagar kode yang memetakan nomor pembicara ke nama, misalnya {"1":"Rina"}. Isi nama hanya jika didukung eksplisit oleh perkenalan, sapaan, atau konteks transkrip; daftar undangan adalah saran, bukan bukti. Jangan menebak dari suara. Kosongkan {} jika tidak yakin. Nama maksimal 80 karakter tanpa titik dua, tanda kurung, atau baris baru.',
  });
}

export function parseSpeakerNames(text, validNumbers) {
  if (typeof text !== 'string') return [];
  let raw = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!raw.startsWith('{')) {
    const match = /\{[\s\S]*\}/.exec(raw);
    raw = match?.[0] ?? '';
  }
  let data;
  try { data = JSON.parse(raw); }
  catch { return []; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const valid = new Set((validNumbers ?? []).map(String));
  const result = [];
  for (const [key, value] of Object.entries(data)) {
    if (!valid.has(key) || typeof value !== 'string') continue;
    const name = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    if (!name || name.length > 80 || /[():\p{C}\p{Zl}\p{Zp}]/u.test(name)) continue;
    result.push({ number: Number(key), name });
    if (result.length >= 20) break;
  }
  return result;
}

export async function suggestSpeakerNames({ transcript, attendees = [], title = '', config, signal }, request = fetch) {
  const speakers = speakerEvidence(transcript);
  if (!speakers.length) return [];
  const answer = await completeChat({
    config,
    signal,
    messages: [
      { role: 'system', content: 'Bantu memberi nama label pembicara di transkrip rapat. Jawab hanya dengan JSON valid sesuai format yang diminta.' },
      { role: 'user', content: speakerNameQuestion(speakers, attendees, title) },
    ],
  }, request);
  return parseSpeakerNames(answer, speakers.map(speaker => speaker.number));
}

export function applySpeakerNames(transcript, suggestions) {
  let updated = typeof transcript === 'string' ? transcript : '';
  const applied = [];
  if (!Array.isArray(suggestions) || !updated) return { transcript: updated, applied };
  for (const suggestion of suggestions) {
    try {
      updated = renameSpeaker(updated, Number(suggestion?.number), String(suggestion?.name ?? ''));
      applied.push({ number: Number(suggestion.number), name: String(suggestion.name) });
    } catch { /* Skip labels that disappeared or names that are invalid. */ }
  }
  return { transcript: updated, applied };
}

export { transcriptSpeakers };
