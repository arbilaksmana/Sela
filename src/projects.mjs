const api = 'https://api.github.com';
const sourceExtension = /\.(?:c|cc|cpp|cs|go|java|js|jsx|kt|mjs|php|py|rb|rs|swift|ts|tsx)$/i;
const secretLike = /(?:^|\/)(?:\.|[^/]*(?:secret|credential|private[_-]?key|token))[^/]*(?:\/|$)/i;

function repository(input) {
  const invalid = () => new Error('Masukkan URL repositori GitHub publik, misalnya https://github.com/owner/repo.');
  if (typeof input !== 'string' || input.length > 300) throw invalid();
  const match = /^https:\/\/github\.com\/([a-z\d]+(?:-[a-z\d]+)*)\/([a-z\d_.-]+)\/?$/i.exec(input.trim());
  const repo = match?.[2].replace(/\.git$/i, '');
  if (!repo || ['.', '..'].includes(repo)) throw invalid();
  return `${match[1]}/${repo}`.toLowerCase();
}

async function json(path, request) {
  const response = await request(api + path, {
    headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000), redirect: 'error',
  });
  if (response.status === 404) throw new Error('Repositori GitHub publik tidak ditemukan.');
  if (response.status === 403 || response.status === 429) throw new Error('Batas permintaan GitHub tercapai. Coba lagi nanti.');
  if (!response.ok) throw new Error(`GitHub gagal merespons (HTTP ${response.status}).`);
  return response.json();
}

export async function projectBrief(input, request = fetch) {
  const name = repository(input);
  const root = `/repos/${name}`;
  const repo = await json(root, request);
  if (repo?.private !== false || typeof repo.default_branch !== 'string' || !repo.default_branch) {
    throw new Error('Project Intel hanya menerima repositori GitHub publik.');
  }
  const snapshot = await json(`${root}/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`, request);
  if (!Array.isArray(snapshot?.tree) || !/^[a-f\d]{40}$/i.test(snapshot.sha)) throw new Error('Daftar file GitHub tidak valid.');
  const blobs = snapshot.tree.filter(file => file?.type === 'blob' && typeof file.path === 'string' && !secretLike.test(file.path));
  const readable = blobs.filter(file => /^[a-f\d]{40}$/i.test(file.sha) && Number.isInteger(file.size) && file.size <= 30_000);
  const readme = readable.find(file => /^readme(?:\.[a-z]+)?$/i.test(file.path));
  const sources = readable.filter(file => sourceExtension.test(file.path) && !/(?:^|\/)(?:test|tests|vendor|node_modules|dist)(?:\/|$)/i.test(file.path));
  const samples = [readme, ...sources.slice(0, 5)].filter(Boolean);
  const content = await Promise.all(samples.map(async file => {
    const blob = await json(`${root}/git/blobs/${file.sha}`, request);
    if (blob?.encoding !== 'base64' || typeof blob.content !== 'string' || blob.content.length > 50_000) {
      throw new Error('Cuplikan file proyek tidak valid.');
    }
    const text = Buffer.from(blob.content, 'base64').toString('utf8').slice(0, file === readme ? 6_000 : 2_000);
    return `File: ${file.path.slice(0, 510)}\n${text}`;
  }));
  const paths = blobs.slice(0, 150).map(file => file.path.slice(0, 120)).join('\n');
  const heading = [`Proyek GitHub: ${name}`, `URL: https://github.com/${name}`, `Tree SHA: ${snapshot.sha}`, `Cabang: ${repo.default_branch}`];
  if (snapshot.truncated || blobs.length > 150) heading.push('Daftar file di bawah adalah cuplikan, bukan inventaris lengkap.');
  return { name: `GitHub ${name}`, content: [...heading, `Daftar file:\n${paths}`, ...content].join('\n\n') };
}
