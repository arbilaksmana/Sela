import { startCapture } from './capture.mjs';
import { initSettings } from './settings-ui.mjs';
import { initTheme } from './theme.mjs';
import { initAnswerOptions } from './answer-options.mjs';
import { renderAnswer } from './answer-markdown.mjs';
import { formatSources } from './answer-sources.mjs';
import { eventSchedule, initCalendar } from './calendar-ui.mjs';
import { browserCaptureUI } from './browser-capture-ui.mjs';
import { openScreen } from './screen-ui.mjs';
import { openShare } from './connectors-ui.mjs';
import { initHistoryChat } from './history-chat-ui.mjs';
import { initSpeakers } from './speakers-ui.mjs';
import { defaultRecapTemplate, getRecapTemplate, recapTemplateGroups } from './recap-templates.mjs';
import { startDictation } from './dictation.mjs';

const api = window.sela;
const $ = id => document.getElementById(id);
const dates = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const day = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
const time = new Intl.DateTimeFormat('id-ID', { timeStyle: 'short' });
const captureForMeeting = browserCaptureUI(api, error => { $('error').textContent = error.message; });
let current;
let running = false;
let answering;
let activeId;
let search = '';
let capture;
let captureFailure;
let liveSpeechId;
let pendingEnd;
let renderedRecap;
let evidenceOpen = false;
let evidenceFor;
let followUpBusy = false;
let dictateSession;
let dictateTimer;
let clipboardDictating = false;
let transcribingClipboard = false;
const refreshSpeakers = initSpeakers(() => current, async () => {
  await save();
  status('Nama pembicara disimpan.');
});
api.onNotesUpdate((id, notes) => {
  if (!current || current.id !== id || $('notes').value === notes) return;
  current.notes = notes;
  $('notes').value = notes;
  renderRecap();
});
$('notepad').addEventListener('click', () => { void api.openNotepad(); });
const templateSelect = $('recap-template');
const captureActions = new Set(['capture-toggle', 'overlay', 'end', 'open-screen', 'capture-coding', 'model-refresh', 'live-recap-generate']);
const templateMap = new Map();
function applyTemplates(custom = []) {
  const wanted = current?.recapTemplate ?? templateSelect.value;
  templateMap.clear();
  templateMap.set(defaultRecapTemplate, getRecapTemplate(defaultRecapTemplate) ?? {
    id: defaultRecapTemplate, title: 'Umum', context: 'Rapat umum.',
    sections: ['Ringkasan', 'Keputusan', 'Tindak lanjut', 'Pertanyaan terbuka'],
  });
  templateSelect.replaceChildren(new Option('Umum', defaultRecapTemplate));
  for (const { group, templates } of recapTemplateGroups) {
    const options = document.createElement('optgroup');
    options.label = group;
    for (const template of templates) {
      templateMap.set(template.id, template);
      options.append(new Option(template.title, template.id));
    }
    templateSelect.append(options);
  }
  if (custom.length) {
    const options = document.createElement('optgroup');
    options.label = 'Kustom';
    for (const template of custom) {
      templateMap.set(template.id, template);
      options.append(new Option(template.title, template.id));
    }
    templateSelect.append(options);
  }
  templateSelect.value = templateMap.has(wanted) ? wanted : defaultRecapTemplate;
  renderRecap();
}
applyTemplates();
async function loadTemplates() {
  const custom = await api.customTemplates().catch(() => []);
  applyTemplates(custom);
  if (current && !templateMap.has(current.recapTemplate)) {
    const fresh = await api.get(current.id).catch(() => null);
    if (fresh && current?.id === fresh.id) {
      current = fresh;
      renderRecap();
    }
  }
}
void loadTemplates();
api.onTemplatesUpdate(() => { void loadTemplates(); });

