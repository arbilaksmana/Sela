export function queueAutoQuestion(current, id, question, at) {
  if (!question) return current;
  if (current && current.id === id && current.question === question) return current;
  return { id, question, at };
}

export function takeAutoQuestion(current, id, now, maxAgeMs = 30_000) {
  if (!current || current.id !== id) return undefined;
  if (!Number.isFinite(current.at) || now - current.at > maxAgeMs) return undefined;
  return current;
}