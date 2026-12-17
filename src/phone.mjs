import { formatSources } from './answer-sources.mjs';

const $ = id => document.getElementById(id);
const key = 'sela-phone-token';
const fromLink = location.hash.slice(1);
if (/^[a-zA-Z0-9_-]{43}$/.test(fromLink)) {
  sessionStorage.setItem(key, fromLink);
  history.replaceState(null, '', '/');
}
const token = sessionStorage.getItem(key);
let connected = Boolean(token);
let pending = false;
let meeting;
let progressText = null;

async function request(path, action) {
  const headers = { Authorization: `Bearer ${token}` };
  const options = { headers, cache: 'no-store', signal: AbortSignal.timeout(action ? 125_000 : 5_000) };
  if (action) {
    options.method = 'POST';
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(action);
  }
  const response = await fetch(path, options);
  let data;
  try { data = await response.json(); }
  catch { throw new Error('Respons server tidak valid.'); }
  if (response.status === 401) {
    connected = false;
    sessionStorage.removeItem(key);
  }
  if (!response.ok) throw new Error(data?.error ?? 'Permintaan gagal.');
  return data;
}

function renderMeeting() {
  $('meeting').hidden = !meeting;
  $('title').textContent = meeting?.title || '';
  $('transcript').textContent = meeting?.transcript || 'Transkrip belum tersedia.';
  $('answer').textContent = progressText !== null ? (progressText || 'Menulis jawaban…')
    : (meeting?.lastAnswer || 'Belum ada jawaban.');
  const sources = progressText !== null ? '' : formatSources(meeting?.lastSources);
  $('answer-sources').textContent = sources;
  $('answer-sources').hidden = !sources;
}

async function refreshState() {
  if (!connected) return;
  try {
    const data = await request('/state');
    meeting = data.meeting;
    if (!pending) $('state').textContent = meeting ? '' : 'Belum ada rapat aktif.';
    renderMeeting();
  } catch {
    if (!connected) {
      $('state').textContent = 'Pairing tidak aktif. Pindai kode baru dari Sela.';
      $('meeting').hidden = true;
    }
  }
}

async function stream() {
  if (!connected) return;
  try {
    const response = await fetch('/events', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
    });
    if (response.status === 401) {
      connected = false;
      sessionStorage.removeItem(key);
      $('state').textContent = 'Pairing tidak aktif. Pindai kode baru dari Sela.';
      $('meeting').hidden = true;
      return;
    }
    if (!response.ok || !response.body) throw new Error('stream');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame.split('\n')
          .filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
        if (!data) continue;
        let event;
        try { event = JSON.parse(data); } catch { continue; }
        if (event.type === 'state') {
          meeting = event.meeting;
          if (!pending) $('state').textContent = meeting ? '' : 'Belum ada rapat aktif.';
          renderMeeting();
        } else if (event.type === 'progress' && pending && meeting && event.id === meeting.id &&
            typeof event.text === 'string') {
          progressText = event.text;
          $('answer').textContent = progressText || 'Menulis jawaban…';
        }
      }
    }
    throw new Error('closed');
  } catch {
    if (!connected) return;
    $('state').textContent = 'Sambungan terputus. Mencoba lagi…';
    setTimeout(() => { void stream(); }, 1_500);
  }
}

async function invoke(action, question) {
  if (!meeting || pending) return false;
  pending = true;
  progressText = null;
  const buttons = $('meeting').querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  $('state').textContent = 'Menjalankan aksi di Sela...';
  $('error').textContent = '';
  try {
    await request('/action', { action, question, id: meeting.id });
    return true;
  } catch (error) {
    $('error').textContent = error.message;
    return false;
  } finally {
    progressText = null;
    pending = false;
    for (const button of buttons) button.disabled = false;
    await refreshState();
    if (!connected) {
      $('state').textContent = 'Pairing tidak aktif. Pindai kode baru dari Sela.';
      $('meeting').hidden = true;
    } else {
      $('state').textContent = meeting ? '' : 'Belum ada rapat aktif.';
    }
    renderMeeting();
  }
}

for (const button of $('meeting').querySelectorAll('[data-action]')) {
  button.addEventListener('click', () => { void invoke(button.dataset.action); });
}
$('ask').addEventListener('submit', async event => {
  event.preventDefault();
  const text = $('question').value;
  if (await invoke('ask', text) && $('question').value === text) $('question').value = '';
});
if (!connected) {
  $('state').textContent = 'Pindai kode pairing dari Pengaturan Sela di komputer.';
  $('meeting').hidden = true;
} else {
  void stream();
}