function status(message) { $('status').textContent = message; }
function syncControls() {
  for (const button of document.querySelectorAll('button:not(dialog button)')) {
    const asks = button.form?.id === 'ask';
    button.disabled = running || (asks && Boolean(answering)) || Boolean(capture && !asks && !captureActions.has(button.id));
    if (button.id === 'generate-recap' && current?.recap?.state === 'pending') button.disabled = true;
  }
  for (const id of ['microphone', 'system', 'microphone-device']) $(id).disabled = running || Boolean(capture);
  $('separate-speakers').disabled = running || Boolean(capture) || !$('system').checked;
  $('transcript').readOnly = Boolean(capture);
  templateSelect.disabled = running || current?.recap?.state === 'pending';
}
function operation(message, task) {
  return async event => {
    event?.preventDefault();
    if (running || (capture && event && !captureActions.has(event.currentTarget.id))) return;
    running = true;
    syncControls();
    $('workspace').setAttribute('aria-busy', 'true');
    $('error').textContent = '';
    status(message);
    try {
      await task(event);
      if ($('status').textContent === message) status('');
    } catch (error) {
      status('');
      $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally {
      $('workspace').removeAttribute('aria-busy');
      running = false;
      syncControls();
      if (pendingEnd !== undefined) {
        const id = pendingEnd;
        pendingEnd = undefined;
        void finishMeeting(id)();
      }
      if (document.activeElement === document.body && event?.submitter?.isConnected && !event.submitter.closest('[hidden]')) {
        event.submitter.focus();
      }
    }
  };
}

function renderAnswers(answers) {
  $('answers').replaceChildren(...answers.map(entry => {
    const li = document.createElement('li');
    const question = document.createElement('strong');
    question.textContent = entry.question;
    const model = document.createElement('small');
    model.textContent = entry.model;
    const answer = document.createElement('div');
    answer.className = 'formatted-answer';
    renderAnswer(answer, entry.answer);
    li.append(question, model, answer);
    const sources = formatSources(entry.sources);
    if (sources) {
      const line = document.createElement('p');
      line.className = 'answer-sources';
      line.textContent = sources;
      li.append(line);
    }
    return li;
  }));
}

function renderReferences(files) {
  $('reference-list').replaceChildren(...files.map(file => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = file.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Hapus';
    remove.setAttribute('aria-label', `Hapus ${file.name}`);
    remove.addEventListener('click', operation('Menghapus file referensi…', async () => {
      renderReferences(await api.removeReference(current.id, file.id));
      $('reference').focus();
      status('File referensi dihapus dari rapat.');
    }));
    li.append(name, remove);
    return li;
  }));
}

async function save() {
  const meeting = current;
  if (!meeting) return;
  const notes = $('notes').value;
  const transcript = $('transcript').value;
  const capturing = Boolean(capture);
  if (notes !== meeting.notes || (!capturing && transcript !== meeting.transcript)) {
    meeting.recap = await api.save(meeting.id, notes, transcript);
    meeting.notes = notes;
    if (!capturing) meeting.transcript = transcript;
    if (current === meeting) renderRecap();
  }
}

function renderRating() {
  const good = current?.rating === 'good';
  const bad = current?.rating === 'bad';
  $('rate-good').setAttribute('aria-pressed', String(good));
  $('rate-bad').setAttribute('aria-pressed', String(bad));
}
function renderCarryOver(meeting) {
  const carry = meeting?.carryOver;
  $('carry-over').hidden = !carry;
  if (!carry) {
    $('carry-over-source').textContent = '';
    $('carry-over-list').replaceChildren();
    return;
  }
  $('carry-over-source').textContent =
    `Item terbuka dari "${carry.title}" (${dates.format(new Date(carry.started_at))}).`;
  $('carry-over-list').replaceChildren(...carry.items.map(item => {
    const li = document.createElement('li');
    li.textContent = item;
    return li;
  }));
}
function resetEvidence() {
  evidenceOpen = false;
  evidenceFor = undefined;
  $('toggle-evidence').setAttribute('aria-expanded', 'false');
  $('toggle-evidence').textContent = 'Tampilkan bukti';
  $('recap-evidence').hidden = true;
  $('recap-evidence-list').replaceChildren();
}
function renderRecap() {
  const recap = current?.recap;
  const body = recap?.body ?? '';
  $('meeting-recap').hidden = !current;
  $('generate-recap').hidden = !current?.ended_at;
  $('generate-recap').disabled = running || recap?.state === 'pending';
  templateSelect.value = current?.recapTemplate ?? defaultRecapTemplate;
  templateSelect.disabled = running || recap?.state === 'pending';
  const template = templateMap.get(templateSelect.value);
  $('recap-template-sections').textContent = template ? `Bagian: ${template.sections.join(', ')}.`
    : 'Bagian: ringkasan, keputusan, tindak lanjut, dan pertanyaan terbuka.';
  $('generate-recap').textContent = recap?.state === 'failed' ? 'Coba lagi' : body ? 'Buat ulang rangkuman' : 'Buat rangkuman';
  $('recap-state').textContent = !current?.ended_at ? 'Rangkuman tersedia setelah rapat selesai.'
    : recap?.state === 'pending' ? 'Menyiapkan rangkuman. Anda bisa kembali ke riwayat.'
    : recap?.state === 'stale' ? 'Rangkuman ini berasal dari versi rapat sebelumnya. Buat ulang untuk memperbaruinya.'
    : recap?.state === 'ready' ? 'Rangkuman tersimpan.' : body ? 'Rangkuman sebelumnya ditampilkan.' : 'Belum ada rangkuman.';
  $('recap-error').textContent = recap?.error ?? '';
  $('recap-body').hidden = !body || !current?.ended_at;
  const showRecapTools = Boolean(current?.ended_at && body);
  $('toggle-evidence').hidden = !showRecapTools;
  $('rate-good').parentElement.hidden = !showRecapTools;
  if (body !== renderedRecap) {
    renderAnswer($('recap-body'), body);
    renderedRecap = body;
    resetEvidence();
  }
  if (!showRecapTools) resetEvidence();
  renderRating();
}

