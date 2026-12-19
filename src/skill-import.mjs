function clean(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${label} tidak valid. Maksimum ${max} karakter.`);
  }
  return value.trim();
}

export function parseSkillMarkdown(text, filename = 'SKILL.md') {
  if (typeof text !== 'string' || !text.trim()) throw new Error('File skill kosong.');
  let content = text.replace(/\r\n/g, '\n').trim();
  let name = String(filename).replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim().slice(0, 60);
  let description = '';
  const frontmatter = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(content);
  if (frontmatter) {
    for (const line of frontmatter[1].split('\n')) {
      const match = /^([\w-]+):\s*(.*)$/.exec(line);
      if (!match) continue;
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      if (match[1] === 'name') name = value;
      if (match[1] === 'description') description = value;
    }
    content = frontmatter[2].trim();
  }
  name = clean(name, 60, 'Nama skill').replace(/[\r\n]/g, ' ');
  content = clean(content, 4_000, 'Isi skill');
  if (description.length > 600) description = description.slice(0, 600);
  const prompt = description ? `${description}\n\n${content}` : content;
  if (prompt.length > 4_000) throw new Error('Isi skill terlalu panjang. Maksimum 4.000 karakter termasuk deskripsi.');
  return { name, description, prompt };
}

export function resolveSlashMode(question, options, fallbackMode) {
  if (typeof question !== 'string') return { question, mode: fallbackMode };
  const match = /^\s*\/([\p{L}\p{N}_-]{1,40})\s+([\s\S]+)$/u.exec(question);
  if (!match) return { question, mode: fallbackMode };
  const needle = match[1].toLowerCase();
  const found = Array.isArray(options) ? options.find(option => {
    const id = String(option?.id ?? '').toLowerCase();
    const name = String(option?.name ?? '').toLowerCase();
    return id === needle || name === needle || name.replace(/\s+/g, '-') === needle;
  }) : undefined;
  if (!found) return { question, mode: fallbackMode };
  return { question: match[2].trim(), mode: found.id };
}
