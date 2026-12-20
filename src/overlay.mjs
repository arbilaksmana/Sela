import { latestSystemQuestion } from './auto-answer.mjs';
import { queueAutoQuestion, takeAutoQuestion } from './overlay-queue.mjs';
import { initTheme } from './theme.mjs';
import { initAnswerOptions } from './answer-options.mjs';
import { quickActions } from './quick-actions.mjs';
import { browserCaptureUI } from './browser-capture-ui.mjs';
import { renderAnswer } from './answer-markdown.mjs';
import { formatSources, parseSources } from './answer-sources.mjs';
import { startDictation } from './dictation.mjs';

const $ = id => document.getElementById(id);
const api = window.selaOverlay;
const captureForMeeting = browserCaptureUI(api, error => { $('error').textContent = error.message; });
let meeting;
let busy = false;
let receivedUpdate = false;
let lastSystemQuestion = '';
let nextAuto;
let collapsed = false;
let displayedAnswer = '';
let displayedSources = '';
let dictation;
let dictationTimer;
let transcribingDictation = false;
let overlayUi = { opacity: 72, actions: [], snapshot: false };
function applyOverlayUi(next) {
  if (!next || typeof next !== 'object') return;
  const opacity = Number.isInteger(next.opacity) ? Math.max(30, Math.min(100, next.opacity)) : overlayUi.opacity;
  overlayUi = { opacity, actions: Array.isArray(next.actions) ? next.actions : [], snapshot: next.snapshot === true };
  $('snapshot-state').hidden = !overlayUi.snapshot;
  document.documentElement.style.setProperty('--overlay-opacity', String(opacity / 100));
  const container = $('custom-actions');
  container.replaceChildren(...overlayUi.actions.map(action => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      if (!meeting) return;
      void perform('Menunggu jawaban…', () => ask(meeting.id, action.prompt, true, false))();
    });
    return button;
  }));
  container.hidden = !overlayUi.actions.length;
  for (const button of container.querySelectorAll('button')) button.disabled = !meeting;
}

