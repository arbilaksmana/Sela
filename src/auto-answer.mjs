const questionStart = /^(?:apa|apakah|bagaimana|gimana|kapan|di\s*mana|dimana|kemana|ke\s*mana|siapa|mengapa|kenapa|berapa|bisakah|dapatkah|maukah|tolong|mohon|silakan|jelaskan|uraikan|ceritakan|bantu|what|how|when|where|who|why|which|can you|could you|would you|please|explain|describe|tell\s+(?:me|us))\b/i;
const directAddress = /(?:^|[^\p{L}])(?:anda|kamu|kau|kalian|you|your)(?=$|[^\p{L}])/iu;
const requestVerb = /^(?:tolong|mohon|silakan|jelaskan|uraikan|ceritakan|bantu|tunjukkan|sebutkan|berikan|tampilkan|hitung|bandingkan|rangkum|buat|tulis|carikan|please|explain|describe|tell\s+(?:me|us)|show|list|give|summarize|compare|write)\b/i;
const thirdParty = /^(?:apakah\s+(?:dia|beliau|mereka|ia)\b|does\s+(?:he|she|they)\b|is\s+(?:he|she|they)\b)/i;

export function isCurrentAudioQuestion(audioQuestion, id, question) {
  return Boolean(audioQuestion && audioQuestion.id === id && audioQuestion.question === question);
}

export function claimAutoAnswer(last, id, question) {
  if (last && last.id === id && last.question === question) return false;
  return true;
}

export function classifyLocalQuestion(question) {
  const text = typeof question === 'string' ? question.trim() : '';
  if (!text) return 'skip';
  if (thirdParty.test(text)) return 'skip';
  if (directAddress.test(text) || requestVerb.test(text)) return 'answer';
  return 'unknown';
}

export function rememberAudioQuestion(current, id, transcript, source) {
  const question = latestSystemQuestion(transcript, source, '');
  return question ? { id, question } : current;
}

export function latestSystemQuestion(transcript, source, previous) {
  if (source !== 'Sistem') return '';
  const line = transcript.slice(transcript.lastIndexOf('\n') + 1);
  const match = /^Sistem(?: \(Pembicara \d+(?: - [^():\r\n]{1,80})?\))?: (.*)$/u.exec(line);
  const question = match?.[1]?.trim();
  if (!question || question === previous || question.length > 4_000) return '';
  if (/[?？]\s*$/u.test(question)) return question;
  return questionStart.test(question) && /[.!]\s*$/u.test(question) ? question : '';
}

export function approvedReply(text) {
  const newline = text.indexOf('\n');
  return newline !== -1 && /^ANSWER\r?$/.test(text.slice(0, newline)) ? text.slice(newline + 1).trimStart() : '';
}
