export function latestSystemQuestion(transcript, source, previous) {
  if (source !== 'Sistem') return '';
  const line = transcript.slice(transcript.lastIndexOf('\n') + 1);
  const match = /^Sistem(?: \(Pembicara \d+(?: - [^():\r\n]{1,80})?\))?: (.*[?？])\s*$/u.exec(line);
  const question = match?.[1].trim();
  return question && question !== previous && question.length <= 4_000 ? question : '';
}

export function approvedReply(text) {
  const newline = text.indexOf('\n');
  return newline !== -1 && /^ANSWER\r?$/.test(text.slice(0, newline)) ? text.slice(newline + 1).trimStart() : '';
}