let renderedLiveRecap;
function renderLiveRecap() {
  const live = current?.liveRecap;
  const body = live?.body ?? '';
  $('live-recap').hidden = !current || Boolean(current.ended_at);
  $('live-recap-generate').disabled = running || !current;
  $('live-recap-state').textContent = live?.updated_at
    ? `Diperbarui ${time.format(new Date(live.updated_at))}.` : 'Belum ada ringkasan langsung.';
  $('live-recap-body').hidden = !body;
  if (body !== renderedLiveRecap) {
    renderAnswer($('live-recap-body'), body);
    renderedLiveRecap = body;
  }
}

function show(meeting) {
  current = meeting;
  renderSnapshotState();
  $('answer-preview').hidden = true;
  $('answer-preview').textContent = '';
  if (!meeting) refreshSpeakers();
  evidenceFor = undefined;
  renderRecap();
  renderLiveRecap();
  renderCarryOver(meeting);
  if ($('followup-dialog').open) $('followup-dialog').close();
  captureForMeeting(meeting?.ended_at ? undefined : meeting?.id);
  $('new-meeting').hidden = Boolean(meeting);
  $('history').hidden = Boolean(meeting);
  $('meeting').hidden = !meeting;
  if (!meeting) return;
  $('meeting-title').textContent = meeting.title;
  $('meeting-state').textContent = [meeting.ended_at ? 'Selesai' : 'Rapat aktif',
    ...(meeting.notepad ? ['Catatan'] : []), dates.format(new Date(meeting.started_at))].join(' · ');
  const event = meeting.calendar;
  $('meeting-calendar').hidden = !event;
  $('meeting-calendar').textContent = event
    ? [eventSchedule(event), event.attendees.length ? `Undangan: ${event.attendees.join(', ')}` : ''].filter(Boolean).join(' · ')
    : '';
  $('notes').value = meeting.notes;
  $('transcript').value = meeting.transcript;
  $('meeting-folder').value = meeting.folder ?? '';
  refreshSpeakers();
  $('end').hidden = Boolean(meeting.ended_at);
  $('resume-meeting').hidden = !meeting.ended_at;
  $('share-notes').hidden = !meeting.ended_at;
  $('capture').hidden = Boolean(meeting.ended_at);
  $('overlay').hidden = Boolean(meeting.ended_at);
  $('open-screen').hidden = Boolean(meeting.ended_at);
  $('capture-coding').hidden = Boolean(meeting.ended_at);
  $('question').value = '';
  $('reference').value = '';
  $('project-url').value = '';
  renderReferences(meeting.references);
  renderAnswers(meeting.answers);
}

let folderFilter = '';
async function refreshFolders() {
  const all = await api.folders();
  $('folder-options').replaceChildren(...all.map(folder => new Option(folder.name, folder.name)));
  const filter = $('folder-filter');
  filter.replaceChildren(new Option('Semua folder', ''), new Option('Tanpa folder', 'none'),
    ...all.map(folder => new Option(folder.name, String(folder.id))));
  if (![...filter.options].some(option => option.value === folderFilter)) folderFilter = '';
  filter.value = folderFilter;
}
async function refreshHistory() {
  await refreshFolders();
  const all = await api.list('');
  activeId = all.find(meeting => !meeting.ended_at)?.id;
  document.querySelector('.launcher-start span').textContent = activeId ? 'Lanjutkan rapat' : 'Mulai rapat';
  $('start-notepad').hidden = Boolean(activeId);
  const meetings = await api.list(search, folderFilter);
  $('history-state').textContent = meetings.length ? '' : search ? 'Tidak ada rapat yang cocok.'
    : folderFilter ? 'Tidak ada rapat di folder ini.' : 'Belum ada rapat. Tekan Mulai rapat untuk membuatnya.';
  const groups = new Map();
  for (const meeting of meetings) {
    const started = new Date(meeting.started_at);
    const group = search ? 'Hasil pencarian' : !meeting.ended_at ? 'Sedang berlangsung'
      : day.format(started) === day.format(new Date()) ? 'Hari ini' : day.format(started);
    if (!groups.has(group)) groups.set(group, []);
    const groupItems = groups.get(group);
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    if (meeting.id === current?.id) button.setAttribute('aria-current', 'true');
    const name = document.createElement('span');
    name.textContent = meeting.title;
    const meta = document.createElement('span');
    meta.className = 'history-meta';
    if (meeting.folder) {
      const folder = document.createElement('span');
      folder.className = 'folder-tag';
      folder.textContent = meeting.folder;
      meta.append(folder);
    }
    if (meeting.ended_at) {
      const lastStart = Date.parse(meeting.resumed_at ?? meeting.started_at);
      const seconds = Math.max(0, Math.floor(((meeting.prior_ms ?? 0) + Math.max(0, Date.parse(meeting.ended_at) - lastStart)) / 1_000));
      const duration = document.createElement('span');
      duration.className = 'duration';
      duration.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
      duration.setAttribute('aria-label', `Durasi ${Math.floor(seconds / 60)} menit ${seconds % 60} detik`);
      meta.append(duration);
    }
    const detail = document.createElement('time');
    detail.dateTime = meeting.started_at;
    detail.textContent = search ? dates.format(started) : time.format(started);
    meta.append(detail);
    button.append(name, meta);
    button.addEventListener('click', operation('Membuka rapat…', async () => {
      await save();
      show(await api.get(meeting.id));
      await refreshHistory();
      $('meeting-title').focus();
    }));
    item.append(button);
    groupItems.push(item);
  }
  $('meetings').replaceChildren(...Array.from(groups, ([label, items]) => {
    const group = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = label;
    const list = document.createElement('ul');
    list.append(...items);
    group.append(heading, list);
    return group;
  }));
}

