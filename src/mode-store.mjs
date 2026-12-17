import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { builtInModes, builtinOptions } from './assistant-modes.mjs';
import { referenceExcerpts } from './reference-excerpts.mjs';

function text(value, length, name) {
  if (typeof value !== 'string' || !value.trim() || value.length > length) {
    throw new Error(`${name} wajib diisi, maksimum ${length} karakter.`);
  }
  return value.trim();
}

export function openModes(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS custom_modes (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, prompt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS mode_files (
        id INTEGER PRIMARY KEY, mode TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, UNIQUE(mode, name)
      ) STRICT;
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  const all = db.prepare('SELECT id, name FROM custom_modes ORDER BY name COLLATE NOCASE');
  const item = db.prepare('SELECT id, name, prompt FROM custom_modes WHERE id = ?');
  const existing = db.prepare('SELECT id FROM custom_modes WHERE name = ? COLLATE NOCASE AND id <> ?');
  const put = db.prepare(`INSERT INTO custom_modes VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, prompt = excluded.prompt`);
  const drop = db.prepare('DELETE FROM custom_modes WHERE id = ?');
  const files = db.prepare('SELECT id, name FROM mode_files WHERE mode = ? ORDER BY id');
  const content = db.prepare('SELECT name, content FROM mode_files WHERE mode = ? ORDER BY id');
  const attach = db.prepare(`INSERT INTO mode_files(mode, name, content) VALUES(?, ?, ?)
    ON CONFLICT(mode, name) DO UPDATE SET content = excluded.content`);
  const unlink = db.prepare('DELETE FROM mode_files WHERE mode = ? AND id = ?');
  const dropFiles = db.prepare('DELETE FROM mode_files WHERE mode = ?');
  function get(id) {
    if (typeof id !== 'string') throw new Error('Mode tidak valid.');
    const builtIn = builtInModes.get(id);
    const mode = builtIn ? { id, name: builtIn[0], builtin: true } : item.get(id);
    if (!mode) throw new Error('Mode tidak ditemukan. Pilih mode lain.');
    return { ...mode, files: files.all(id) };
  }
  return {
    close: () => db.close(),
    list: () => [...builtinOptions, ...all.all()],
    get,
    save(id, name, prompt) {
      if (id && get(id).builtin) throw new Error('Mode bawaan tidak dapat diganti.');
      if (!id && all.all().length >= 20) throw new Error('Batas 20 mode buatan sendiri tercapai.');
      name = text(name, 60, 'Nama mode');
      if (/[\r\n]/.test(name) || builtinOptions.some(mode => mode.name.toLowerCase() === name.toLowerCase()) ||
          existing.get(name, id || '')) throw new Error('Nama itu sudah digunakan atau tidak valid.');
      id ||= `custom-${randomUUID()}`;
      put.run(id, name, text(prompt, 4_000, 'Instruksi mode'));
      return get(id);
    },
    remove(id) {
      if (get(id).builtin) throw new Error('Mode bawaan tidak dapat dihapus.');
      db.exec('BEGIN');
      try {
        dropFiles.run(id);
        drop.run(id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    attach(id, name, value) {
      const mode = get(id);
      const file = text(name, 255, 'Nama file');
      if (mode.files.length >= 5 && !mode.files.some(row => row.name === file)) throw new Error('Maksimum lima file per mode.');
      attach.run(id, file, text(value, 50_000, 'Isi referensi'));
      return get(id);
    },
    unlink(id, file) {
      get(id);
      if (!Number.isSafeInteger(file) || file < 1) throw new Error('File mode tidak valid.');
      unlink.run(id, file);
      return get(id);
    },
    context(id, question) {
      const mode = get(id);
      return { prompt: mode.prompt, modeFiles: referenceExcerpts(content.all(id), text(question, 4_000, 'Pertanyaan')) };
    },
  };
}
