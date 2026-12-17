import { cloudJson } from './cloud.mjs';

export function embeddingConfig({ endpoint, model } = {}) {
  if (typeof model !== 'string' || !/^[\w./:-]{1,150}$/.test(model.trim()) || /\bcloud\b/i.test(model)) {
    throw new Error('Masukkan nama model embedding lokal yang sudah diunduh di Ollama.');
  }
  const hint = 'Masukkan alamat Ollama lokal, misalnya http://127.0.0.1:11434.';
  if (typeof endpoint !== 'string' || endpoint.length > 500) throw new Error(hint);
  let url;
  try { url = new URL(endpoint); } catch { throw new Error(hint); }
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.href.includes('?') || url.href.includes('#') ||
      !['/', '/api/embed'].includes(url.pathname)) throw new Error(hint);
  url.pathname = '/api/embed';
  return { endpoint: url.href, model: model.trim() };
}

function vector(values) {
  if (!Array.isArray(values) || values.length < 2 || values.length > 4_096 ||
      values.some(value => !Number.isFinite(value))) throw new Error('Model embedding mengirim vektor yang tidak valid.');
  const norm = Math.hypot(...values);
  if (!Number.isFinite(norm) || norm === 0) throw new Error('Model embedding mengirim vektor kosong.');
  const bytes = Buffer.allocUnsafe(values.length * 4);
  values.forEach((value, i) => bytes.writeFloatLE(value / norm, i * 4));
  return bytes;
}

async function embed(config, input, signal, request) {
  const data = await cloudJson(config.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: config.model, input, truncate: false }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
  }, 'Ollama lokal', request);
  if (!Array.isArray(data?.embeddings) || data.embeddings.length !== input.length ||
      data.embeddings.some(row => row?.length !== data.embeddings[0]?.length)) {
    throw new Error('Model embedding tidak mengembalikan vektor yang sesuai.');
  }
  return data.embeddings.map(vector);
}

function passages(text, max) {
  const chunks = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 1_100, text.length);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end);
      if (newline > start + 790) end = newline + 1;
      else if (/[\uDC00-\uDFFF]/u.test(text[end])) end--;
    }
    const excerpt = text.slice(start, end).trim();
    if (excerpt) chunks.push(excerpt);
    start = end;
  }
  if (chunks.length <= max) return chunks;
  return Array.from({ length: max }, (_, i) => chunks[Math.round(i * (chunks.length - 1) / (max - 1))]);
}

export async function searchLibrary(meetings, embeddings, query, folder) {
  const keyword = meetings.list(query, folder);
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value) return keyword;
  const semantic = await embeddings.search(value);
  if (!semantic.length) return keyword;
  const seen = new Set(keyword.map(row => row.id));
  const extra = [];
  let index;
  for (const match of semantic) {
    if (seen.has(match.id)) continue;
    seen.add(match.id);
    index ??= new Map(meetings.list('').map(row => [row.id, row]));
    let row = index.get(match.id);
    if (!row) {
      const full = meetings.get(match.id);
      row = {
        id: full.id, title: full.title, started_at: full.started_at, ended_at: full.ended_at,
        resumed_at: full.resumed_at, prior_ms: full.prior_ms, folder_id: full.folderId ?? null, folder: full.folder ?? null,
      };
    }
    if (folder === 'none' && row.folder_id) continue;
    if (folder && folder !== 'all' && folder !== 'none' && String(row.folder_id) !== String(folder)) continue;
    extra.push({ ...row, semantic: true });
  }
  return [...keyword, ...extra].slice(0, 100);
}

export function historyEmbeddings(meetings, publish, request = fetch) {
  let controller = new AbortController();
  let running;
  let error = '';
  let closed = false;
  const status = () => ({ config: meetings.embedConfig(), ...meetings.embedProgress(), working: Boolean(running), error });
  function notify() { if (!closed) publish(status()); }

  async function drain(config, signal) {
    while (!signal.aborted) {
      const meeting = meetings.prepareEmbedding();
      if (!meeting) break;
      const excerpts = [...passages(meeting.recap, 6), ...passages(meeting.notes, 12), ...passages(meeting.transcript, 30)];
      const chunks = [];
      for (let i = 0; i < excerpts.length; i += 8) {
        const batch = excerpts.slice(i, i + 8);
        const vectors = await embed(config, batch.map(excerpt => `${meeting.title}\n${excerpt}`), signal, request);
        if (signal.aborted) return;
        chunks.push(...batch.map((excerpt, index) => ({ excerpt, embedding: vectors[index] })));
      }
      meetings.storeEmbeddings(meeting, chunks);
      notify();
    }
  }

  function start() {
    if (closed || running) return running;
    const config = meetings.embedConfig();
    if (!config) return;
    error = '';
    const { signal } = controller;
    running = Promise.resolve().then(() => drain(config, signal))
      .catch(failure => { if (!signal.aborted) error = failure.message; })
      .finally(() => {
        running = undefined;
        notify();
        if (!closed && signal.aborted) start();
      });
    notify();
    return running;
  }

  return {
    status, start,
    configure(input) {
      const config = input === null ? null : embeddingConfig(input);
      meetings.configureEmbeddings(config);
      error = '';
      controller.abort();
      controller = new AbortController();
      start();
      return status();
    },
    async search(question, previous) {
      if (closed) return [];
      const config = meetings.embedConfig();
      if (!config || !meetings.embedProgress().indexed) return [];
      const { signal } = controller;
      try {
        const query = previous && question.length < 70 ? `${previous.slice(0, 500)}\n${question}` : question;
        const [embedding] = await embed(config, [query.slice(0, 1_100)], signal, request);
        return signal.aborted ? [] : meetings.semanticMatches(embedding);
      } catch {
        return [];
      }
    },
    close() { closed = true; controller.abort(); },
  };
}
