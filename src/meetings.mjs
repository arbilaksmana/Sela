import { DatabaseSync } from 'node:sqlite';
import { referenceExcerpts } from './reference-excerpts.mjs';
import { parseSources, formatSources } from './answer-sources.mjs';
import { cleanCustomTemplate, defaultRecapTemplate, getRecapTemplate } from './recap-templates.mjs';
import { carryOverItems, deriveTitle, recapEvidence } from './meeting-insights.mjs';

function cleanSources(input) {
  if (!Array.isArray(input)) return [];
  const allowed = new Set(['reference', 'web', 'history', 'profile', 'context', 'web-error']);
  const seen = new Set();
  const result = [];
  for (const source of input) {
    if (!source || typeof source !== 'object' || !allowed.has(source.type)) continue;
    const item = { type: source.type };
    for (const field of ['name', 'title']) {
      if (typeof source[field] === 'string') {
        const value = source[field].replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200);
        if (value) item[field] = value;
      }
    }
    if (typeof source.url === 'string' && /^https?:\/\//i.test(source.url) && source.url.length <= 1_000) {
      item.url = source.url;
    }
    if (!item.name && !item.title) continue;
    const key = JSON.stringify(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= 12) break;
  }
  return result;
}

const clean = (value, name, max, optional = false) => {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
    throw new Error(`${name} tidak valid. Maksimum ${max} karakter.`);
  }
  return value.trim();
};

function queryTerms(input) {
  return [...new Set(input.match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])]
    .slice(0, 20).map(term => `"${term}"*`).join(' OR ');
}

const questionWords = new Set(('apa apakah ada dari dan dengan di itu ini kapan ke pada pernah rapat saja saya siapa ' +
  'yang untuk atau bagaimana berapa mana sudah belum tadi tersebut tentang the a an did do what which who when ' +
  'where how was were is are with from about in of to our we i it and or meeting').split(' '));

function recallTerms(question) {
  const words = question.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  return queryTerms(words.filter(word => word.length > 1 && !questionWords.has(word)).join(' '));
}

