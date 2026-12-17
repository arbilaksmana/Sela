const speakerPrefix = /^Sistem \(Pembicara ([1-9]\d{0,8})(?: - ([^():\r\n]{1,80}))?\):/gm;

export function transcriptSpeakers(transcript) {
  const labels = new Map();
  for (const match of transcript.matchAll(speakerPrefix)) {
    const number = Number(match[1]);
    if (!labels.has(number) || match[2]) labels.set(number, match[2] ?? '');
  }
  return labels;
}

export function numberSpeakers(transcript) {
  let highest = 0;
  for (const number of transcriptSpeakers(transcript).keys()) highest = Math.max(highest, number);
  const assigned = new Map();
  return label => {
    if (!assigned.has(label)) assigned.set(label, ++highest);
    return assigned.get(label);
  };
}

export function renameSpeaker(transcript, number, name) {
  if (!Number.isSafeInteger(number) || !transcriptSpeakers(transcript).has(number)) {
    throw new Error('Pembicara sudah tidak ditemukan di transkrip.');
  }
  const value = name.trim();
  if (value.length > 80 || /[():\p{C}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new Error('Gunakan maksimal 80 karakter tanpa titik dua, tanda kurung, atau baris baru.');
  }
  return transcript.replace(speakerPrefix, (label, existing) => Number(existing) === number
    ? `Sistem (Pembicara ${number}${value ? ` - ${value}` : ''}):` : label);
}
