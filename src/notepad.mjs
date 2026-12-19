const api = window.selaNotepad;
const $ = id => document.getElementById(id);
let current;
let saveTimer;
let saving = false;
let dirty = false;

function setStatus(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function render(state) {
  current = state;
  const hasMeeting = Boolean(state && state.id);
  $('meeting-title').textContent = hasMeeting ? (state.title || 'Tanpa judul') : 'Tidak ada rapat aktif';
  $('notepad-notes').disabled = !hasMeeting;
  $('save').disabled = !hasMeeting;
  $('workspace').disabled = !hasMeeting;
  if (document.activeElement !== $('notepad-notes') || $('notepad-notes').value !== (state?.notes ?? '')) {
    if (!dirty) $('notepad-notes').value = state?.notes ?? '';
  }
  if (!hasMeeting) setStatus('Mulai rapat atau catatan untuk menulis di Notepad.');
}

async function saveNow() {
  if (!current || saving) return;
  clearTimeout(saveTimer);
  const notes = $('notepad-notes').value;
  if (notes === current.notes) { dirty = false; setStatus('Tersimpan.'); return; }
  saving = true;
  $('save').disabled = true;
  setStatus('Menyimpan…');
  try {
    const previousId = current?.id;
    const next = await api.save(notes);
    current = next;
    dirty = false;
    setStatus('Tersimpan.');
    if (next && next.id !== previousId) render(next);
  } catch (error) {
    setStatus(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
  } finally {
    saving = false;
    if (current) $('save').disabled = false;
  }
}

$('notepad-notes').addEventListener('input', () => {
  dirty = true;
  setStatus('Belum tersimpan.');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void saveNow(); }, 600);
});
$('notepad-notes').addEventListener('blur', () => { if (dirty) void saveNow(); });
$('save').addEventListener('click', () => { void saveNow(); });
$('close').addEventListener('click', () => { void saveNow().finally(() => api.close()); });
$('workspace').addEventListener('click', async () => { await saveNow(); await api.workspace(); });
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void saveNow();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    void saveNow().finally(() => api.close());
  }
});
api.onUpdate(state => {
  if (!current || state?.id !== current.id || state?.notes !== current.notes) {
    if (!dirty || document.activeElement !== $('notepad-notes')) dirty = false;
    render(state);
  }
});
api.state().then(state => { render(state); if (state) setStatus('Siap.'); }).catch(error => {
  render(null);
  setStatus(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true);
});