$('folder-filter').addEventListener('change', () => {
  folderFilter = $('folder-filter').value;
  void operation('Menyaring folder…', async () => {
    await save();
    await refreshHistory();
  })();
});
$('meeting-folder').addEventListener('change', () => {
  if (!current) return;
  const id = current.id;
  const name = $('meeting-folder').value;
  void operation('Menyimpan folder…', async () => {
    const folder = await api.setFolder(id, name);
    if (current?.id === id) {
      current.folder = folder;
      $('meeting-folder').value = folder ?? '';
    }
    await refreshHistory();
    status(folder ? `Folder disimpan: ${folder}.` : 'Folder dilepas.');
  })();
});
$('search').addEventListener('submit', operation('Mencari rapat…', async () => {
  await save();
  show(undefined);
  search = $('query').value.trim();
  await refreshHistory();
}));
initHistoryChat(id => operation('Membuka rapat sumber…', async () => {
  await save();
  show(await api.get(id));
  $('meeting-title').focus();
})());
async function openSession(id) {
  $('title').value = '';
  search = $('query').value = '';
  const meeting = await api.get(id);
  show(meeting);
  await refreshHistory();
  window.scrollTo(0, 0);
  $('meeting-title').focus({ preventScroll: true });
  if (!meeting.notepad) await api.openOverlay();
}
$('create').addEventListener('submit', operation('Memulai rapat…', async event => {
  const title = $('title').value.trim();
  await openSession(activeId ?? await api.start(title || `Rapat ${dates.format(new Date())}`, !title, event?.submitter?.id === 'start-notepad'));
}));
$('resume-meeting').addEventListener('click', operation('Melanjutkan rapat…', async () => {
  await save();
  $('capture-state').textContent = '';
  await openSession(await api.resume(current.id));
}));
initCalendar(
  event => operation('Memulai catatan dari kalender…', async () => openSession(await api.startCalendarEvent(event))),
  event => operation('Membuka panggilan…', () => api.joinCalendarEvent(event)),
);
$('new').addEventListener('click', operation('Membuka riwayat rapat…', async () => {
  await save();
  show(undefined);
  await refreshHistory();
  document.querySelector('.launcher-start').focus();
}));
async function stopTranscription() {
  try {
    try { await capture.stop(); }
    finally {
      if (liveSpeechId !== undefined) {
        try { await api.stopSpeech(liveSpeechId); }
        finally {
          const saved = await api.get(liveSpeechId);
          if (current?.id === saved.id) current.transcript = $('transcript').value = saved.transcript;
        }
      }
    }
  } finally {
    liveSpeechId = undefined;
    capture = undefined;
    $('capture-toggle').textContent = 'Mulai transkripsi';
    $('capture-state').textContent = 'Transkripsi berhenti.';
    refreshSpeakers();
  }
  if (captureFailure) throw captureFailure;
}

$('overlay').addEventListener('click', () => {
  void api.openOverlay().catch(error => { $('error').textContent = error.message; });
});

