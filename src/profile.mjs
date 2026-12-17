import { DatabaseSync } from 'node:sqlite';
import { referenceExcerpts } from './reference-excerpts.mjs';

export function openProfile(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS profile_sources (
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL, slot TEXT NOT NULL,
        name TEXT NOT NULL, content TEXT NOT NULL, UNIQUE(kind, slot)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS profile_enabled (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO profile_enabled VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS profile_preparations (
        id INTEGER PRIMARY KEY, task TEXT NOT NULL, detail TEXT NOT NULL,
        answer TEXT NOT NULL, structured TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
      ) STRICT;
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  const list = db.prepare('SELECT id, kind, name FROM profile_sources ORDER BY kind, id');
  const all = db.prepare('SELECT kind, name, content FROM profile_sources ORDER BY kind, id');
  const role = db.prepare("SELECT content FROM profile_sources WHERE kind = 'role'");
  const enabled = db.prepare('SELECT enabled FROM profile_enabled WHERE id = 1');
  const setEnabled = db.prepare('UPDATE profile_enabled SET enabled = ? WHERE id = 1');
  const exists = db.prepare('SELECT 1 FROM profile_sources WHERE kind = ? AND slot = ?');
  const put = db.prepare(`INSERT INTO profile_sources(kind, slot, name, content) VALUES (?, ?, ?, ?)
    ON CONFLICT(kind, slot) DO UPDATE SET name = excluded.name, content = excluded.content`);
  const remove = db.prepare('DELETE FROM profile_sources WHERE id = ?');
  const preparations = db.prepare(`SELECT id, task, detail, substr(answer, 1, 200) AS preview, created_at
    FROM profile_preparations ORDER BY id DESC LIMIT 20`);
  const preparationRow = db.prepare('SELECT id, task, detail, answer, structured, created_at FROM profile_preparations WHERE id = ?');
  const insertPreparation = db.prepare('INSERT INTO profile_preparations(task, detail, answer, structured, created_at) VALUES(?, ?, ?, ?, ?)');
  const dropPreparation = db.prepare('DELETE FROM profile_preparations WHERE id = ?');
  const prunePreparations = db.prepare(`DELETE FROM profile_preparations WHERE id NOT IN
    (SELECT id FROM profile_preparations ORDER BY id DESC LIMIT 20)`);
  function projectSuggestions(rows) {
    const resume = rows.find(source => source.kind === 'resume');
    if (!resume) return [];
    const existing = new Set(rows.filter(source => source.kind === 'project').map(source => source.name.toLowerCase()));
    return detectGithubProjects(resume.content).filter(url => {
      const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/i.exec(url);
      return match && !existing.has(`github ${match[1]}/${match[2]}`.toLowerCase());
    });
  }
  const view = () => {
    const rows = all.all();
    return {
      enabled: Boolean(enabled.get().enabled), sources: list.all(), role: role.get()?.content ?? '',
      projectSuggestions: projectSuggestions(rows), preparations: preparations.all(),
    };
  };
  return {
    close: () => db.close(),
    view,
    enable(value) {
      if (typeof value !== 'boolean') throw new Error('Pilihan konteks profil tidak valid.');
      setEnabled.run(Number(value));
      return view();
    },
    save(kind, name, content) {
      if (!['resume', 'role', 'project', 'company'].includes(kind) || typeof name !== 'string' ||
          !name.trim() || name.length > 255 || typeof content !== 'string' || !content.trim() || content.length > 50_000) {
        throw new Error('Sumber profil tidak valid atau melebihi 50.000 karakter.');
      }
      const slot = kind === 'project' ? name : 'primary';
      if (kind === 'project' && !exists.get(kind, slot) && list.all().filter(item => item.kind === 'project').length >= 5) {
        throw new Error('Maksimum lima proyek. Hapus salah satu sebelum menambah proyek baru.');
      }
      put.run(kind, slot, name, content.trim());
      return view();
    },
    remove(id) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Sumber profil tidak valid.');
      remove.run(id);
      return view();
    },
    savePreparation(task, detail, answer, structured = null) {
      if (!preparationTasks.has(task)) throw new Error('Jenis persiapan tidak dikenal.');
      if (typeof detail !== 'string' || detail.length > 2_000) throw new Error('Konteks tambahan maksimal 2.000 karakter.');
      if (typeof answer !== 'string' || !answer.trim() || answer.length > 100_000) throw new Error('Hasil persiapan tidak valid.');
      db.exec('BEGIN');
      try {
        insertPreparation.run(task, detail.trim(), answer.trim(), structured ? JSON.stringify(structured) : '', new Date().toISOString());
        prunePreparations.run();
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return view();
    },
    preparation(id) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Riwayat persiapan tidak valid.');
      const row = preparationRow.get(id);
      if (!row) throw new Error('Riwayat persiapan tidak ditemukan.');
      return { ...row, structured: row.structured ? JSON.parse(row.structured) : null };
    },
    removePreparation(id) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Riwayat persiapan tidak valid.');
      dropPreparation.run(id);
      return view();
    },
    meetingContext(question) {
      if (!enabled.get().enabled) return undefined;
      const sources = all.all();
      return [...referenceExcerpts(sources.filter(source => source.kind !== 'company'), question),
        ...referenceExcerpts(sources.filter(source => source.kind === 'company'), '')];
    },
    preparationContext() {
      return all.all().map(({ content, ...file }) => ({ ...file, excerpt: content.slice(0, 6_000) }));
    },
  };
}

