const stopWords = new Set(('apa apakah ada dari dan dengan di itu ini kapan ke pada pernah rapat saja saya siapa ' +
  'yang untuk atau bagaimana berapa mana sudah belum tadi tersebut tentang tolong mohon bisa dapat the a an did do ' +
  'what which who when where how was were is are with from about in of to our we i it and or').split(' '));

export function referenceExcerpts(files, question, { maxChars = 8_000 } = {}) {
  const terms = new Set((question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(term => !stopWords.has(term)).slice(0, 24));
  const ranked = files.map(({ content, ...file }, order) => {
    let excerpt = content.slice(0, 1_600);
    let best = -1;
    for (let start = 0; terms.size && start < content.length; start += 1_200) {
      const candidate = content.slice(start, start + 1_600);
      const lower = candidate.toLowerCase();
      let score = 0;
      for (const term of terms) if (lower.includes(term)) score++;
      if (score > best) {
        excerpt = candidate;
        best = score;
      }
      if (score === terms.size) break;
    }
    return { file, excerpt, score: best, order };
  });
  ranked.sort((left, right) => right.score - left.score || left.order - right.order);
  let remaining = maxChars;
  const selected = [];
  for (const entry of ranked) {
    if (remaining <= 0) break;
    const excerpt = entry.excerpt.slice(0, Math.min(entry.excerpt.length, remaining));
    if (!excerpt) continue;
    selected.push({ ...entry.file, excerpt });
    remaining -= excerpt.length;
  }
  return selected;
}
