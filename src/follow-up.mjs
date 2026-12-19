import { completeChat } from './assistant.mjs';

export const followUpTones = new Map([
  ['profesional', 'Nada profesional dan ringkas.'],
  ['ramah', 'Nada ramah dan hangat, tetap jelas.'],
  ['formal', 'Nada formal untuk komunikasi resmi.'],
  ['singkat', 'Nada sangat singkat: maksimal lima kalimat.'],
]);

const tones = ['profesional', 'ramah', 'formal', 'singkat'];
const maxSubject = 200;
const maxBody = 12_000;

function clean(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${label} draf email tidak valid.`);
  }
  return value.trim();
}

export function followUpMessages(meeting, tone) {
  if (!followUpTones.has(tone)) throw new Error('Pilih nada email yang tersedia.');
  const recap = meeting?.recap?.state === 'ready' ? meeting.recap.body : '';
  return [
    {
      role: 'system',
      content: [
        'Tulis draf email tindak lanjut dalam bahasa utama rapat.',
        'Balas HANYA dengan satu objek JSON valid tanpa pagar kode: {"subject":"...","body":"..."}.',
        'Gunakan hanya bukti dari rapat; jangan mengarang penerima, tanggal, tenggat, atau janji.',
        'Sertakan ringkasan singkat, keputusan, dan langkah berikutnya yang benar-benar ada.',
        followUpTones.get(tone),
      ].join(' '),
    },
    {
      role: 'user',
      content: JSON.stringify({
        title: meeting?.title ?? '',
        tone,
        notes: String(meeting?.notes ?? '').slice(-6_000),
        recap: recap.slice(0, 8_000),
        transcript: String(meeting?.transcript ?? '').slice(-6_000),
      }),
    },
  ];
}

export function parseFollowUp(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Draf email kosong.');
  const stripped = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const subject = typeof parsed.subject === 'string' ? parsed.subject.trim().slice(0, maxSubject) : '';
      const body = typeof parsed.body === 'string' ? parsed.body.trim().slice(0, maxBody) : '';
      if (subject && body) return { subject, body };
    }
  } catch { /* fall back to plain text below */ }
  const lines = stripped.split(/\r?\n/);
  const subjectLine = lines.findIndex(line => /^(?:subject|subjek)\s*:/i.test(line.trim()));
  if (subjectLine >= 0) {
    const subject = lines[subjectLine].replace(/^(?:subject|subjek)\s*:\s*/i, '').trim().slice(0, maxSubject);
    const body = [...lines.slice(0, subjectLine), ...lines.slice(subjectLine + 1)].join('\n').trim().slice(0, maxBody);
    if (subject && body) return { subject, body };
  }
  const body = stripped.slice(0, maxBody);
  if (!body.trim()) throw new Error('Draf email kosong.');
  return { subject: 'Tindak lanjut rapat', body: body.trim() };
}

export async function followUpDraft(meeting, config, tone = 'profesional', signal, request = fetch) {
  const answer = await completeChat({ config, signal, messages: followUpMessages(meeting, tone) }, request);
  return parseFollowUp(answer);
}

export function mailtoUrl(draft, to = '') {
  const subject = clean(draft?.subject, maxSubject, 'Subjek');
  const body = clean(draft?.body, maxBody, 'Isi');
  const recipient = typeof to === 'string' ? to.trim() : '';
  if (recipient && !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/.test(recipient)) {
    throw new Error('Alamat email penerima tidak valid.');
  }
  return `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
