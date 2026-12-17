export function parseSources(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function sourceLabel(source) {
  if (!source || typeof source !== 'object') return '';
  if (source.type === 'reference') return `Dokumen: ${source.name}`;
  if (source.type === 'web') return `${source.title}${source.url ? ` (${source.url})` : ''}`;
  if (source.type === 'history') return `Riwayat: ${source.title}`;
  if (source.type === 'profile') return 'Profil';
  if (source.type === 'context') return source.name || 'Konteks';
  if (source.type === 'web-error') return 'Pencarian web gagal';
  return source.title || source.name || '';
}

export function formatSources(sources) {
  const labels = parseSources(sources).map(sourceLabel).filter(Boolean);
  return labels.length ? `Sumber: ${[...new Set(labels)].join(' · ')}` : '';
}