const githubReserved = new Set(['settings', 'features', 'marketplace', 'orgs', 'topics', 'explore', 'sponsors', 'login',
  'signup', 'pricing', 'about', 'docs', 'security', 'enterprise', 'contact', 'site', 'customer-stories', 'solutions',
  'resources', 'apps', 'collections', 'events', 'readme', 'notifications', 'new', 'organizations', 'team', 'gist',
  'search', 'codespaces', 'copilot', 'mobile', 'trending', 'pulls', 'issues', 'discussions']);

export function detectGithubProjects(text) {
  if (typeof text !== 'string' || !text) return [];
  const found = [];
  const pattern = /https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})(?![A-Za-z0-9_.-])/gi;
  for (const match of text.matchAll(pattern)) {
    const owner = match[1];
    const repo = match[2].replace(/\.git$/i, '').replace(/\.+$/, '');
    if (!repo || ['.', '..'].includes(repo) || githubReserved.has(owner.toLowerCase())) continue;
    const url = `https://github.com/${owner}/${repo}`;
    if (!found.includes(url)) found.push(url);
  }
  return found.slice(0, 10);
}

export function parseMatchScore(text) {
  if (typeof text !== 'string' || text.length > 100_000) return null;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let data;
  try { data = JSON.parse(text.slice(start, end + 1)); }
  catch { return null; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (typeof data.score !== 'number' || !Number.isFinite(data.score) || data.score < 0 || data.score > 100) return null;
  const list = value => Array.isArray(value)
    ? value.filter(item => typeof item === 'string' && item.trim()).map(item => item.trim().slice(0, 500)).slice(0, 12)
    : [];
  return {
    score: Math.round(data.score),
    summary: typeof data.summary === 'string' ? data.summary.trim().slice(0, 2_000) : '',
    matched: list(data.matched), partial: list(data.partial), missing: list(data.missing), next: list(data.next),
  };
}

const preparationTasks = new Set(['role', 'letter', 'negotiation', 'company', 'match']);

export function preparationQuestion(task, detail) {
  if (typeof detail !== 'string' || detail.length > 2_000) throw new Error('Konteks tambahan maksimal 2.000 karakter.');
  const prompts = new Map([
    ['role', 'Daftar setiap syarat peran dari deskripsi pekerjaan. Cocokkan dengan bukti profil, beri status terpenuhi/sebagian/belum ada bukti, lalu simpulkan area yang perlu disiapkan.'],
    ['match', 'Nilai kecocokan kandidat dengan peran berdasarkan bukti profil. Jawab HANYA dengan satu objek JSON valid tanpa pagar kode: {"score": angka 0-100, "summary": "...", "matched": ["syarat terpenuhi beserta buktinya"], "partial": ["syarat sebagian terpenuhi"], "missing": ["syarat tanpa bukti di profil"], "next": ["langkah persiapan"]}. Jangan mengarang pengalaman, angka, atau sertifikasi.'],
    ['letter', 'Tulis draf surat lamaran untuk peran ini. Gunakan hanya pengalaman atau hasil yang ada dalam profil. Jangan mengarang penghargaan, angka, atau nama penerima.'],
    ['negotiation', 'Siapkan respons untuk negosiasi berdasarkan konteks tawaran dan bukti profil. Berikan langkah, contoh respons, dan informasi yang masih harus diminta. Jangan mengarang rentang pasar atau angka yang tidak diberikan.'],
    ['company', 'Siapkan bekal wawancara tentang perusahaan dari sumber yang dipilih. Pisahkan fakta yang bersumber, pertanyaan yang dapat diajukan saat wawancara, dan hal yang perlu dicek ke situs perusahaan. Cantumkan tautan sumber yang tersedia. Jangan mengarang kondisi perusahaan terkini atau menganggap deskripsi umum sebagai informasi orang dalam.'],
  ]);
  const prompt = prompts.get(task);
  if (!prompt) throw new Error('Jenis persiapan tidak dikenal.');
  return detail.trim() ? `${prompt}\n\nKonteks dari pengguna:\n${detail.trim()}` : prompt;
}