const stopWithFeedback = operation('Menyelesaikan transkripsi…', stopTranscription);
$('system').addEventListener('change', syncControls);
function appendLiveText(id, text) {
  if (current?.id !== id || !text) return;
  current.transcript += (current.transcript ? '\n' : '') + text;
  $('transcript').value = current.transcript;
}
function onCaptureError(error) {
  captureFailure = error;
  if (capture && !running) void stopWithFeedback();
}
api.onLiveSpeech(appendLiveText);
api.onLiveSpeechError((id, text) => { if (liveSpeechId === id) onCaptureError(new Error(text)); });
api.onSpeakerNamesUpdate((id, transcript) => {
  if (current?.id !== id || $('speaker-dialog').open) return;
  current.transcript = transcript;
  $('transcript').value = transcript;
  refreshSpeakers();
  status('Nama pembicara disarankan otomatis.');
});
async function beginTranscription() {
  if (capture) return stopTranscription();
  if ($('transcript').value !== current.transcript) throw new Error('Simpan suntingan transkrip sebelum memulai pengambilan audio.');
  captureFailure = undefined;
  const id = current.id;
  const system = $('system').checked;
  const separate = system && $('separate-speakers').checked;
  const sourcesLabel = [$('microphone').checked ? 'mikrofon' : '', system ? 'audio sistem' : ''].filter(Boolean).join(' + ');
  try {
    capture = await startCapture({
      microphone: $('microphone').checked, system,
      microphoneId: $('microphone-device').value || undefined,
    }, {
      transcribe: (source, pcm) => api.transcribe(id, source, pcm),
      onError: onCaptureError,
      async onReady() {
        liveSpeechId = id;
        return api.startSpeech(id, separate, system, sourcesLabel);
      },
    });
  } catch (error) {
    if (liveSpeechId === id) await api.stopSpeech(id).catch(() => {});
    liveSpeechId = undefined;
    throw error;
  }
  if (captureFailure) return stopTranscription();
  $('capture-toggle').textContent = 'Hentikan transkripsi';
  $('capture-state').textContent = `Merekam (${sourcesLabel}) · Transkripsi aktif.`;
}
$('capture-toggle').addEventListener('click', operation('Menyiapkan audio…', beginTranscription));
let snapshotEnabled = false;
function renderSnapshotState() {
  $('snapshot-state').hidden = !(current && !current.ended_at && snapshotEnabled);
}
void api.screenSnapshotEnabled().then(enabled => {
  snapshotEnabled = Boolean(enabled);
  renderSnapshotState();
}).catch(() => {});
document.addEventListener('sela-snapshot-changed', event => {
  snapshotEnabled = event.detail === true;
  renderSnapshotState();
});