function resetDictate() {
  clearTimeout(dictationTimer);
  dictationTimer = undefined;
  $('dictate').setAttribute('aria-pressed', 'false');
  $('dictate').setAttribute('aria-label', 'Dikte pertanyaan');
  $('dictate').title = 'Dikte pertanyaan';
}
function cancelDictation() {
  if (!dictation) return;
  const session = dictation;
  dictation = undefined;
  resetDictate();
  if ($('status').textContent.startsWith('Mendengarkan')) $('status').textContent = '';
  void session.stop().catch(() => {});
}
async function stopDictation() {
  if (!dictation) return;
  const session = dictation;
  dictation = undefined;
  resetDictate();
  transcribingDictation = true;
  $('status').textContent = 'Mentranskripsi dikte…';
  try {
    const pcm = await session.stop();
    if (!pcm.byteLength) throw new Error('Tidak ada audio yang direkam.');
    const text = await api.dictate(pcm);
    if (meeting) {
      if (text) {
        const input = $('question');
        const before = input.value.replace(/\s+$/u, '');
        input.value = (before ? `${before} ${text}` : text).slice(0, 4000);
        $('status').textContent = 'Dikte ditambahkan ke pertanyaan.';
        input.focus();
      } else {
        $('status').textContent = 'Tidak ada suara yang dikenali.';
      }
    }
  } catch (error) {
    $('status').textContent = '';
    $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    transcribingDictation = false;
  }
}
async function toggleDictation() {
  if (dictation) {
    await stopDictation();
    return;
  }
  if (busy || transcribingDictation || !meeting) return;
  $('error').textContent = '';
  try {
    const session = await startDictation();
    if (busy || !meeting) {
      await session.stop().catch(() => {});
      return;
    }
    dictation = session;
    $('dictate').setAttribute('aria-pressed', 'true');
    $('dictate').setAttribute('aria-label', 'Berhenti mendikte');
    $('dictate').title = 'Berhenti mendikte';
    $('status').textContent = 'Mendengarkan… klik mikrofon lagi untuk berhenti (maksimal 15 detik).';
    dictationTimer = setTimeout(() => { void stopDictation(); }, 15_000);
  } catch (error) {
    $('status').textContent = '';
    $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
}
$('dictate').addEventListener('click', () => { void toggleDictation(); });

function showAnswer(answer, sources = []) {
  const text = answer || '';
  const sourceText = formatSources(sources);
  if (text === displayedAnswer && sourceText === displayedSources) return;
  displayedAnswer = text;
  displayedSources = sourceText;
  renderAnswer($('answer'), displayedAnswer);
  $('answer-sources').textContent = displayedSources;
  $('answer-sources').hidden = !displayedSources;
  $('answer-area').hidden = !displayedAnswer;
}

function setCollapsed(value, focus = true) {
  collapsed = value;
  $('overlay-card').hidden = value;
  $('hide').setAttribute('aria-expanded', String(!value));
  $('hide').querySelector('span').textContent = value ? 'Tampilkan' : 'Sembunyikan';
  if (focus) {
    if (value || !meeting) $('hide').focus();
    else $('question').focus();
  }
}

function render(next, source) {
  const sameMeeting = meeting?.id === next?.id;
  const changed = sameMeeting && next?.transcript !== meeting?.transcript;
  if (!sameMeeting) {
    cancelDictation();
    lastSystemQuestion = '';
    nextAuto = undefined;
    $('auto').checked = false;
    showAnswer(next?.lastAnswer, next?.lastSources);
    $('question').value = '';
  } else if (!busy && next?.lastAnswer !== meeting?.lastAnswer) {
    showAnswer(next?.lastAnswer, next?.lastSources);
  }
  meeting = next;
  captureForMeeting(next?.id);
  $('title').textContent = next?.title ?? 'Tidak ada rapat aktif';
  $('live').hidden = !next;
  $('stop').hidden = !next;
  $('empty').hidden = Boolean(next);
  for (const button of $('custom-actions').querySelectorAll('button')) button.disabled = !next;
  if (!next) {
    $('empty').textContent = 'Tidak ada rapat aktif.';
    return;
  }
  const lines = $('lines');
  if (!sameMeeting || changed) {
    lines.textContent = next.transcript || 'Transkrip belum tersedia.';
    if ($('transcript-details').open) lines.scrollTop = lines.scrollHeight;
  }
  if (changed && source === 'Sistem' && $('auto').checked) {
    const question = latestSystemQuestion(next.transcript, source, lastSystemQuestion);
    if (question) nextAuto = queueAutoQuestion(nextAuto, next.id, question, performance.now());
    maybeAutoAnswer();
    if (question && nextAuto) $('status').textContent = 'Menunggu jawaban sebelumnya selesai…';
  }
}

function maybeAutoAnswer() {
  if (busy || !nextAuto || !$('auto').checked || !$('model').value) return;
  const auto = takeAutoQuestion(nextAuto, meeting?.id, performance.now());
  nextAuto = undefined;
  if (!auto) return;
  lastSystemQuestion = auto.question;
  void perform('Memeriksa untuk siapa pertanyaan ditujukan…', () => ask(auto.id, auto.question, false))();
}

$('auto').addEventListener('change', () => { if (!$('auto').checked) nextAuto = undefined; });

function perform(message, fn) {
  return async event => {
    event?.preventDefault();
    if (busy) return;
    busy = true;
    const buttons = document.querySelectorAll('#quick-actions button, #custom-actions button, #ask button[type="submit"], #dictate');
    for (const button of buttons) button.disabled = true;
    $('status').textContent = message;
    $('error').textContent = '';
    try {
      await fn();
      if ($('status').textContent === message) $('status').textContent = '';
    } catch (error) {
      $('error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      $('status').textContent = '';
    } finally {
      for (const button of buttons) button.disabled = false;
      busy = false;
      const button = event?.submitter ?? event?.target;
      if (button && document.activeElement === document.body && !button.closest('[hidden]')) button.focus();
      maybeAutoAnswer();
    }
  };
}

$('hide').addEventListener('click', () => setCollapsed(!collapsed));
$('stop').addEventListener('click', async () => {
  try { if (meeting) await api.end(meeting.id); }
  catch (error) {
    setCollapsed(false, false);
    $('error').textContent = error.message;
  }
});
for (const [id, action] of [['workspace', api.workspace], ['models', api.settings], ['screen', api.screen]]) {
  $(id).addEventListener('click', async () => {
    setCollapsed(true, false);
    try { await action(); }
    catch (error) { setCollapsed(false, false); $('error').textContent = error.message; }
  });
}
$('capture-coding').addEventListener('click', perform('Mencari tab latihan coding…', async () => {
  if (await api.captureCoding()) $('status').textContent = 'Konteks tab siap untuk pertanyaan berikutnya.';
}));
async function loadModels() {
  const models = await api.models().catch(() => []);
  const previous = $('model').value;
  $('model').replaceChildren(new Option(models.length ? 'Pilih model' : 'Atur model', ''), ...models.map(model => new Option(model, model)));
  if (models.includes(previous)) $('model').value = previous;
  else if (models.length) $('model').value = models[0];
}
void loadModels();
api.onModels(() => { void loadModels(); });

async function ask(id, question, manual = true, smart = true) {
  const model = $('model').value;
  if (!model) throw new Error('Buka pengaturan model sebelum meminta jawaban.');
  const previous = displayedAnswer;
  const previousSources = parseSources(meeting?.lastSources);
  let result;
  try {
    const request = manual ? api.ask : api.autoAsk;
    result = await request(id, question, model, $('length').value, $('mode').value, smart);
  } catch (error) {
    if (meeting?.id === id) showAnswer(previous, previousSources);
    throw error;
  }
  if (meeting?.id !== id) return;
  if (!result) return;
  showAnswer(result.answer, result.sources);
  $('status').textContent = 'Jawaban tersimpan di riwayat rapat.';
}
$('ask').addEventListener('submit', perform('Menunggu jawaban…', async () => {
  const input = $('question').value;
  await ask(meeting.id, input);
  if ($('question').value === input) $('question').value = '';
}));
for (const [id, prompt] of quickActions) {
  $(id).addEventListener('click', perform('Menunggu jawaban…', () => {
    if (id === 'suggest') lastSystemQuestion = latestSystemQuestion(meeting.transcript, 'Sistem', '') || lastSystemQuestion;
    return ask(meeting.id, prompt, true, id === 'suggest');
  }));
}

initTheme();
initAnswerOptions($('mode'), $('length'), api);
new ResizeObserver(([entry]) => {
  const height = Math.ceil(entry.borderBoxSize[0].blockSize);
  void api.resize(height, collapsed).catch(() => {});
}).observe(document.querySelector('.overlay'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !collapsed) {
    event.preventDefault();
    setCollapsed(true);
  } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.repeat && event.key === 'Enter' && !collapsed && meeting) {
    event.preventDefault();
    if (event.shiftKey) $('screen').click();
    else $('ask').requestSubmit();
  } else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.repeat &&
      event.key.toLowerCase() === 'y' && !collapsed && meeting) {
    event.preventDefault();
    $('capture-coding').click();
  }
});
api.onExpand(() => setCollapsed(false));
api.onCollapse(() => setCollapsed(true, false));
api.onToggle(() => setCollapsed(!collapsed));
api.onAnswerProgress((id, text) => {
  if (meeting?.id !== id) return;
  showAnswer(text);
  const status = $('status');
  if (status.textContent !== 'Menulis jawaban…') status.textContent = 'Menulis jawaban…';
});
 api.onUpdate((next, source) => { receivedUpdate = true; render(next, source); });
 api.onUi(state => applyOverlayUi(state));
 void api.ui().then(applyOverlayUi).catch(() => {});
api.onRecording(label => {
  $('recording-state').hidden = !label;
  $('recording-state').textContent = label ? `Merekam (${label})` : '';
});
api.onLiveSpeechError((id, text) => {
  if (meeting?.id !== id) return;
  $('error').textContent = text;
  $('status').textContent = 'Transkripsi audio terhenti.';
  if (collapsed) setCollapsed(false, false);
});
api.state().then(next => { if (!receivedUpdate) render(next); }).catch(error => {
  $('title').textContent = 'Panel tidak dapat dibuka';
  $('error').textContent = error.message;
});