export function openMeetings(path) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meetings (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL, started_at TEXT NOT NULL,
        ended_at TEXT, notes TEXT NOT NULL DEFAULT '', transcript TEXT NOT NULL DEFAULT ''
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_meeting ON meetings ((1)) WHERE ended_at IS NULL;
      CREATE TABLE IF NOT EXISTS meeting_notepad (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_resume (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        section INTEGER NOT NULL, resumed_at TEXT NOT NULL, prior_ms INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_calendar (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE, event TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_recaps (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        state TEXT NOT NULL CHECK(state IN ('pending', 'ready', 'failed', 'stale')),
        body TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', destination TEXT NOT NULL DEFAULT ''
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_template (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        template TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS custom_recap_templates (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, context TEXT NOT NULL, sections TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_live_recaps (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        body TEXT NOT NULL, updated_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS live_recap_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO live_recap_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS web_search_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO web_search_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS calendar_reminder_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO calendar_reminder_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS auto_speaker_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO auto_speaker_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS auto_end_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO auto_end_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS call_detect_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO call_detect_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS screen_snapshot_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO screen_snapshot_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS meeting_rating (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        rating TEXT NOT NULL CHECK(rating IN ('good', 'bad'))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS overlay_ui_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        opacity INTEGER NOT NULL CHECK(opacity BETWEEN 30 AND 100)
      ) STRICT;
      INSERT OR IGNORE INTO overlay_ui_setting VALUES(1, 72);
      CREATE TABLE IF NOT EXISTS overlay_actions (
        id INTEGER PRIMARY KEY,
        label TEXT NOT NULL,
        prompt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS meeting_folder (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE,
        folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS overlay_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), protect INTEGER NOT NULL CHECK(protect IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO overlay_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS recap_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
      ) STRICT;
      INSERT OR IGNORE INTO recap_setting VALUES(1, 0);
      CREATE TABLE IF NOT EXISTS shortcut_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), overlay TEXT NOT NULL, capture TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS history_embed_setting (
        id INTEGER PRIMARY KEY CHECK(id = 1), endpoint TEXT NOT NULL, model TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS history_embed_docs (
        meeting_id INTEGER PRIMARY KEY REFERENCES meetings(id) ON DELETE CASCADE
      ) STRICT;
      CREATE TABLE IF NOT EXISTS history_embed_chunks (
        meeting_id INTEGER NOT NULL REFERENCES history_embed_docs(meeting_id) ON DELETE CASCADE,
        excerpt TEXT NOT NULL, embedding BLOB NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS history_embed_chunks_by_doc ON history_embed_chunks(meeting_id);
      CREATE TRIGGER IF NOT EXISTS history_embed_note_change AFTER UPDATE OF title, notes, transcript ON meetings
      WHEN new.ended_at IS NOT NULL AND (old.title <> new.title OR old.notes <> new.notes OR old.transcript <> new.transcript) BEGIN
        DELETE FROM history_embed_docs WHERE meeting_id = new.id;
      END;
      CREATE TRIGGER IF NOT EXISTS history_embed_recap_change AFTER UPDATE OF state, body ON meeting_recaps
      WHEN old.state = 'ready' OR new.state = 'ready' BEGIN
        DELETE FROM history_embed_docs WHERE meeting_id = new.meeting_id;
      END;
      CREATE VIRTUAL TABLE IF NOT EXISTS recap_search USING fts5(body);
      CREATE TRIGGER IF NOT EXISTS recap_index_update AFTER UPDATE OF state, body ON meeting_recaps BEGIN
        DELETE FROM recap_search WHERE rowid = new.meeting_id;
        INSERT INTO recap_search(rowid, body)
          SELECT new.meeting_id, new.body WHERE new.state = 'ready';
      END;
      CREATE TRIGGER IF NOT EXISTS recap_note_change AFTER UPDATE OF notes, transcript ON meetings
      WHEN old.notes <> new.notes OR old.transcript <> new.transcript BEGIN
        UPDATE meeting_recaps SET state = 'stale', error = '' WHERE meeting_id = new.id AND state = 'ready';
      END;
      CREATE TABLE IF NOT EXISTS answers (
        id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        question TEXT NOT NULL, answer TEXT NOT NULL, model TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]'
      ) STRICT;
      CREATE INDEX IF NOT EXISTS answers_by_meeting ON answers (meeting_id, id);
      CREATE TABLE IF NOT EXISTS reference_files (
        id INTEGER PRIMARY KEY, meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        name TEXT NOT NULL, content TEXT NOT NULL, UNIQUE(meeting_id, name)
      ) STRICT;
      CREATE VIRTUAL TABLE IF NOT EXISTS meeting_search USING fts5(title, notes, transcript,
        content='meetings', content_rowid='id');
      CREATE TRIGGER IF NOT EXISTS meeting_index_insert AFTER INSERT ON meetings BEGIN
        INSERT INTO meeting_search(rowid, title, notes, transcript) VALUES(new.id, new.title, new.notes, new.transcript);
      END;
      CREATE TRIGGER IF NOT EXISTS meeting_index_delete AFTER DELETE ON meetings BEGIN
        INSERT INTO meeting_search(meeting_search, rowid, title, notes, transcript)
        VALUES('delete', old.id, old.title, old.notes, old.transcript);
      END;
      CREATE TRIGGER IF NOT EXISTS meeting_index_update AFTER UPDATE OF title, notes, transcript ON meetings BEGIN
        INSERT INTO meeting_search(meeting_search, rowid, title, notes, transcript)
        VALUES('delete', old.id, old.title, old.notes, old.transcript);
        INSERT INTO meeting_search(rowid, title, notes, transcript) VALUES(new.id, new.title, new.notes, new.transcript);
      END;
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  if (!db.prepare('PRAGMA table_info(answers)').all().some(column => column.name === 'sources')) {
    db.exec("ALTER TABLE answers ADD COLUMN sources TEXT NOT NULL DEFAULT '[]'");
  }
  const byId = db.prepare('SELECT * FROM meetings WHERE id = ?');
  const answers = db.prepare('SELECT question, answer, model, sources FROM answers WHERE meeting_id = ? ORDER BY id');
  const answerList = id => answers.all(id).map(row => ({ ...row, sources: parseSources(row.sources) }));
  const referenceList = db.prepare('SELECT id, name FROM reference_files WHERE meeting_id = ? ORDER BY id');
  const referenceText = db.prepare('SELECT name, content FROM reference_files WHERE meeting_id = ? ORDER BY id');
  const putReference = db.prepare(`INSERT INTO reference_files(meeting_id, name, content) VALUES(?, ?, ?)
    ON CONFLICT(meeting_id, name) DO UPDATE SET content = excluded.content`);
  const dropReference = db.prepare('DELETE FROM reference_files WHERE meeting_id = ? AND id = ?');
  const recentQuery = `SELECT m.id, m.title, m.started_at, m.ended_at, r.resumed_at, r.prior_ms,
      f.id AS folder_id, f.name AS folder
    FROM meetings m LEFT JOIN meeting_resume r ON r.meeting_id = m.id
    LEFT JOIN meeting_folder mf ON mf.meeting_id = m.id LEFT JOIN folders f ON f.id = mf.folder_id`;
  const recentOrder = 'ORDER BY m.ended_at IS NULL DESC, m.id DESC LIMIT 100';
  const recent = db.prepare(`${recentQuery} ${recentOrder}`);
  const recentInFolder = db.prepare(`${recentQuery} WHERE mf.folder_id = ? ${recentOrder}`);
  const recentWithoutFolder = db.prepare(`${recentQuery} WHERE mf.folder_id IS NULL ${recentOrder}`);
  const matchesQuery = `WITH hits AS (
      SELECT rowid AS id, rank AS score FROM meeting_search WHERE meeting_search MATCH ?
      UNION ALL SELECT rowid, rank FROM recap_search WHERE recap_search MATCH ?
    )
    SELECT m.id, m.title, m.started_at, m.ended_at, r.resumed_at, r.prior_ms,
      f.id AS folder_id, f.name AS folder
    FROM hits JOIN meetings m USING(id)
    LEFT JOIN meeting_resume r ON r.meeting_id = m.id
    LEFT JOIN meeting_folder mf ON mf.meeting_id = m.id LEFT JOIN folders f ON f.id = mf.folder_id`;
  const matchesOrder = 'GROUP BY m.id ORDER BY min(hits.score), m.id DESC LIMIT 100';
  const matches = db.prepare(`${matchesQuery} ${matchesOrder}`);
  const matchesInFolder = db.prepare(`${matchesQuery} WHERE mf.folder_id = ? ${matchesOrder}`);
  const matchesWithoutFolder = db.prepare(`${matchesQuery} WHERE mf.folder_id IS NULL ${matchesOrder}`);
  const recallMeeting = db.prepare(`SELECT m.id, m.title, m.started_at, rank AS score,
    CASE WHEN snippet(meeting_search, -1, '', '', ' … ', 48) = m.title
      THEN substr(COALESCE(NULLIF(m.notes, ''), m.transcript), 1, 900)
      ELSE snippet(meeting_search, -1, '', '', ' … ', 48) END AS excerpt
    FROM meeting_search JOIN meetings m ON m.id = meeting_search.rowid
    WHERE meeting_search MATCH ? AND m.ended_at IS NOT NULL ORDER BY rank, m.id DESC LIMIT 6`);
  const recallRecap = db.prepare(`SELECT m.id, m.title, m.started_at, rank AS score,
    snippet(recap_search, 0, '', '', ' … ', 48) AS excerpt
    FROM recap_search JOIN meetings m ON m.id = recap_search.rowid
    WHERE recap_search MATCH ? AND m.ended_at IS NOT NULL ORDER BY rank, m.id DESC LIMIT 6`);
  const excerpts = db.prepare(`SELECT m.title, snippet(meeting_search, -1, '', '', ' … ', 35) AS excerpt
    FROM meeting_search JOIN meetings m ON m.id = meeting_search.rowid
    WHERE meeting_search MATCH ? AND m.id <> ? AND m.ended_at IS NOT NULL ORDER BY rank LIMIT 5`);
  const active = db.prepare(`SELECT id, title, substr(transcript, -4000) AS transcript,
    (SELECT answer FROM answers WHERE meeting_id = meetings.id ORDER BY id DESC LIMIT 1) AS lastAnswer,
    (SELECT sources FROM answers WHERE meeting_id = meetings.id ORDER BY id DESC LIMIT 1) AS lastSources
    FROM meetings WHERE ended_at IS NULL`);
  const create = db.prepare('INSERT INTO meetings(title, started_at) VALUES(?, ?) RETURNING id');
  const setNotepad = db.prepare('INSERT INTO meeting_notepad VALUES(?)');
  const isNotepad = db.prepare('SELECT 1 FROM meeting_notepad WHERE meeting_id = ?');
  const attachEvent = db.prepare('INSERT INTO meeting_calendar(meeting_id, event) VALUES(?, ?)');
  const calendarEvent = db.prepare('SELECT event FROM meeting_calendar WHERE meeting_id = ?');
  const update = db.prepare('UPDATE meetings SET notes = ?, transcript = ? WHERE id = ?');
  const end = db.prepare('UPDATE meetings SET ended_at = ? WHERE id = ? AND ended_at IS NULL');
  const reopen = db.prepare('UPDATE meetings SET ended_at = NULL WHERE id = ?');
  const resumeState = db.prepare('SELECT section, resumed_at, prior_ms FROM meeting_resume WHERE meeting_id = ?');
  const resumeSegment = db.prepare(`INSERT INTO meeting_resume VALUES(?, 1, ?, ?)
    ON CONFLICT(meeting_id) DO UPDATE SET section = section + 1, resumed_at = excluded.resumed_at, prior_ms = excluded.prior_ms`);
  const invalidateRecap = db.prepare("UPDATE meeting_recaps SET state = 'stale', error = '', destination = '' WHERE meeting_id = ?");
  const recapSetting = db.prepare('SELECT enabled FROM recap_setting WHERE id = 1');
  const setRecapSetting = db.prepare('UPDATE recap_setting SET enabled = ? WHERE id = 1');
  const recapView = db.prepare('SELECT state, body, error FROM meeting_recaps WHERE meeting_id = ?');
  const currentTemplate = db.prepare('SELECT template FROM meeting_template WHERE meeting_id = ?');
  const saveTemplate = db.prepare(`INSERT INTO meeting_template VALUES(?, ?)
    ON CONFLICT(meeting_id) DO UPDATE SET template = excluded.template`);
  const customTemplateRows = db.prepare('SELECT id, name, context, sections FROM custom_recap_templates ORDER BY name COLLATE NOCASE, id');
  const customTemplateById = db.prepare('SELECT id, name, context, sections FROM custom_recap_templates WHERE id = ?');
  const insertCustomTemplate = db.prepare('INSERT INTO custom_recap_templates(name, context, sections) VALUES(?, ?, ?) RETURNING id');
  const deleteCustomTemplate = db.prepare('DELETE FROM custom_recap_templates WHERE id = ?');
  const clearTemplateRefs = db.prepare("UPDATE meeting_template SET template = 'general' WHERE template = ?");
  const invalidateTemplateRecaps = db.prepare(`UPDATE meeting_recaps SET state = 'stale', error = '', destination = ''
    WHERE state = 'ready' AND meeting_id IN (SELECT meeting_id FROM meeting_template WHERE template = ?)`);
  const liveRecapSetting = db.prepare('SELECT enabled FROM live_recap_setting WHERE id = 1');
  const setLiveRecapSetting = db.prepare('UPDATE live_recap_setting SET enabled = ? WHERE id = 1');
  const webSearchSetting = db.prepare('SELECT enabled FROM web_search_setting WHERE id = 1');
  const setWebSearchSetting = db.prepare('UPDATE web_search_setting SET enabled = ? WHERE id = 1');
  const calendarReminderSetting = db.prepare('SELECT enabled FROM calendar_reminder_setting WHERE id = 1');
  const setCalendarReminderSetting = db.prepare('UPDATE calendar_reminder_setting SET enabled = ? WHERE id = 1');
  const autoSpeakerSetting = db.prepare('SELECT enabled FROM auto_speaker_setting WHERE id = 1');
  const setAutoSpeakerSetting = db.prepare('UPDATE auto_speaker_setting SET enabled = ? WHERE id = 1');
  const autoEndSetting = db.prepare('SELECT enabled FROM auto_end_setting WHERE id = 1');
  const setAutoEndSetting = db.prepare('UPDATE auto_end_setting SET enabled = ? WHERE id = 1');
  const callDetectSetting = db.prepare('SELECT enabled FROM call_detect_setting WHERE id = 1');
  const setCallDetectSetting = db.prepare('UPDATE call_detect_setting SET enabled = ? WHERE id = 1');
  const screenSnapshotSetting = db.prepare('SELECT enabled FROM screen_snapshot_setting WHERE id = 1');
  const setScreenSnapshotSetting = db.prepare('UPDATE screen_snapshot_setting SET enabled = ? WHERE id = 1');
  const ratingView = db.prepare('SELECT rating FROM meeting_rating WHERE meeting_id = ?');
  const putRating = db.prepare(`INSERT INTO meeting_rating(meeting_id, rating) VALUES(?, ?)
    ON CONFLICT(meeting_id) DO UPDATE SET rating = excluded.rating`);
  const dropRating = db.prepare('DELETE FROM meeting_rating WHERE meeting_id = ?');
  const previousMeeting = db.prepare(`SELECT id, title, started_at, ended_at FROM meetings
    WHERE id < ? AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 1`);
  const previousRecap = db.prepare('SELECT state, body FROM meeting_recaps WHERE meeting_id = ?');
  const setTitle = db.prepare('UPDATE meetings SET title = ? WHERE id = ?');
  const overlayUi = db.prepare('SELECT opacity FROM overlay_ui_setting WHERE id = 1');
  const setOverlayUi = db.prepare('UPDATE overlay_ui_setting SET opacity = ? WHERE id = 1');
  const actionList = db.prepare('SELECT id, label, prompt FROM overlay_actions ORDER BY id');
  const actionCount = db.prepare('SELECT count(*) AS count FROM overlay_actions');
  const insertAction = db.prepare('INSERT INTO overlay_actions(label, prompt) VALUES(?, ?) RETURNING id');
  const deleteAction = db.prepare('DELETE FROM overlay_actions WHERE id = ?');
  const liveRecapView = db.prepare('SELECT body, updated_at FROM meeting_live_recaps WHERE meeting_id = ?');
  const putLiveRecap = db.prepare(`INSERT INTO meeting_live_recaps(meeting_id, body, updated_at) VALUES(?, ?, ?)
    ON CONFLICT(meeting_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`);
  const dropLiveRecap = db.prepare('DELETE FROM meeting_live_recaps WHERE meeting_id = ?');
  const allFolders = db.prepare('SELECT id, name FROM folders ORDER BY name COLLATE NOCASE');
  const findFolder = db.prepare('SELECT id, name FROM folders WHERE name = ? COLLATE NOCASE');
  const createFolder = db.prepare('INSERT INTO folders(name) VALUES(?) RETURNING id, name');
  const assignFolder = db.prepare(`INSERT INTO meeting_folder(meeting_id, folder_id) VALUES(?, ?)
    ON CONFLICT(meeting_id) DO UPDATE SET folder_id = excluded.folder_id`);
  const clearFolder = db.prepare('DELETE FROM meeting_folder WHERE meeting_id = ?');
  const folderOf = db.prepare(`SELECT f.id, f.name FROM meeting_folder mf JOIN folders f ON f.id = mf.folder_id
    WHERE mf.meeting_id = ?`);
  const overlaySetting = db.prepare('SELECT protect FROM overlay_setting WHERE id = 1');
  const setOverlaySetting = db.prepare('UPDATE overlay_setting SET protect = ? WHERE id = 1');
  const queueRecap = db.prepare(`INSERT INTO meeting_recaps(meeting_id, state) VALUES(?, 'pending')
    ON CONFLICT(meeting_id) DO UPDATE SET state = 'pending', error = '', destination = '' WHERE state <> 'pending'`);
  const pendingRecap = db.prepare(`SELECT m.id, c.destination, coalesce(r.section, 0) AS section FROM meeting_recaps c
    JOIN meetings m ON m.id = c.meeting_id LEFT JOIN meeting_resume r ON r.meeting_id = m.id
    WHERE c.state = 'pending' AND m.ended_at IS NOT NULL ORDER BY m.id LIMIT 1`);
  const bindRecap = db.prepare('UPDATE meeting_recaps SET destination = ? WHERE meeting_id = ?');
  const completeRecap = db.prepare(`UPDATE meeting_recaps SET state = 'ready', body = ?, error = '' WHERE meeting_id = ?`);
  const failRecap = db.prepare(`UPDATE meeting_recaps SET state = 'failed', error = ? WHERE meeting_id = ?`);
  const appendTranscript = db.prepare(`UPDATE meetings SET transcript = CASE WHEN transcript = '' THEN ? ELSE transcript || char(10) || ? END
    WHERE id = ? AND ended_at IS NULL AND length(transcript) + length(?) + 1 <= 500000`);
  const appendAnswer = db.prepare('INSERT INTO answers(meeting_id, question, answer, model, sources) VALUES(?, ?, ?, ?, ?)');
  const shortcuts = db.prepare('SELECT overlay, capture FROM shortcut_setting WHERE id = 1');
  const setShortcuts = db.prepare(`INSERT INTO shortcut_setting VALUES(1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET overlay = excluded.overlay, capture = excluded.capture`);
  const embeddingScope = `(SELECT id FROM meetings WHERE ended_at IS NOT NULL ORDER BY id DESC LIMIT 100)`;
  const embedConfig = db.prepare('SELECT endpoint, model FROM history_embed_setting WHERE id = 1');
  const setEmbedConfig = db.prepare(`INSERT INTO history_embed_setting VALUES(1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET endpoint = excluded.endpoint, model = excluded.model`);
  const missingEmbedding = db.prepare(`SELECT s.id FROM ${embeddingScope} s
    LEFT JOIN history_embed_docs d ON d.meeting_id = s.id WHERE d.meeting_id IS NULL ORDER BY s.id DESC LIMIT 1`);
  const embedProgress = db.prepare(`SELECT count(d.meeting_id) AS indexed, count(*) AS total
    FROM ${embeddingScope} s LEFT JOIN history_embed_docs d ON d.meeting_id = s.id`);
  const pruneEmbeddings = db.prepare(`DELETE FROM history_embed_docs WHERE meeting_id NOT IN ${embeddingScope}`);
  const embedDocument = db.prepare('INSERT OR IGNORE INTO history_embed_docs VALUES(?)');
  const removeEmbedding = db.prepare('DELETE FROM history_embed_docs WHERE meeting_id = ?');
  const embedChunk = db.prepare('INSERT INTO history_embed_chunks VALUES(?, ?, ?)');
  db.function('history_dot', { deterministic: true }, (stored, query) => {
    if (stored.length !== query.length) return null;
    const a = Buffer.from(stored.buffer, stored.byteOffset, stored.byteLength);
    const b = Buffer.from(query.buffer, query.byteOffset, query.byteLength);
    let score = 0;
    for (let i = 0; i < a.length; i += 4) score += a.readFloatLE(i) * b.readFloatLE(i);
    return score;
  });
  const embedMatches = db.prepare(`SELECT m.id, m.title, m.started_at, c.excerpt, max(history_dot(c.embedding, ?)) AS score
    FROM history_embed_chunks c JOIN meetings m ON m.id = c.meeting_id
    WHERE m.id IN ${embeddingScope} GROUP BY m.id HAVING score >= .36 ORDER BY score DESC, m.id DESC LIMIT 6`);
  function get(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Rapat tidak valid.');
    const meeting = byId.get(id);
    if (!meeting) throw new Error('Rapat tidak ditemukan.');
    return meeting;
  }
  function customTemplates() {
    return customTemplateRows.all().map(row => ({
      id: `custom:${row.id}`, title: row.name, context: row.context, sections: JSON.parse(row.sections),
    }));
  }
  function resolveTemplate(id) {
    const builtIn = getRecapTemplate(id);
    if (builtIn) return builtIn;
    if (typeof id !== 'string' || !id.startsWith('custom:')) return undefined;
    const numeric = Number(id.slice(7));
    if (!Number.isSafeInteger(numeric) || numeric < 1) return undefined;
    const row = customTemplateById.get(numeric);
    return row ? { id, title: row.name, context: row.context, sections: JSON.parse(row.sections) } : undefined;
  }
  function carryOverFor(id) {
    const previous = previousMeeting.get(id);
    if (!previous) return null;
    const recap = previousRecap.get(previous.id);
    const items = carryOverItems(recap?.state === 'ready' ? recap.body : '');
    return items.length ? { id: previous.id, title: previous.title, started_at: previous.started_at, items } : null;
  }
  function embeddingSnapshot(id) {
    const meeting = get(id);
    const recap = recapView.get(id);
    return { id, section: resumeState.get(id)?.section ?? 0, title: meeting.title, notes: meeting.notes,
      transcript: meeting.transcript, recap: recap?.state === 'ready' ? recap.body : '' };
  }
  return {
    close: () => db.close(),
    shortcuts: () => shortcuts.get(),
    setShortcuts: ({ overlay, capture }) => setShortcuts.run(overlay, capture),
    active: () => active.get() ?? null,
    list(input = '', folder) {
      const value = clean(input, 'Pencarian', 200, true);
      const terms = queryTerms(value);
      if (folder === 'none') return !value ? recentWithoutFolder.all() : terms ? matchesWithoutFolder.all(terms, terms) : [];
      if (folder !== undefined && folder !== null && folder !== '' && folder !== 'all') {
        const numeric = Number(folder);
        if (!Number.isSafeInteger(numeric) || numeric < 1) return [];
        return !value ? recentInFolder.all(numeric) : terms ? matchesInFolder.all(terms, terms, numeric) : [];
      }
      return !value ? recent.all() : terms ? matches.all(terms, terms) : [];
    },
    recall(question, previous = '') {
      const latest = recallTerms(clean(question, 'Pertanyaan', 4_000));
      const earlier = recallTerms(clean(previous, 'Pertanyaan sebelumnya', 4_000, true));
      function find(terms) {
        if (!terms) return [];
        const hits = [...recallMeeting.all(terms), ...recallRecap.all(terms)];
        return hits.sort((a, b) => a.score - b.score || b.id - a.id);
      }
      const results = new Map();
      for (const { score, excerpt, ...item } of [...find(latest), ...(earlier !== latest ? find(earlier) : [])]) {
        if (!excerpt.trim() || results.has(item.id)) continue;
        results.set(item.id, { ...item, excerpt: excerpt.slice(0, 1_200) });
        if (results.size >= 6) break;
      }
      return [...results.values()];
    },
    get(id) {
      const meeting = get(id);
      const calendar = calendarEvent.get(id);
      const folder = folderOf.get(id);
      const resume = resumeState.get(id);
      return { ...meeting, answers: answerList(id), references: referenceList.all(id),
        recap: recapView.get(id) ?? null, liveRecap: liveRecapView.get(id) ?? null,
        recapTemplate: currentTemplate.get(id)?.template ?? defaultRecapTemplate,
        folder: folder?.name ?? null, folderId: folder?.id ?? null,
        resumed_at: resume?.resumed_at ?? null, prior_ms: resume?.prior_ms ?? 0,
        notepad: Boolean(isNotepad.get(id)),
        rating: ratingView.get(id)?.rating ?? null,
        carryOver: carryOverFor(id),
        ...(calendar ? { calendar: JSON.parse(calendar.event) } : {}) };
    },
    template: resolveTemplate,
    customTemplates,
    addCustomTemplate(input) {
      const template = cleanCustomTemplate(input);
      const { id } = insertCustomTemplate.get(template.title, template.context, JSON.stringify(template.sections));
      return { id: `custom:${id}`, ...template };
    },
    removeCustomTemplate(id) {
      if (typeof id !== 'string' || !id.startsWith('custom:')) throw new Error('Templat kustom tidak valid.');
      const numeric = Number(id.slice(7));
      if (!Number.isSafeInteger(numeric) || !customTemplateById.get(numeric)) throw new Error('Templat kustom tidak ditemukan.');
      db.exec('BEGIN');
      try {
        invalidateTemplateRecaps.run(id);
        clearTemplateRefs.run(id);
        deleteCustomTemplate.run(numeric);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return customTemplates();
    },
    liveRecapEnabled: () => Boolean(liveRecapSetting.get().enabled),
    setLiveRecapEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan ringkasan langsung yang tersedia.');
      setLiveRecapSetting.run(Number(enabled));
      return enabled;
    },
    webSearchEnabled: () => Boolean(webSearchSetting.get().enabled),
    setWebSearchEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan pencarian web yang tersedia.');
      setWebSearchSetting.run(Number(enabled));
      return enabled;
    },
    calendarRemindersEnabled: () => Boolean(calendarReminderSetting.get().enabled),
    setCalendarRemindersEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan pengingat kalender yang tersedia.');
      setCalendarReminderSetting.run(Number(enabled));
      return enabled;
    },
    autoSpeakerNamesEnabled: () => Boolean(autoSpeakerSetting.get().enabled),
    setAutoSpeakerNamesEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan nama pembicara otomatis yang tersedia.');
      setAutoSpeakerSetting.run(Number(enabled));
      return enabled;
    },
    autoEndEnabled: () => Boolean(autoEndSetting.get().enabled),
    setAutoEndEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan akhiri otomatis yang tersedia.');
      setAutoEndSetting.run(Number(enabled));
      return enabled;
    },
    callDetectEnabled: () => Boolean(callDetectSetting.get().enabled),
    setCallDetectEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan deteksi panggilan yang tersedia.');
      setCallDetectSetting.run(Number(enabled));
      return enabled;
    },
    screenSnapshotEnabled: () => Boolean(screenSnapshotSetting.get().enabled),
    setScreenSnapshotEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan snapshot layar yang tersedia.');
      setScreenSnapshotSetting.run(Number(enabled));
      return enabled;
    },
    saveLiveRecap(id, body) {
      if (get(id).ended_at !== null) throw new Error('Ringkasan langsung hanya tersedia selama rapat aktif.');
      const updated_at = new Date().toISOString();
      const text = clean(body, 'Ringkasan langsung', 100_000);
      putLiveRecap.run(id, text, updated_at);
      return { body: text, updated_at };
    },
    folders: () => allFolders.all(),
    overlayProtection: () => Boolean(overlaySetting.get().protect),
    setOverlayProtection(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan perlindungan panel yang tersedia.');
      setOverlaySetting.run(Number(enabled));
      return enabled;
    },
    setFolder(id, name) {
      get(id);
      const value = clean(name ?? '', 'Nama folder', 60, true);
      if (!value) {
        clearFolder.run(id);
        return null;
      }
      const folder = findFolder.get(value) ?? createFolder.get(value);
      assignFolder.run(id, folder.id);
      return folder.name;
    },
    addReference(id, name, content) {
      get(id);
      const file = clean(name, 'Nama file', 255);
      const current = referenceList.all(id);
      if (!current.some(row => row.name === file)) {
        if (file.startsWith('GitHub ') && current.filter(row => row.name.startsWith('GitHub ')).length >= 5) {
          throw new Error('Maksimum lima proyek GitHub per rapat.');
        }
        if (current.length >= 10) throw new Error('Maksimum 10 referensi per rapat.');
      }
      putReference.run(id, file, clean(content, 'Isi file referensi', 50_000));
      return referenceList.all(id);
    },
    removeReference(id, referenceId) {
      get(id);
      if (!Number.isSafeInteger(referenceId)) throw new Error('File referensi tidak valid.');
      dropReference.run(id, referenceId);
      return referenceList.all(id);
    },
    referenceText(id, question) {
      get(id);
      return referenceExcerpts(referenceText.all(id), clean(question, 'Pertanyaan', 4_000));
    },
    start(title, event, notepad = false) {
      if (active.get()) throw new Error('Akhiri rapat aktif sebelum memulai rapat baru.');
      db.exec('BEGIN');
      try {
        const id = create.get(clean(title, 'Judul', 120), new Date().toISOString()).id;
        if (event) attachEvent.run(id, JSON.stringify(event));
        if (notepad === true) setNotepad.run(id);
        db.exec('COMMIT');
        return id;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    save(id, notes, transcript) {
      get(id);
      update.run(clean(notes, 'Catatan', 100_000, true), clean(transcript, 'Transkrip', 500_000, true), id);
    },
    resume(id) {
      const meeting = get(id);
      if (!meeting.ended_at) throw new Error('Rapat ini masih aktif.');
      if (active.get()) throw new Error('Akhiri rapat aktif sebelum melanjutkan rapat ini.');
      const previous = resumeState.get(id);
      const priorMs = (previous?.prior_ms ?? 0) + Math.max(0, Date.parse(meeting.ended_at) - Date.parse(previous?.resumed_at ?? meeting.started_at));
      db.exec('BEGIN');
      try {
        resumeSegment.run(id, new Date().toISOString(), priorMs);
        reopen.run(id);
        invalidateRecap.run(id);
        dropLiveRecap.run(id);
        removeEmbedding.run(id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return id;
    },
    section: id => resumeState.get(id)?.section ?? 0,
    isRecapCurrent: ({ id, section }) => Boolean(get(id).ended_at) &&
      (resumeState.get(id)?.section ?? 0) === section && recapView.get(id)?.state === 'pending',
    end(id) {
      const meeting = get(id);
      db.exec('BEGIN');
      try {
        if (end.run(new Date().toISOString(), id).changes) {
          if (/^Rapat\s+\d{1,2}\b/i.test(meeting.title)) {
            const title = deriveTitle(meeting.notes, meeting.transcript);
            if (title && title !== meeting.title) setTitle.run(title, id);
          }
          if (recapSetting.get().enabled && (meeting.notes.trim() || meeting.transcript.trim())) queueRecap.run(id);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    rating: id => ratingView.get(get(id).id)?.rating ?? null,
    rateRecap(id, rating) {
      get(id);
      if (rating !== null && rating !== 'good' && rating !== 'bad') {
        throw new Error('Pilih penilaian catatan yang tersedia.');
      }
      if (rating === null) dropRating.run(id);
      else putRating.run(id, rating);
      return rating;
    },
    recapEvidence(id) {
      const meeting = get(id);
      const recap = recapView.get(id);
      return recapEvidence({
        recap: recap?.state === 'ready' ? recap.body : '', transcript: meeting.transcript, notes: meeting.notes,
      });
    },
    overlayOpacity: () => overlayUi.get()?.opacity ?? 72,
    setOverlayOpacity(value) {
      const numeric = Number(value);
      if (!Number.isInteger(numeric) || numeric < 30 || numeric > 100) {
        throw new Error('Atur opacity panel antara 30 dan 100.');
      }
      setOverlayUi.run(numeric);
      return numeric;
    },
    overlayActions: () => actionList.all(),
    addOverlayAction(label, prompt) {
      if (actionCount.get().count >= 4) throw new Error('Maksimum empat tombol aksi kustom.');
      const name = clean(label, 'Nama tombol', 30);
      const body = clean(prompt, 'Instruksi tombol', 2_000);
      const { id } = insertAction.get(name, body);
      return { id, label: name, prompt: body };
    },
    removeOverlayAction(id) {
      if (!Number.isSafeInteger(id)) throw new Error('Aksi kustom tidak valid.');
      deleteAction.run(id);
      return actionList.all();
    },
    recapEnabled: () => Boolean(recapSetting.get().enabled),
    setRecapEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new Error('Gunakan pilihan rangkuman yang tersedia.');
      setRecapSetting.run(Number(enabled));
      return enabled;
    },
    recap: id => recapView.get(get(id).id) ?? null,
    setRecapTemplate(id, template) {
      get(id);
      if (template !== defaultRecapTemplate && !resolveTemplate(template)) throw new Error('Pilih templat rangkuman yang tersedia.');
      const previous = currentTemplate.get(id)?.template ?? defaultRecapTemplate;
      if (previous !== template) {
        if (recapView.get(id)?.state === 'pending') throw new Error('Tunggu sampai rangkuman selesai sebelum mengganti templat.');
        db.exec('BEGIN');
        try {
          saveTemplate.run(id, template);
          invalidateRecap.run(id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      return { template, recap: recapView.get(id) ?? null };
    },
    embedConfig: () => embedConfig.get() ?? null,
    configureEmbeddings(config) {
      const current = embedConfig.get();
      if (config && current?.endpoint === config.endpoint && current.model === config.model) return;
      db.exec('BEGIN');
      try {
        db.exec('DELETE FROM history_embed_docs');
        if (config) setEmbedConfig.run(config.endpoint, config.model);
        else db.exec('DELETE FROM history_embed_setting');
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    prepareEmbedding() {
      pruneEmbeddings.run();
      const candidate = missingEmbedding.get();
      return candidate ? embeddingSnapshot(candidate.id) : null;
    },
    embedProgress: () => embedProgress.get(),
    storeEmbeddings(snapshot, chunks) {
      const { id, section, notes, transcript, recap, title } = embeddingSnapshot(snapshot.id);
      if (!get(id).ended_at || section !== snapshot.section || title !== snapshot.title || notes !== snapshot.notes ||
          transcript !== snapshot.transcript || recap !== snapshot.recap) return;
      db.exec('BEGIN');
      try {
        if (embedDocument.run(id).changes) for (const { excerpt, embedding } of chunks) embedChunk.run(id, excerpt, embedding);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    semanticMatches: vector => embedMatches.all(vector).map(({ score, ...source }) => source),
    queueRecap(id) {
      const meeting = get(id);
      if (!meeting.ended_at) throw new Error('Akhiri rapat sebelum membuat rangkuman pascarapat.');
      if (!meeting.notes.trim() && !meeting.transcript.trim()) throw new Error('Tambahkan catatan atau transkrip sebelum membuat rangkuman.');
      queueRecap.run(id);
      return recapView.get(id);
    },
    pendingRecap: () => pendingRecap.get(),
    bindRecap: (id, destination) => bindRecap.run(destination, id),
    failRecap: (id, error) => failRecap.run(error, id),
    completeRecap(id, snapshot, body) {
      const { notes, transcript } = get(id);
      if (notes !== snapshot.notes || transcript !== snapshot.transcript) {
        failRecap.run('Catatan atau transkrip berubah. Buat ulang rangkuman dari versi terbaru.', id);
        return;
      }
      completeRecap.run(clean(body, 'Rangkuman', 100_000), id);
    },
    isActive(id) { return get(id).ended_at === null; },
    appendTranscript(id, line) {
      const result = appendTranscript.run(line, line, get(id).id, line);
      if (!result.changes) throw new Error('Rapat sudah berakhir atau transkrip mencapai batas penyimpanan.');
      return line;
    },
    sources(id, question) {
      get(id);
      const terms = queryTerms(clean(question, 'Pertanyaan', 4_000));
      return terms ? excerpts.all(terms, id) : [];
    },
    addAnswer(id, question, answer, model, sources = []) {
      appendAnswer.run(get(id).id, clean(question, 'Pertanyaan', 4_000),
        clean(answer, 'Jawaban', 100_000), clean(model, 'Model', 200), JSON.stringify(cleanSources(sources)));
    },
    carryOver: id => carryOverFor(get(id).id),
  };
}

export function meetingMarkdown(meeting) {
  const title = meeting.title.replace(/[\r\n]+/g, ' ');
  const answers = meeting.answers.map(({ question, answer, model, sources }) => {
    const sourceLine = formatSources(sources);
    return `### ${question.replace(/[\r\n]+/g, ' ')}\n\nModel: ${model}${sourceLine ? `\n\n${sourceLine}` : ''}\n\n${answer}`;
  });
  return [`# ${title}`, `Mulai: ${meeting.started_at}` + (meeting.ended_at ? `\nSelesai: ${meeting.ended_at}` : ''),
    ...(meeting.recap?.state === 'ready' ? ['## Rangkuman AI', meeting.recap.body] : []),
    '## Catatan', meeting.notes, '## Transkrip', meeting.transcript,
    ...(answers.length ? ['## Jawaban asisten', ...answers] : [])].join('\n\n') + '\n';
}