const notesInput = $('notes');
const slashMenu = $('notes-slash');
let slash;
function closeSlash() {
  if (!slash) return;
  slash = undefined;
  slashMenu.hidden = true;
  slashMenu.replaceChildren();
  notesInput.setAttribute('aria-expanded', 'false');
  notesInput.removeAttribute('aria-activedescendant');
}
function renderSlash() {
  if (!slash) return;
  slashMenu.replaceChildren(...slash.options.map((template, index) => {
    const option = document.createElement('li');
    option.id = `notes-slash-${index}`;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(index === slash.index));
    const label = document.createElement('strong');
    label.textContent = template.title;
    const detail = document.createElement('small');
    detail.textContent = template.sections.join(' · ');
    option.append(label, detail);
    option.addEventListener('mousedown', event => {
      event.preventDefault();
      chooseSlash(index);
    });
    return option;
  }));
  slashMenu.hidden = false;
  notesInput.setAttribute('aria-expanded', 'true');
  notesInput.setAttribute('aria-activedescendant', `notes-slash-${slash.index}`);
}
function findSlash() {
  const end = notesInput.selectionStart ?? notesInput.value.length;
  if (end !== notesInput.selectionEnd) return null;
  const before = notesInput.value.slice(0, end);
  const match = /(?:^|\s)\/([\p{L}\p{N}\s-]{0,30})$/u.exec(before);
  if (!match) return null;
  const query = match[1].trim().toLowerCase();
  const options = [...templateMap.values()].filter(template =>
    !query || template.title.toLowerCase().includes(query) || template.id.toLowerCase().includes(query)).slice(0, 8);
  if (!options.length) return null;
  return { start: end - match[1].length - 1, length: match[1].length + 1, options, index: 0 };
}
function updateSlash() {
  const next = findSlash();
  if (!next) return closeSlash();
  slash = next;
  renderSlash();
}
function chooseSlash(index) {
  if (!slash) return;
  const template = slash.options[index];
  if (!template) return;
  const { start, length } = slash;
  const text = template.sections.map(section => `## ${section}\n- `).join('\n');
  notesInput.value = notesInput.value.slice(0, start) + text + notesInput.value.slice(start + length);
  const caret = start + text.length;
  closeSlash();
  notesInput.focus();
  notesInput.setSelectionRange(caret, caret);
}
notesInput.addEventListener('input', updateSlash);
notesInput.addEventListener('click', updateSlash);
notesInput.addEventListener('blur', closeSlash);
notesInput.addEventListener('keydown', event => {
  if (!slash) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    slash.index = (slash.index + step + slash.options.length) % slash.options.length;
    renderSlash();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    chooseSlash(slash.index);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSlash();
  } else if (event.key === 'Tab') {
    closeSlash();
  }
});
$('record').addEventListener('submit', operation('Menyimpan rapat…', async () => {
  await save();
  await refreshHistory();
  status('Rapat tersimpan.');
}));
templateSelect.addEventListener('change', () => {
  const selected = templateSelect.value;
  void operation('Menyimpan templat…', async () => {
    try {
      const { template, recap } = await api.setRecapTemplate(current.id, selected);
      current.recapTemplate = template;
      current.recap = recap;
      status(current.ended_at ? 'Templat disimpan. Buat rangkuman untuk memakainya.' : 'Templat disimpan untuk rangkuman setelah rapat.');
    } finally { renderRecap(); }
  })();
});
const finishMeeting = id => operation('Mengakhiri rapat…', async () => {
  if (capture) {
    try { await stopTranscription(); }
    catch (error) { $('error').textContent = error.message; }
  }
  await save();
  await api.end(id);
  show(await api.get(id));
  await refreshHistory();
  $('meeting-title').focus();
  status('Rapat selesai. Catatan dan transkrip tersimpan.');
});
$('end').addEventListener('click', event => {
  if (current && !current.ended_at) void finishMeeting(current.id)(event);
});
$('generate-recap').addEventListener('click', operation('Menyiapkan rangkuman…', async () => {
  await save();
  await api.generateRecap(current.id);
  current.recap = (await api.get(current.id)).recap;
  renderRecap();
  $('recap-state').focus();
}));
$('toggle-evidence').addEventListener('click', operation('Memuat bukti rangkuman…', async () => {
  if (!current) return;
  if (evidenceOpen) {
    evidenceOpen = false;
    $('recap-evidence').hidden = true;
    $('toggle-evidence').setAttribute('aria-expanded', 'false');
    $('toggle-evidence').textContent = 'Tampilkan bukti';
    return;
  }
  const id = current.id;
  const items = evidenceFor?.id === id ? evidenceFor.items : await api.recapEvidence(id);
  if (!current || current.id !== id) return;
  evidenceFor = { id, items };
  evidenceOpen = true;
  const list = $('recap-evidence-list');
  if (items.length) {
    list.replaceChildren(...items.map(item => {
      const li = document.createElement('li');
      const heading = document.createElement('strong');
      heading.textContent = item.heading;
      const quote = document.createElement('blockquote');
      quote.textContent = item.quote;
      const source = document.createElement('small');
      source.textContent = item.source;
      li.append(heading, quote, source);
      return li;
    }));
  } else {
    const li = document.createElement('li');
    li.textContent = 'Belum ada kutipan transkrip atau catatan yang cocok dengan rangkuman.';
    list.replaceChildren(li);
  }
  $('recap-evidence').hidden = false;
  $('toggle-evidence').setAttribute('aria-expanded', 'true');
  $('toggle-evidence').textContent = 'Sembunyikan bukti';
}));
for (const [id, value] of [['rate-good', 'good'], ['rate-bad', 'bad']]) {
  $(id).addEventListener('click', operation('Menyimpan penilaian…', async () => {
    if (!current?.ended_at) return;
    const next = current.rating === value ? null : value;
    current.rating = await api.rateRecap(current.id, next);
    renderRating();
    status(current.rating === 'good' ? 'Rangkuman ditandai baik.'
      : current.rating === 'bad' ? 'Rangkuman ditandai perlu diperbaiki.' : 'Penilaian rangkuman dihapus.');
  }));
}
async function generateFollowUp() {
  if (!current || followUpBusy) return;
  followUpBusy = true;
  $('followup-generate').disabled = true;
  $('followup-copy').disabled = true;
  $('followup-mailto').disabled = true;
  $('followup-status').textContent = 'Menyusun draf email…';
  $('followup-error').textContent = '';
  try {
    const draft = await api.followUpDraft(current.id, $('followup-tone').value);
    $('followup-subject').value = draft.subject;
    $('followup-body').value = draft.body;
    $('followup-status').textContent = 'Draf siap. Anda bisa mengubah subjek dan isi sebelum menyalin.';
    $('followup-copy').disabled = false;
    $('followup-mailto').disabled = false;
  } catch (error) {
    $('followup-status').textContent = '';
    $('followup-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    followUpBusy = false;
    $('followup-generate').disabled = false;
  }
}
function openFollowUp() {
  if (!current) return;
  $('followup-error').textContent = '';
  $('followup-status').textContent = '';
  $('followup-subject').value = '';
  $('followup-body').value = '';
  $('followup-copy').disabled = true;
  $('followup-mailto').disabled = true;
  if (!$('followup-dialog').open) $('followup-dialog').showModal();
  void generateFollowUp();
}
$('followup-generate').addEventListener('click', () => { void generateFollowUp(); });
$('followup-tone').addEventListener('change', () => {
  if ($('followup-dialog').open) void generateFollowUp();
});
$('followup-copy').addEventListener('click', async () => {
  const subject = $('followup-subject').value.trim();
  const body = $('followup-body').value.trim();
  if (!subject || !body) {
    $('followup-error').textContent = 'Isi subjek dan isi email sebelum menyalin.';
    return;
  }
  try {
    await api.copyText(`Subjek: ${subject}\n\n${body}`);
    $('followup-error').textContent = '';
    $('followup-status').textContent = 'Draf email disalin ke clipboard.';
  } catch (error) {
    $('followup-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
});
$('followup-mailto').addEventListener('click', async () => {
  const subject = $('followup-subject').value.trim();
  const body = $('followup-body').value.trim();
  if (!subject || !body) {
    $('followup-error').textContent = 'Isi subjek dan isi email sebelum membuka aplikasi email.';
    return;
  }
  try {
    await api.openMailto({ subject, body }, $('followup-to').value);
    $('followup-error').textContent = '';
    $('followup-status').textContent = 'Aplikasi email dibuka.';
  } catch (error) {
    $('followup-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
});
api.onRecap((id, recap) => {
  if (current?.id !== id) return;
  current.recap = recap;
  renderRecap();
});
$('live-recap-generate').addEventListener('click', operation('Menyiapkan ringkasan langsung…', async () => {
  await save();
  current.liveRecap = await api.generateLiveRecap(current.id);
  renderLiveRecap();
  status('Ringkasan langsung diperbarui.');
}));
api.onLiveRecap((id, recap) => {
  if (current?.id !== id) return;
  current.liveRecap = recap;
  renderLiveRecap();
});
api.onOverlayEnd(id => {
  if (running) pendingEnd = id;
  else void finishMeeting(id)();
});
$('copy-markdown').addEventListener('click', operation('Menyalin Markdown…', async () => {
  await save();
  await api.copyMarkdown(current.id);
  status('Markdown rapat disalin ke clipboard.');
}));
$('export').addEventListener('click', () => $('export-dialog').showModal());
$('export-form').addEventListener('submit', event => {
  event.preventDefault();
  $('export-dialog').close();
  const format = $('export-format').value;
  void operation('Menyiapkan ekspor…', async () => {
    await save();
    if (await api.export(current.id, format)) status('File rapat disimpan.');
  })();
});
$('share-notes').addEventListener('click', operation('Menyiapkan catatan untuk dibagikan…', async () => {
  await save();
  await openShare(current.id, current.notes, current.recap);
}));
$('references').addEventListener('submit', operation('Membaca file referensi…', async () => {
  const file = $('reference').files[0];
  if (!file || !/\.(txt|md|pdf|docx)$/i.test(file.name) || file.size > 4_000_000) {
    throw new Error('Pilih file TXT, Markdown, PDF, atau DOCX, maksimum 4 MB.');
  }
  renderReferences(await api.addReference(current.id, file.name, await file.arrayBuffer()));
  $('reference').value = '';
  status('File referensi ditambahkan.');
}));
$('projects').addEventListener('submit', operation('Membaca repositori GitHub publik…', async () => {
  renderReferences(await api.addProject(current.id, $('project-url').value));
  $('project-url').value = '';
  status('Cuplikan proyek GitHub ditambahkan ke referensi rapat.');
}));
async function refreshModels() {
  const select = $('model');
  const names = await api.models().catch(error => {
    select.replaceChildren(new Option('Pilih model', ''));
    throw error;
  });
  const previous = select.value;
  select.replaceChildren(new Option('Pilih model', ''), ...names.map(name => new Option(name, name)));
  if (names.includes(previous)) select.value = previous;
  else if (names.length) select.value = names[0];
}
$('model-refresh').addEventListener('click', operation('Memuat model…', async () => {
  await refreshModels();
  status('Model siap dipilih.');
}));
function requestAnswer(prompt) {
  return async event => {
    event.preventDefault();
    if (!current || running || answering) return;
    const { id } = current;
    const smart = prompt === undefined;
    const input = $('question');
    const question = prompt ?? input.value;
    const [model, length, mode, history] = [$('model').value, $('length').value, $('mode').value, $('memory').checked];
    const waiting = 'Menunggu jawaban…';
    const writing = 'Menulis jawaban…';
    const isAnswerStatus = () => [waiting, writing].includes($('status').textContent);
    answering = { id, writing };
    syncControls();
    $('error').textContent = '';
    status(waiting);
    try {
      if (!model) throw new Error('Pilih model di Pengaturan sebelum meminta jawaban.');
      await save();
      const answers = await api.ask(id, question, model, length, mode, history, smart);
      if (current?.id === id) {
        renderAnswers(answers);
        if (smart && input.value === question) input.value = '';
        if (isAnswerStatus()) status('Jawaban disimpan.');
      }
    } catch (error) {
      if (current?.id === id) {
        $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      }
    } finally {
      answering = undefined;
      $('answer-preview').textContent = '';
      $('answer-preview').hidden = true;
      if (isAnswerStatus()) status('');
      syncControls();
      const button = event.submitter ?? (event.type === 'click' ? event.target : undefined);
      if (current?.id === id && button && document.activeElement === document.body) button.focus();
    }
  };
}
$('ask').addEventListener('submit', requestAnswer());
for (const [id, question] of [
  ['recap', 'Ringkas rapat saat ini. Pisahkan poin diskusi, keputusan, dan pertanyaan terbuka.'],
  ['actions', 'Buat daftar tindak lanjut rapat ini. Cantumkan pemilik dan tenggat hanya jika disebut.'],
]) {
  $(id).addEventListener('click', requestAnswer(question));
}
$('follow-up').addEventListener('click', event => {
  event.preventDefault();
  openFollowUp();
});

const micDeviceKey = 'sela-microphone-device';
const autoTranscribeKey = 'sela-auto-transcribe';
async function maybeAutoTranscribe() {
  if (localStorage.getItem(autoTranscribeKey) !== '1') return;
  if (!current || capture || running) return;
  if (!$('microphone').checked && !$('system').checked) {
    status('Transkripsi otomatis dilewati: mikrofon dan audio sistem tidak aktif.');
    return;
  }
  try { await api.openOverlay(); } catch { /* Panel bisa dibuka manual. */ }
  await operation('Menyiapkan audio otomatis…', beginTranscription)();
}
async function refreshMicrophones() {
  const select = $('microphone-device');
  const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
  const inputs = devices.filter(device => device.kind === 'audioinput');
  const saved = localStorage.getItem(micDeviceKey) ?? '';
  select.replaceChildren(new Option('Default sistem', ''),
    ...inputs.map((device, index) => new Option(device.label || `Mikrofon ${index + 1}`, device.deviceId)));
  select.value = [...select.options].some(option => option.value === saved) ? saved : '';
}
$('microphone-device').addEventListener('change', () => {
  if ($('microphone-device').value) localStorage.setItem(micDeviceKey, $('microphone-device').value);
  else localStorage.removeItem(micDeviceKey);
});
navigator.mediaDevices?.addEventListener?.('devicechange', () => { void refreshMicrophones(); });
async function stopClipboardDictation() {
  if (!dictateSession) return;
  const session = dictateSession;
  dictateSession = undefined;
  clearTimeout(dictateTimer);
  dictateTimer = undefined;
  transcribingClipboard = true;
  status('Mentranskripsi dikte…');
  try {
    const pcm = await session.stop();
    if (!pcm.byteLength) throw new Error('Tidak ada audio yang direkam.');
    const text = await api.dictate(pcm);
    if (!text) throw new Error('Tidak ada suara yang dikenali.');
    await api.copyText(text);
    $('error').textContent = '';
    status('Hasil dikte disalin ke clipboard.');
  } catch (error) {
    status('');
    $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    transcribingClipboard = false;
  }
}
async function toggleClipboardDictation() {
  if (dictateSession) {
    await stopClipboardDictation();
    return;
  }
  if (clipboardDictating || transcribingClipboard || running) return;
  clipboardDictating = true;
  try {
    if (current && !current.ended_at) throw new Error('Dikte ke clipboard tidak tersedia saat rapat aktif.');
    $('error').textContent = '';
    const session = await startDictation();
    dictateSession = session;
    status('Mendengarkan… tekan Ctrl+Shift+D lagi untuk berhenti (maksimal 15 detik).');
    dictateTimer = setTimeout(() => { void stopClipboardDictation(); }, 15_000);
  } catch (error) {
    status('');
    $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    clipboardDictating = false;
  }
}
api.onDictateToggle(() => { void toggleClipboardDictation(); });

initTheme($('theme'));
initAnswerOptions($('mode'), $('length'), api);
initSettings(() => { void refreshModels().catch(() => {}); });
void refreshModels().catch(() => {});
void refreshMicrophones();

api.onAnswers((id, answers) => {
  if (current?.id === id) renderAnswers(answers);
});
api.onAnswerProgress((id, text) => {
  if (current?.id !== id || answering?.id !== id) return;
  renderAnswer($('answer-preview'), text);
  $('answer-preview').hidden = false;
  if ($('status').textContent === 'Menunggu jawaban…') status(answering.writing);
});

$('open-screen').addEventListener('click', () => {
  if (current && !current.ended_at) openScreen(current.id);
});
$('capture-coding').addEventListener('click', operation('Mencari tab latihan coding…', async () => {
  if (!current || current.ended_at) return;
  const id = current.id;
  if (await api.captureCoding(id)) status('Konteks tab siap untuk pertanyaan berikutnya.');
  else openScreen(id);
}));
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.repeat || document.querySelector('dialog[open]')) return;
  if (event.shiftKey && event.key === 'Enter') {
    event.preventDefault();
    $('open-screen').click();
  } else if (!event.shiftKey && event.key.toLowerCase() === 'y' && current && !current.ended_at && !running) {
    event.preventDefault();
    $('capture-coding').click();
  }
});
api.onShowActive((id, action) => {
  if (!id) return;
  if (current?.id === id) {
    if (action === 'screen') openScreen(id);
    else if (action === 'auto-call') setTimeout(() => { void maybeAutoTranscribe(); }, 0);
    return;
  }
  void operation('Membuka catatan rapat…', async () => {
    await save();
    show(await api.get(id));
    $('meeting-title').focus();
    if (action === 'screen') openScreen(id);
    else if (action === 'auto-call') setTimeout(() => { void maybeAutoTranscribe(); }, 0);
  })();
});

void operation('Memuat ruang kerja…', async () => {
  await refreshHistory();
})();
