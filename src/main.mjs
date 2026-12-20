import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Notification, safeStorage, screen, shell } from 'electron';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askMeeting, autoReply } from './assistant.mjs';
import { webSearch } from './web-search.mjs';
import { meetingMarkdown, openMeetings } from './meetings.mjs';
import { exportFormats, meetingPdf, renderMeetingExport } from './meeting-export.mjs';
import { transcribeChunk } from './speech.mjs';
import { projectBrief } from './projects.mjs';
import { extractReference } from './documents.mjs';
import { providerModels, providerSettings } from './provider-settings.mjs';
import { modelConfig, withModel } from './cloud.mjs';
import { openProfile, parseMatchScore, preparationQuestion } from './profile.mjs';
import { createPhoneMirror } from './phone-mirror.mjs';
import { quickActions } from './quick-actions.mjs';
import { maxCalendarSize, openCalendar } from './calendar.mjs';
import { reminderPlan } from './calendar-reminders.mjs';
import { calendarFeed } from './calendar-feed.mjs';
import { googleCalendar, googleDesktopClient } from './google-calendar.mjs';
import { outlookCalendar } from './outlook-calendar.mjs';
import { captureQueue, createBrowserCompanion } from './browser-companion.mjs';
import { screenContext } from './screen-context.mjs';
import { noteConnectors } from './note-connectors.mjs';
import { liveSpeech } from './live-speech.mjs';
import { claimAutoAnswer, isCurrentAudioQuestion, rememberAudioQuestion } from './auto-answer.mjs';
import { openModes } from './mode-store.mjs';
import { companySearch, companySource } from './company.mjs';
import { recapQueue, summarizeLiveMeeting } from './meeting-recap.mjs';
import { createLiveRecapScheduler } from './live-recap-scheduler.mjs';
import { answerHistory } from './history-answer.mjs';
import { historyEmbeddings, searchLibrary } from './history-embeddings.mjs';
import { numberSpeakers } from './speaker-labels.mjs';
import { applySpeakerNames, suggestSpeakerNames } from './speaker-naming.mjs';
import { screenOcr } from './screen-ocr.mjs';
import { defaultShortcuts, meetingShortcuts } from './shortcuts.mjs';
import { followUpDraft, mailtoUrl } from './follow-up.mjs';
import { mcpServer } from './mcp-server.mjs';
import { resolveSlashMode } from './skill-import.mjs';
import { detectActiveCall } from './call-detect.mjs';
import { createScreenSnapshots } from './screen-snapshots.mjs';

const page = new URL('./index.html', import.meta.url);
const overlayPage = new URL('./overlay.html', import.meta.url);
const notepadPage = new URL('./notepad.html', import.meta.url);
const preload = fileURLToPath(new URL('./preload.cjs', import.meta.url));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(openApp).catch(error => {
    dialog.showErrorBox('Sela tidak dapat dibuka', error.message);
    app.quit();
  });
}

async function openApp() {
  const directory = join(app.getPath('userData'), 'local');
  await mkdir(directory, { recursive: true });
  const meetings = openMeetings(join(directory, 'meetings.sqlite'));
  const profile = openProfile(join(directory, 'profile.sqlite'));
  const modes = openModes(join(directory, 'modes.sqlite'));
  const providers = providerSettings(join(directory, 'providers.json'), safeStorage);
  if (meetings.embedConfig()) {
    try { if (!(await providers.embedding())) meetings.configureEmbeddings(null); }
    catch { meetings.configureEmbeddings(null); }
  }
  const recaps = recapQueue(meetings, providers.llm, publishRecap);
  const embeddings = historyEmbeddings(meetings, state => {
    if (!win.isDestroyed()) win.webContents.send('sela:history-index-update', state);
  }, fetch, async () => (await providers.embedding())?.key ?? '');
  const mirror = createPhoneMirror({
    state: meetings.active,
    action: mirrorAction,
    history: {
      list: () => {
        const active = meetings.active()?.id;
        return meetings.list('', '').filter(row => row.ended_at && row.id !== active).slice(0, 50).map(row => ({
          id: row.id, title: row.title, started_at: row.started_at, ended_at: row.ended_at,
        }));
      },
      get: id => {
        try {
          const active = meetings.active()?.id;
          const meeting = meetings.get(id);
          if (!meeting.ended_at || meeting.id === active) return null;
          return {
            id: meeting.id, title: meeting.title, started_at: meeting.started_at, ended_at: meeting.ended_at,
            notes: meeting.notes, transcript: meeting.transcript,
            recap: meeting.recap?.state === 'ready' ? meeting.recap.body : '',
            answers: meeting.answers.map(answer => ({ question: answer.question, answer: answer.answer })),
          };
        } catch { return null; }
      },
    },
  });
  const google = googleCalendar(join(directory, 'calendar-google.bin'), safeStorage, url => shell.openExternal(url));
  const outlook = outlookCalendar(join(directory, 'calendar-outlook.bin'), safeStorage, url => shell.openExternal(url));
  const feed = calendarFeed(join(directory, 'calendar-feed.bin'), safeStorage, maxCalendarSize);
  const calendar = openCalendar(join(directory, 'calendar.ics'), google, feed, outlook);
  const browserCapture = captureQueue();
  const screenCapture = screenContext(options => desktopCapturer.getSources(options));
  const snapshots = createScreenSnapshots({
    capture: async () => {
      const primary = screen.getPrimaryDisplay();
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1280, height: 720 } });
      const source = sources.find(item => item.id === `screen:${primary.id}:0`) ?? sources[0];
      if (!source || source.thumbnail.isEmpty()) return undefined;
      return `data:image/jpeg;base64,${source.thumbnail.toJPEG(80).toString('base64')}`;
    },
  });
  const ocr = screenOcr();
  const connector = noteConnectors(join(directory, 'notes-connector.json'), safeStorage);
  const mcp = mcpServer({ meetings, path: join(directory, 'mcp.json') });
  void mcp.start().catch(error => console.error('MCP server tidak dapat dimulai:', error.message));
  const companion = createBrowserCompanion({
    active: meetings.active,
    attach(id, value) {
      browserCapture.attach(id, value);
      publishCapture(id);
    },
    onPair: () => { if (!win.isDestroyed()) win.webContents.send('sela:browser-paired'); },
    onStatus: state => {
      if (!state.connected && !win.isDestroyed()) revokeBrowserCapture();
      if (!win.isDestroyed()) win.webContents.send('sela:browser-status-update', state);
    },
  });
  const shortcuts = meetingShortcuts(globalShortcut, meetings.shortcuts() ?? defaultShortcuts, meetings.setShortcuts, {
    overlay: toggleOverlay,
    capture: () => { void captureWithFallback().catch(() => {}); },
  });
  let liveAudio;
  let lastAuto;
  let audioQuestion;
  let liveRecaps;
  let notepadWin;
  let callPending;
  let callAutoStartedId;
  let callAbsentSince;
  let callPolling = false;
  let lastActivity = Date.now();
  const autoEndTimer = setInterval(() => {
    const active = meetings.active();
    if (!active || !liveAudio || !meetings.autoEndEnabled()) return;
    if (Date.now() - lastActivity < 15 * 60_000) return;
    void endMeeting(active.id).catch(error => console.error('Akhiri rapat otomatis gagal:', error.message));
  }, 60_000);
  autoEndTimer.unref?.();
  async function startDetectedCall(pending) {
    if (callPending !== pending) return;
    clearTimeout(pending.timer);
    callPending = undefined;
    if (meetings.active()) return;
    const id = start(`Rapat ${pending.call.label}`, undefined, false);
    callAutoStartedId = id;
    callAbsentSince = undefined;
    try { await openOverlay(true); } catch { showWorkspace(); }
    if (!win.isDestroyed()) win.webContents.send('sela:show-active', id, 'auto-call');
  }
  function handleDetectedCall(call) {
    const active = meetings.active();
    if (active) {
      if (callPending) { clearTimeout(callPending.timer); callPending = undefined; }
      if (callAutoStartedId === active.id) {
        if (call) callAbsentSince = undefined;
        else if (!callAbsentSince) callAbsentSince = Date.now();
        else if (Date.now() - callAbsentSince >= 30_000) {
          const id = active.id;
          callAutoStartedId = undefined;
          callAbsentSince = undefined;
          void endMeeting(id).catch(error => console.error('Akhiri rapat otomatis gagal:', error.message));
        }
      }
      return;
    }
    callAutoStartedId = undefined;
    callAbsentSince = undefined;
    if (!call) {
      if (callPending) { clearTimeout(callPending.timer); callPending = undefined; }
      return;
    }
    if (callPending) return;
    const pending = { call, timer: undefined };
    callPending = pending;
    try {
      const note = new Notification({
        title: `Rapat ${call.label} terdeteksi`,
        body: 'Sela mulai mencatat dalam 10 detik. Klik untuk mulai sekarang.',
      });
      note.on('click', () => { void startDetectedCall(pending); });
      note.show();
    } catch { /* Notification may be unavailable. */ }
    pending.timer = setTimeout(() => { void startDetectedCall(pending).catch(() => {}); }, 10_000);
  }
  const callTimer = setInterval(() => {
    if (callPolling || !meetings.callDetectEnabled()) return;
    callPolling = true;
    void detectActiveCall().then(handleDetectedCall).catch(() => {}).finally(() => { callPolling = false; });
  }, 6_000);
  callTimer.unref?.();
  app.once('will-quit', () => {
    liveRecaps?.clear();
    clearInterval(autoEndTimer);
    clearInterval(callTimer);
    if (callPending) clearTimeout(callPending.timer);
    shortcuts.deactivate();
    globalShortcut.unregister('CommandOrControl+Shift+D');
    globalShortcut.unregister('CommandOrControl+Shift+N');
    snapshots.stop();
    void mirror.stop();
    void companion.stop();
    void mcp.stop();
    google.close();
    outlook.close();
    ocr.cancel();
    if (liveAudio?.stream) void liveAudio.stream.stop().catch(() => {});
    liveAudio = undefined;
    recaps.close();
    embeddings.close();
    meetings.close();
    profile.close();
    modes.close();
  });
  const win = new BrowserWindow({
    title: 'Sela', width: 1150, height: 800, minWidth: 380, minHeight: 520,
    show: false, backgroundColor: '#f4f5f9',
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  liveRecaps = createLiveRecapScheduler({
    meetings,
    provider: providers.llm,
    summarize: (meeting, config, template) => summarizeLiveMeeting(meeting, config, AbortSignal.timeout(90_000), undefined, template),
    publish: (id, recap) => { if (!win.isDestroyed()) win.webContents.send('sela:live-recap-update', id, recap); },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  let overlay;
  const session = win.webContents.session;
  const allowedRequest = (contents, details) =>
    contents === win.webContents && details.isMainFrame && details.requestingUrl === page.href;
  const allowedOverlay = (contents, details) =>
    Boolean(overlay) && !overlay.isDestroyed() && contents === overlay.webContents &&
    details.isMainFrame && details.requestingUrl === overlayPage.href;
  session.setPermissionCheckHandler((contents, permission, _origin, details) => {
    const main = allowedRequest(contents, details);
    const panel = allowedOverlay(contents, details);
    if (permission === 'media' && details.mediaType === 'audio') return main || panel;
    return main && permission === 'display-capture' && process.platform === 'win32';
  });
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    const main = allowedRequest(contents, details);
    const panel = allowedOverlay(contents, details);
    const audio = permission === 'media' && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio';
    callback((audio && (main || panel)) || (main && permission === 'display-capture' && process.platform === 'win32'));
  });
  session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!request.userGesture || !request.audioRequested ||
        request.frame !== win.webContents.mainFrame || request.frame?.url !== page.href) {
      callback(null);
      return;
    }
    try {
      const screens = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })).slice(0, 6);
      if (!screens.length) { callback(null); return; }
      const answer = await dialog.showMessageBox(win, {
        type: 'question', title: 'Izin audio sistem',
        message: 'Pilih layar untuk mengambil audio sistem.',
        detail: 'Sela memproses audio dari perangkat keluaran ini. Gambar layar tidak disimpan atau dikirim.',
        buttons: [...screens.map((screen, index) => `Layar ${index + 1}: ${screen.name}`), 'Batal'],
        defaultId: screens.length, cancelId: screens.length,
      });
      const screen = screens[answer.response];
      callback(screen ? { video: screen, audio: 'loopback' } : null);
    } catch {
      callback(null);
    }
  });
  function showWorkspace() {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  app.on('second-instance', showWorkspace);
  app.on('window-all-closed', () => app.quit());
  let overlayCollapsed = false;
  function notepadState() {
    const active = meetings.active();
    if (!active) return null;
    const meeting = meetings.get(active.id);
    return { id: meeting.id, title: meeting.title, notes: meeting.notes, state: meeting.ended_at ? 'ended' : 'active' };
  }
  function publishNotepad() {
    if (notepadWin && !notepadWin.isDestroyed() && notepadWin.webContents.mainFrame?.url === notepadPage.href) {
      notepadWin.webContents.send('sela:notepad-update', notepadState());
    }
  }
  async function openNotepad() {
    if (notepadWin && !notepadWin.isDestroyed()) {
      if (!notepadWin.isVisible()) notepadWin.showInactive();
      return;
    }
    const { workArea } = screen.getDisplayMatching(win.getBounds());
    const width = Math.min(430, workArea.width - 24);
    const height = Math.min(560, workArea.height - 48);
    const pad = new BrowserWindow({
      title: 'Sela Notepad', width, height,
      x: workArea.x + workArea.width - width - 12, y: workArea.y + 48,
      minWidth: 280, minHeight: 320, alwaysOnTop: true, show: false,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    notepadWin = pad;
    pad.removeMenu();
    pad.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    pad.webContents.on('will-navigate', event => event.preventDefault());
    pad.once('closed', () => { if (notepadWin === pad) notepadWin = undefined; });
    try {
      await pad.loadURL(notepadPage.href);
    } catch (error) {
      if (!pad.isDestroyed()) pad.close();
      throw error;
    }
    if (!pad.isDestroyed()) pad.showInactive();
  }
  function toggleNotepad() {
    if (notepadWin && !notepadWin.isDestroyed() && notepadWin.isVisible()) notepadWin.hide();
    else void openNotepad().catch(error => console.error('Notepad tidak dapat dibuka:', error.message));
  }
  function publishOverlay(source) {
    if (overlay && !overlay.isDestroyed() && overlay.webContents.mainFrame?.url === overlayPage.href) {
      overlay.webContents.send('sela:overlay-update', meetings.active(), source);
    }
    publishNotepad();
  }
  function publishRecording(label) {
    if (overlay && !overlay.isDestroyed() && overlay.webContents.mainFrame?.url === overlayPage.href) {
      overlay.webContents.send('sela:overlay-recording', label ?? '');
    }
  }
  function publishCapture(id) {
    const meta = browserCapture.describe(id);
    if (!win.isDestroyed()) win.webContents.send('sela:capture-update', id, meta);
    if (overlay && !overlay.isDestroyed() && overlay.webContents.mainFrame?.url === overlayPage.href) {
      overlay.webContents.send('sela:capture-update', id, meta);
    }
  }
  function publishRecap(id, recap) {
    embeddings.start();
    if (!win.isDestroyed()) win.webContents.send('sela:recap-update', id, recap);
  }
  function processRecaps() {
    void recaps.run().catch(error => console.error('Rangkuman tidak dapat diproses:', error.message));
  }
  handle('live-recap-generate', id => liveRecaps.run(id, false));
  function clearCapture(id) {
    browserCapture.clear(id);
    publishCapture(id);
  }
  function focusOverlay() {
    if (!overlay || overlay.isDestroyed()) return;
    overlay.show();
    overlay.webContents.send('sela:overlay-expand');
  }
  function toggleOverlay() {
    if (!meetings.active()) return;
    if (overlay?.isVisible()) {
      if (overlayCollapsed) overlay.focus();
      overlay.webContents.send('sela:overlay-toggle');
    } else void openOverlay(true).catch(() => showWorkspace());
  }
  win.on('closed', () => {
    if (overlay && !overlay.isDestroyed()) overlay.close();
    if (notepadWin && !notepadWin.isDestroyed()) notepadWin.close();
  });

  function handle(name, fn, surface = 'workspace') {
    ipcMain.handle(`sela:${name}`, (event, ...args) => {
      const expected = surface === 'overlay' ? overlay : surface === 'notepad' ? notepadWin : win;
      const url = surface === 'overlay' ? overlayPage.href : surface === 'notepad' ? notepadPage.href : page.href;
      if (!expected || expected.isDestroyed() || event.sender !== expected.webContents ||
          event.senderFrame !== expected.webContents.mainFrame || event.senderFrame.url !== url) {
        throw new Error('Permintaan tidak diizinkan.');
      }
      return fn(...args);
    });
  }
  handle('list', (query, folder) => searchLibrary(meetings, embeddings, query, folder));
  handle('get', meetings.get);
  function start(title, event, notepad) {
    const id = meetings.start(title, event, notepad);
    lastActivity = Date.now();
    shortcuts.activate();
    if (meetings.screenSnapshotEnabled()) snapshots.start(id);
    publishNotepad();
    publishOverlayUi();
    return id;
  }
  handle('start', (title, matchCalendar, notepad) => {
    const event = matchCalendar === true ? calendar.matchNow() : undefined;
    return start(event?.title ?? title, event, notepad === true);
  });
  handle('resume', id => {
    meetings.resume(id);
    liveRecaps?.forget(id);
    if (lastAuto?.id === id) lastAuto = undefined;
    if (audioQuestion?.id === id) audioQuestion = undefined;
    shortcuts.activate();
    embeddings.start();
    if (meetings.screenSnapshotEnabled()) snapshots.start(id);
    publishNotepad();
    publishOverlayUi();
    return id;
  });
  async function selectCalendarFile(title, filter, limit) {
    const result = await dialog.showOpenDialog(win, { title, properties: ['openFile'], filters: [filter] });
    if (result.canceled) return;
    const file = await open(result.filePaths[0], 'r');
    try {
      const bytes = Buffer.alloc(limit + 1);
      const { bytesRead } = await file.read(bytes);
      if (bytesRead > limit) throw new Error('File kalender melebihi batas ukuran.');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
    } finally { await file.close(); }
  }
  const calendarTimers = new Map();
  function scheduleCalendarReminders(view) {
    for (const timer of calendarTimers.values()) clearTimeout(timer);
    calendarTimers.clear();
    if (!meetings.calendarRemindersEnabled()) return;
    for (const item of reminderPlan(view?.events)) {
      const timer = setTimeout(() => {
        calendarTimers.delete(item.id);
        if (!meetings.calendarRemindersEnabled()) return;
        const notification = new Notification({
          title: 'Rapat segera dimulai',
          body: `${item.title} · ${new Intl.DateTimeFormat('id-ID', { timeStyle: 'short' }).format(new Date(item.start))}`,
        });
        notification.on('click', showWorkspace);
        notification.show();
      }, item.at - Date.now());
      timer.unref?.();
      calendarTimers.set(item.id, timer);
    }
  }
  const withReminderSchedule = task => async (...args) => {
    const view = await task(...args);
    if (view && Array.isArray(view.events)) scheduleCalendarReminders(view);
    return view;
  };
  handle('calendar', withReminderSchedule(force => calendar.refresh(force === true)));
  handle('calendar-import', withReminderSchedule(async () => {
    const data = await selectCalendarFile('Impor kalender', { name: 'iCalendar', extensions: ['ics'] }, maxCalendarSize);
    if (data !== undefined) return calendar.import(data);
  }));
  handle('calendar-google', withReminderSchedule(async () => {
    const data = await selectCalendarFile('Pilih klien Google OAuth Desktop', { name: 'Google OAuth', extensions: ['json'] }, 32_000);
    if (data === undefined) return;
    let config;
    try { config = JSON.parse(data); }
    catch { throw new Error('File Google OAuth tidak valid.'); }
    return calendar.connect(googleDesktopClient(config));
  }));
  handle('calendar-cancel-google', google.cancel);
  handle('calendar-disconnect', withReminderSchedule(calendar.disconnect));
  handle('calendar-outlook', withReminderSchedule(calendar.connectOutlook));
  handle('calendar-cancel-outlook', outlook.cancel);
  handle('calendar-disconnect-outlook', withReminderSchedule(calendar.disconnectOutlook));
  handle('calendar-subscribe', withReminderSchedule(calendar.subscribe));
  handle('calendar-unsubscribe', withReminderSchedule(calendar.unsubscribe));
  handle('calendar-remove', withReminderSchedule(calendar.remove));
  handle('calendar-join', id => {
    const { join } = calendar.get(id);
    if (!join) throw new Error('Acara tidak memiliki tautan panggilan yang didukung.');
    return shell.openExternal(join);
  });
  handle('calendar-start', id => {
    const event = calendar.get(id);
    return start(event.title, event);
  });
  handle('save', (id, notes, transcript) => {
    lastActivity = Date.now();
    meetings.save(id, notes, liveAudio?.id === id ? meetings.get(id).transcript : transcript);
    embeddings.start();
    publishOverlay();
    liveRecaps?.schedule(id);
    return meetings.recap(id);
  });
  handle('recap-setting', meetings.recapEnabled);
  handle('recap-enable', meetings.setRecapEnabled);
  handle('live-recap-setting', meetings.liveRecapEnabled);
  handle('live-recap-enable', meetings.setLiveRecapEnabled);
  handle('web-search-setting', meetings.webSearchEnabled);
  handle('web-search-enable', meetings.setWebSearchEnabled);
  handle('auto-speaker-setting', meetings.autoSpeakerNamesEnabled);
  handle('auto-speaker-enable', meetings.setAutoSpeakerNamesEnabled);
  handle('auto-end-setting', meetings.autoEndEnabled);
  handle('auto-end-enable', meetings.setAutoEndEnabled);
  handle('call-detect-setting', meetings.callDetectEnabled);
  handle('call-detect-enable', enabled => {
    const value = meetings.setCallDetectEnabled(enabled);
    if (!value && callPending) { clearTimeout(callPending.timer); callPending = undefined; }
    return value;
  });
  handle('screen-snapshot-setting', meetings.screenSnapshotEnabled);
  if (process.env.SELA_SMOKE) {
    handle('smoke-auto-call', id => {
      if (!meetings.isActive(id)) throw new Error('Rapat uji tidak aktif.');
      win.webContents.send('sela:show-active', id, 'auto-call');
      return true;
    });
  }
  handle('screen-snapshot-enable', enabled => {
    const value = meetings.setScreenSnapshotEnabled(enabled);
    const active = meetings.active();
    if (value && active) snapshots.start(active.id);
    if (!value) snapshots.stop();
    publishOverlayUi();
    return value;
  });
  handle('calendar-reminders-setting', meetings.calendarRemindersEnabled);
  handle('calendar-reminders-enable', async enabled => {
    const value = meetings.setCalendarRemindersEnabled(enabled);
    if (value) {
      try { scheduleCalendarReminders(await calendar.refresh(false)); }
      catch { scheduleCalendarReminders({ events: [] }); }
    } else scheduleCalendarReminders({ events: [] });
    return value;
  });
  handle('recap-templates', meetings.customTemplates);
  function publishTemplates() {
    if (!win.isDestroyed()) win.webContents.send('sela:templates-update');
  }
  handle('recap-template-add', input => {
    const template = meetings.addCustomTemplate(input);
    publishTemplates();
    return template;
  });
  handle('recap-template-remove', id => {
    const result = meetings.removeCustomTemplate(id);
    publishTemplates();
    return result;
  });
  handle('folders', meetings.folders);
  handle('meeting-folder', meetings.setFolder);
  handle('overlay-protection', meetings.overlayProtection);
  handle('overlay-protection-enable', enabled => {
    const value = meetings.setOverlayProtection(enabled);
    if (overlay && !overlay.isDestroyed()) overlay.setContentProtection(value);
    return value;
  });
  handle('recap-template', (id, template) => {
    const result = meetings.setRecapTemplate(id, template);
    embeddings.start();
    return result;
  });
  handle('recap-generate', id => {
    const recap = meetings.queueRecap(id);
    processRecaps();
    return recap;
  });
  handle('recap-rate', (id, rating) => meetings.rateRecap(id, rating));
  handle('recap-evidence', meetings.recapEvidence);
  handle('follow-up-draft', async (id, tone) => {
    const meeting = meetings.get(id);
    const config = await providers.llm();
    return followUpDraft(meeting, config, tone, AbortSignal.timeout(60_000));
  });
  handle('copy-text', text => {
    if (typeof text !== 'string' || text.length > 50_000) throw new Error('Teks tidak valid untuk disalin.');
    clipboard.writeText(text);
    return true;
  });
  handle('open-mailto', (draft, to) => {
    const url = mailtoUrl(draft, to);
    if (url.length > 8_000) throw new Error('Draf email terlalu panjang untuk dibuka di aplikasi email.');
    return shell.openExternal(url);
  });
  function publishOverlayUi() {
    if (overlay && !overlay.isDestroyed() && overlay.webContents.mainFrame?.url === overlayPage.href) {
      overlay.webContents.send('sela:overlay-ui-update', {
        opacity: meetings.overlayOpacity(), actions: meetings.overlayActions(),
        snapshot: meetings.screenSnapshotEnabled() && Boolean(meetings.active()),
      });
    }
  }
  handle('overlay-opacity', meetings.overlayOpacity);
  handle('overlay-opacity-set', value => {
    const opacity = meetings.setOverlayOpacity(value);
    publishOverlayUi();
    return opacity;
  });
  handle('overlay-actions', meetings.overlayActions);
  handle('overlay-action-add', (label, prompt) => {
    const action = meetings.addOverlayAction(label, prompt);
    publishOverlayUi();
    return action;
  });
  handle('overlay-action-remove', id => {
    const actions = meetings.removeOverlayAction(id);
    publishOverlayUi();
    return actions;
  });
  async function endMeeting(id) {
    if (liveAudio?.id === id) await stopLive(id, false).catch(() => {});
    meetings.end(id);
    lastActivity = Date.now();
    liveRecaps?.clear();
    liveRecaps?.forget(id);
    if (lastAuto?.id === id) lastAuto = undefined;
    if (audioQuestion?.id === id) audioQuestion = undefined;
    screenCapture.clear();
    snapshots.stop(id);
    ocr.cancel();
    clearCapture(id);
    if (!meetings.active()) {
      shortcuts.deactivate();
      overlay?.close();
      showWorkspace();
    }
    processRecaps();
    embeddings.start();
    publishNotepad();
    publishOverlayUi();
  }
  handle('end', endMeeting);
  async function autoNameSpeakers(id) {
    const meeting = meetings.get(id);
    const transcript = meeting.transcript;
    const config = await providers.llm();
    const suggestions = await suggestSpeakerNames({
      transcript, attendees: meeting.calendar?.attendees ?? [], title: meeting.title, config,
      signal: AbortSignal.timeout(30_000),
    });
    const result = applySpeakerNames(transcript, suggestions);
    if (!result.applied.length) return [];
    const latest = meetings.get(id);
    if (latest.transcript !== transcript) return [];
    meetings.save(id, latest.notes, result.transcript);
    if (!win.isDestroyed()) win.webContents.send('sela:speaker-names-update', id, result.transcript);
    publishOverlay();
    return result.applied;
  }
  async function stopLive(id, autoName = true) {
    if (!liveAudio || liveAudio.id !== id) return;
    const audio = liveAudio;
    try { await audio.stream?.stop(); }
    finally {
      if (liveAudio === audio) liveAudio = undefined;
      if (audioQuestion?.id === id) audioQuestion = undefined;
      publishRecording('');
    }
    if (autoName && meetings.autoSpeakerNamesEnabled() && meetings.isActive(id)) {
      try { await autoNameSpeakers(id); }
      catch (error) { console.error('Saran nama pembicara otomatis gagal:', error.message); }
    }
  }
  function publishTranscript(id, source, line) {
    lastActivity = Date.now();
    if (source === 'Sistem') {
      audioQuestion = rememberAudioQuestion(audioQuestion, id, line, source);
    }
    publishOverlay(source);
    if (!win.isDestroyed()) win.webContents.send('sela:live-transcript', id, line);
    liveRecaps?.schedule(id);
  }
  handle('speech-stop', stopLive);
  handle('speaker-suggest', async (id, transcript) => {
    const meeting = meetings.get(id);
    if (typeof transcript !== 'string' || !transcript.trim() || transcript.length > 500_000) {
      throw new Error('Transkrip tidak valid untuk analisis pembicara.');
    }
    const config = await providers.llm();
    return suggestSpeakerNames({
      transcript, attendees: meeting.calendar?.attendees ?? [], title: meeting.title, config,
    });
  });
  handle('speech-start', async (id, separate, system, label) => {
    lastActivity = Date.now();
    if (typeof separate !== 'boolean' || typeof system !== 'boolean' || (separate && !system) ||
        !meetings.isActive(id) || liveAudio) throw new Error('Transkripsi hanya tersedia untuk satu rapat aktif.');
    const audio = liveAudio = { id };
    try {
      const config = await providers.speech();
      if (liveAudio !== audio || !meetings.isActive(id)) throw new Error('Transkripsi dibatalkan.');
      audio.config = config;
      if (separate && config.provider !== 'deepgram') throw new Error('Pemisahan pembicara audio sistem memerlukan Deepgram di Pengaturan.');
      publishRecording(typeof label === 'string' ? label.slice(0, 80) : '');
      if (!system || config.provider !== 'deepgram') return false;
      const number = separate ? numberSpeakers(meetings.get(id).transcript) : undefined;
      audio.stream = liveSpeech(config.key, lines => {
        if (liveAudio !== audio || !meetings.isActive(id)) return;
        const text = meetings.appendTranscript(id, lines.join('\n'));
        publishTranscript(id, 'Sistem', text);
      }, error => {
        if (liveAudio === audio) {
          if (!win.isDestroyed()) win.webContents.send('sela:live-speech-error', id, error.message);
          if (overlay && !overlay.isDestroyed()) overlay.webContents.send('sela:live-speech-error', id, error.message);
        }
      }, undefined, number, separate);
      await audio.stream.ready;
      return true;
    } catch (error) {
      if (liveAudio === audio) { liveAudio = undefined; publishRecording(''); }
      throw error;
    }
  });
  handle('transcribe', async (id, source, pcm) => {
    if (source !== 'Sistem' && source !== 'Mikrofon') throw new Error('Sumber audio tidak valid.');
    if (!meetings.isActive(id) || liveAudio?.id !== id || !liveAudio.config) throw new Error('Mulai transkripsi untuk rapat aktif.');
    const session = liveAudio;
    if (source === 'Sistem' && session.stream) {
      liveAudio.stream.audio(pcm);
      return '';
    }
    const text = await transcribeChunk(pcm, session.config);
    if (!text || session !== liveAudio || !meetings.isActive(id)) return '';
    const line = meetings.appendTranscript(id, `${source}: ${text}`);
    publishTranscript(id, source, line);
  });
  let importing = false;
  async function importDocument(name, bytes, store) {
    if (importing) throw new Error('Tunggu sampai file referensi sebelumnya selesai.');
    importing = true;
    try {
      const text = await extractReference(name, bytes);
      return store(text);
    } finally {
      importing = false;
    }
  }
  handle('add-reference', (id, name, bytes) => {
    meetings.isActive(id);
    return importDocument(name, bytes, text => meetings.addReference(id, name, text));
  });
  handle('add-project', async (id, url) => {
    meetings.isActive(id);
    const brief = await projectBrief(url);
    return meetings.addReference(id, brief.name, brief.content);
  });
  handle('remove-reference', meetings.removeReference);
  function publishModes() {
    if (!win.isDestroyed()) win.webContents.send('sela:mode-options-changed');
    if (overlay && !overlay.isDestroyed() && overlay.webContents.mainFrame?.url === overlayPage.href) {
      overlay.webContents.send('sela:mode-options-changed');
    }
  }
  handle('mode-options', modes.list);
  handle('overlay-mode-options', modes.list, 'overlay');
  handle('mode-details', modes.get);
  handle('mode-save', (...args) => {
    const result = modes.save(...args);
    publishModes();
    return result;
  });
  handle('mode-remove', id => { modes.remove(id); publishModes(); });
  handle('mode-attach', (id, name, bytes) => importDocument(name, bytes, text => modes.attach(id, name, text)));
  handle('mode-unlink', modes.unlink);
  handle('profile', profile.view);
  handle('connector', connector.view);
  handle('connector-save', connector.save);
  handle('connector-clear', connector.clear);
  handle('connector-send', (id, destination, includeTranscript, includeRecap) => connector.send(meetings.get(id), destination, includeTranscript, includeRecap));
  handle('mcp-status', () => mcp.view());
  handle('mcp-configure', enabled => mcp.configure(enabled));
  handle('mcp-rotate', () => mcp.rotate());
  handle('profile-enable', profile.enable);
  handle('profile-resume', (name, bytes) =>
    importDocument(name, bytes, text => profile.save('resume', name, text)));
  handle('profile-role', value => {
    if (typeof value !== 'string' || value.length > 6_000) throw new Error('Deskripsi pekerjaan maksimal 6.000 karakter.');
    return profile.save('role', 'Deskripsi pekerjaan', value);
  });
  handle('profile-project', async url => {
    const brief = await projectBrief(url);
    return profile.save('project', brief.name, brief.content);
  });
  handle('profile-company-search', query => companySearch(query));
  handle('profile-company-save', async key => {
    const source = await companySource(key);
    return profile.save('company', source.name, source.content);
  });
  handle('profile-remove', profile.remove);
  handle('profile-preparation', profile.preparation);
  handle('profile-preparation-remove', profile.removePreparation);
  handle('profile-prepare', async (task, detail) => {
    const question = preparationQuestion(task, detail);
    const sources = profile.preparationContext().filter(source => task !== 'company' || ['company', 'role'].includes(source.kind));
    const needRole = task === 'role' || task === 'letter' || task === 'match';
    if (task === 'company' && !sources.some(source => source.kind === 'company')) {
      throw new Error('Pilih sumber Company Intel terlebih dahulu.');
    }
    if (needRole && !sources.some(source => source.kind === 'role')) {
      throw new Error('Simpan deskripsi pekerjaan sebelum menjalankan persiapan ini.');
    }
    if (needRole && !sources.some(source => source.kind === 'resume' || source.kind === 'project')) {
      throw new Error('Tambahkan CV atau proyek agar analisis memiliki bukti pengalaman Anda.');
    }
    if (task === 'negotiation' && !detail.trim()) throw new Error('Isi konteks tawaran sebelum menyiapkan respons.');
    const config = await providers.llm();
    const answer = await askMeeting({
      meeting: { title: 'Persiapan wawancara', notes: '', transcript: '', answers: [] },
      question, config, length: 'long', mode: 'job', profile: sources, scope: 'preparation',
    });
    const structured = task === 'match' ? parseMatchScore(answer) : null;
    return { answer, structured, profile: profile.savePreparation(task, detail, answer, structured) };
  });
  const models = async () => {
    const config = await providers.llm();
    let listed = await providerModels(config).catch(() => []);
    if (!listed.length && config.fallback) listed = await providerModels(config.fallback).catch(() => []);
    return [...new Set([config.model, ...listed])].slice(0, 100);
  };
  handle('providers', providers.view);
  handle('test-provider', section => providers.test(section));
  handle('provider-models', async input => {
    const kind = input?.kind === 'local' ? 'local' : 'cloud';
    const baseUrl = typeof input?.baseUrl === 'string' ? input.baseUrl : '';
    let key = kind === 'local' ? '' : (typeof input?.key === 'string' ? input.key : '');
    if (kind === 'cloud' && !key) {
      try {
        const saved = await providers.llm();
        const candidate = modelConfig({ baseUrl, model: 'placeholder', local: false, key: 'stored' });
        if (!saved.local && saved.endpoint === candidate.endpoint) key = saved.key;
      } catch { /* Saved provider unavailable; fall through to validation error. */ }
    }
    const config = modelConfig({
      baseUrl,
      model: typeof input?.model === 'string' && input.model.trim() ? input.model.trim() : 'placeholder',
      local: kind === 'local',
      key,
    });
    return providerModels(config);
  });
  handle('guide-status', async () => {
    let llm = false;
    try { await providers.llm(); llm = true; } catch { llm = false; }
    let speech = false;
    let speechProvider = '';
    try {
      const config = await providers.speech();
      speech = true;
      speechProvider = config.provider ?? '';
    } catch { speech = false; }
    const profileView = profile.view();
    return {
      llm, speech, speechProvider,
      profile: profileView.sources.length > 0,
      profileEnabled: profileView.enabled,
      meetings: meetings.list('').filter(row => row.ended_at).length,
    };
  });
  handle('open-settings', section => {
    if (!win.isDestroyed()) win.webContents.send('sela:open-settings', typeof section === 'string' ? section : 'llm');
  });
  handle('save-provider', async (section, values) => {
    const result = await providers.save(section, values);
    if (section === 'llm' && overlay?.webContents.mainFrame?.url === overlayPage.href) {
      overlay.webContents.send('sela:models-changed');
    }
    return result;
  });
  handle('shortcuts', shortcuts.view);
  handle('save-shortcuts', shortcuts.configure);
  handle('phone-status', mirror.status);
  handle('phone-configure', mirror.configure);
  handle('phone-pair', mirror.pair);
  handle('phone-reset', mirror.reset);
  handle('browser-status', companion.status);
  handle('browser-configure', async enabled => {
    const state = await companion.configure(enabled);
    if (!state.enabled) revokeBrowserCapture();
    return state;
  });
  handle('browser-pair', companion.pair);
  handle('browser-reset', companion.reset);
  function revokeBrowserCapture() {
    const id = meetings.active()?.id;
    browserCapture.clearBrowser(id);
    publishCapture(id);
  }
  async function captureCoding(id) {
    if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
    const section = meetings.section(id);
    const content = await companion.requestCoding(id);
    if (!meetings.isActive(id) || section !== meetings.section(id)) throw new Error('Rapat sudah berubah. Ambil konteks lagi.');
    if (!content) return false;
    browserCapture.attachCoding(id, content);
    publishCapture(id);
    return true;
  }
  handle('browser-capture', browserCapture.describe);
  handle('browser-capture-coding', captureCoding);
  handle('browser-clear', clearCapture);
  handle('screen-sources', id => {
    if (!meetings.isActive(id)) throw new Error('Mulai rapat sebelum mengambil tangkapan layar.');
    return screenCapture.sources();
  });
  handle('screen-preview', (id, source) => {
    if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
    return screenCapture.preview(id, source);
  });
  handle('screen-attach', (id, region) => {
    if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
    browserCapture.attachImage(id, () => screenCapture.crop(id, region));
    publishCapture(id);
  });
  handle('screen-ocr', (id, region, language) => {
    if (!meetings.isActive(id)) throw new Error('Mulai rapat sebelum membaca teks layar.');
    return ocr.recognize(screenCapture.readCrop(id, region), language);
  });
  handle('screen-cancel', () => {
    screenCapture.clear();
    ocr.cancel();
  });
  handle('overlay-browser-capture', browserCapture.describe, 'overlay');
  handle('overlay-browser-clear', clearCapture, 'overlay');
  handle('models', models);
  let askingHistory = false;
  handle('history-index-state', embeddings.status);
  handle('history-index-configure', async input => {
    if (input === null) {
      await providers.save('embedding', { kind: 'none' });
      return embeddings.configure(null);
    }
    await providers.save('embedding', {
      kind: 'openai', baseUrl: input?.endpoint, model: input?.model,
      key: typeof input?.key === 'string' ? input.key : '',
    });
    return embeddings.configure({ endpoint: input.endpoint, model: input.model });
  });
  handle('history-ask', async (question, previous) => {
    if (askingHistory) throw new Error('Tunggu jawaban riwayat yang sedang diproses.');
    askingHistory = true;
    try { return await answerHistory(meetings, providers.llm, question, previous, undefined, embeddings.search); }
    finally { askingHistory = false; }
  });
  function collectAnswerSources({ references, modeContext, history, webSearch, profileContext, context }) {
    const sources = [];
    for (const file of references ?? []) if (file?.name) sources.push({ type: 'reference', name: file.name });
    for (const file of modeContext?.modeFiles ?? []) if (file?.name) sources.push({ type: 'reference', name: file.name });
    for (const row of history ?? []) if (row?.title) sources.push({ type: 'history', title: row.title });
    if (profileContext) sources.push({ type: 'profile', name: 'Profil' });
    if (webSearch?.error) sources.push({ type: 'web-error', name: 'Pencarian web gagal' });
    for (const result of webSearch?.results ?? []) {
      if (result?.title || result?.url) sources.push({
        type: 'web', title: result.title || result.url, ...(result.url ? { url: result.url } : {}),
      });
    }
    if (context) sources.push({ type: 'context', name: context?.images?.length ? 'Tangkapan layar' : 'Konteks browser' });
    return sources;
  }
  async function liveWebSearch(question, signal, budgetMs) {
    if (!meetings.webSearchEnabled()) return undefined;
    const budget = Number.isSafeInteger(budgetMs) && budgetMs > 0 ? AbortSignal.timeout(budgetMs) : undefined;
    const searchSignal = signal && budget ? AbortSignal.any([signal, budget]) : (signal ?? budget);
    try {
      const results = await webSearch(question, { endpoint: process.env.SELA_WEB_SEARCH_URL, signal: searchSignal });
      return { query: question, results };
    } catch (error) {
      if (signal?.aborted) throw error;
      return { query: question, results: [], error: error.message };
    }
  }
  async function answer(id, question, model, length, mode, useHistory, onPartial, manual = false, smart = false) {
    const meeting = meetings.get(id);
    const slash = resolveSlashMode(question, modes.list(), mode);
    question = slash.question;
    mode = slash.mode;
    const modeContext = modes.context(mode, question);
    const history = useHistory === true ? meetings.sources(id, question) : [];
    const references = meetings.referenceText(id, question);
    const searching = liveWebSearch(question);
    const providerView = await providers.view();
    const config = withModel(await providers.llm(), model);
    const responseLanguage = providerView.llm.responseLanguage;
    const profileContext = profile.meetingContext(question);
    let capture = manual ? browserCapture.take(id) : undefined;
    let coding;
    if (manual && smart && !capture && !browserCapture.describe(id) && meeting.ended_at === null && companion.status().smart) {
      coding = await companion.requestCoding(id, 450);
      if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
      capture = browserCapture.take(id);
    }
    const snapshot = !capture && !coding && meetings.screenSnapshotEnabled() ? snapshots.latest(id) : undefined;
    const context = capture?.content ?? coding ?? (snapshot ? { images: [snapshot] } : undefined);
    try {
      const webSearch = await searching;
      const sources = collectAnswerSources({ references, modeContext, history, webSearch, profileContext, context });
      const answer = await askMeeting({
        meeting, question, config, length, mode, modeContext, history, references, profile: profileContext,
        browser: context?.images ? undefined : context, images: context?.images, webSearch, onPartial, responseLanguage,
      });
      meetings.addAnswer(id, question, answer, model, sources);
      capture?.settle(true);
    } catch (error) {
      capture?.settle(false);
      throw error;
    } finally {
      if (capture) publishCapture(id);
    }
    publishOverlay();
    return meetings.get(id).answers;
  }
  async function mirrorAction(values, onPartial) {
    const meeting = meetings.active();
    if (!meeting || meeting.id !== values?.id) throw new Error('Buka kembali rapat aktif di Phone Mirror.');
    if (values.action === 'show-panel') return openOverlay(false);
    if (values.action === 'hide-panel') {
      if (!overlay?.isDestroyed()) overlay?.webContents.send('sela:overlay-collapse');
      return;
    }
    const question = values.action === 'ask' ? values.question : quickActions.get(values.action);
    if (typeof question !== 'string' || !question.trim() || question.length > 4_000) throw new Error('Isi pertanyaan, maksimum 4.000 karakter.');
    const model = (await providers.llm()).model;
    const answers = await answer(meeting.id, question, model, 'short', 'general', false, onPartial);
    if (!win.isDestroyed()) win.webContents.send('sela:answers-update', meeting.id, answers);
  }
  handle('ask', (id, question, model, length, mode, useHistory, smart) => answer(id, question, model, length, mode, useHistory, text => {
    if (!win.isDestroyed()) win.webContents.send('sela:answer-progress', id, text);
  }, true, smart === true));
  async function openOverlay(hideWorkspace) {
    if (!meetings.active()) throw new Error('Mulai rapat sebelum membuka panel.');
    if (overlay && !overlay.isDestroyed()) {
      if (hideWorkspace) win.hide();
      focusOverlay();
      return;
    }
    const { workArea } = screen.getDisplayMatching(win.getBounds());
    const width = Math.min(720, workArea.width);
    const panel = new BrowserWindow({
      title: 'Sela · Panel rapat', width, height: 208, frame: false,
      x: workArea.x + Math.round((workArea.width - width) / 2), y: workArea.y + 24,
      transparent: true, resizable: false, alwaysOnTop: true, show: false, skipTaskbar: true,
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    overlay = panel;
    overlayCollapsed = false;
    panel.setContentProtection(meetings.overlayProtection());
    panel.removeMenu();
    panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panel.webContents.on('will-navigate', event => event.preventDefault());
    panel.once('closed', () => { if (overlay === panel) overlay = undefined; });
    try {
      await panel.loadURL(overlayPage.href);
    } catch (error) {
      if (!panel.isDestroyed()) panel.close();
      throw error;
    }
    if (!panel.isDestroyed()) {
      if (hideWorkspace) win.hide();
      panel.show();
    }
  }
  if (meetings.active()) shortcuts.activate();
  handle('open-notepad', () => { void openNotepad().catch(error => console.error('Notepad tidak dapat dibuka:', error.message)); return true; });
  handle('notepad-state', notepadState, 'notepad');
  handle('notepad-save', notes => {
    if (typeof notes !== 'string' || notes.length > 100_000) throw new Error('Catatan Notepad tidak valid.');
    const active = meetings.active();
    if (!active) throw new Error('Mulai rapat atau catatan sebelum menyimpan Notepad.');
    const meeting = meetings.get(active.id);
    lastActivity = Date.now();
    meetings.save(active.id, notes, meeting.transcript);
    embeddings.start();
    liveRecaps?.schedule(active.id);
    publishOverlay();
    if (!win.isDestroyed()) win.webContents.send('sela:notes-update', active.id, notes);
    return notepadState();
  }, 'notepad');
  handle('notepad-close', () => {
    if (notepadWin && !notepadWin.isDestroyed()) notepadWin.close();
    return true;
  }, 'notepad');
  handle('notepad-workspace', () => {
    if (notepadWin && !notepadWin.isDestroyed()) notepadWin.close();
    showWorkspace();
    if (!win.isDestroyed()) win.webContents.send('sela:show-active', meetings.active()?.id);
    return true;
  }, 'notepad');
  handle('overlay-open', () => openOverlay(true));
  handle('overlay-state', meetings.active, 'overlay');
  handle('overlay-ui', () => ({
    opacity: meetings.overlayOpacity(), actions: meetings.overlayActions(),
    snapshot: meetings.screenSnapshotEnabled() && Boolean(meetings.active()),
  }), 'overlay');
  handle('overlay-size', (height, collapsed) => {
    if (!Number.isSafeInteger(height)) return;
    const bounds = overlay.getBounds();
    const { workArea } = screen.getDisplayMatching(bounds);
    overlayCollapsed = collapsed === true;
    const width = Math.min(overlayCollapsed ? 248 : 720, workArea.width);
    const x = Math.max(workArea.x, Math.min(
      bounds.x + Math.round((bounds.width - width) / 2), workArea.x + workArea.width - width));
    const maxHeight = Math.max(60, workArea.height - 32);
    const nextHeight = Math.max(40, Math.min(height, maxHeight, 640));
    const y = Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - nextHeight));
    if (bounds.height !== nextHeight || bounds.y !== y || bounds.width !== width) {
      overlay.setBounds({ x, y, width, height: nextHeight });
    }
  }, 'overlay');
  handle('overlay-workspace', () => {
    showWorkspace();
    win.webContents.send('sela:show-active', meetings.active()?.id);
  }, 'overlay');
  handle('overlay-model-settings', () => {
    showWorkspace();
    win.webContents.send('sela:open-settings', 'llm');
  }, 'overlay');
  function openScreenWorkspace() {
    const id = meetings.active()?.id;
    if (!id) throw new Error('Mulai rapat sebelum mengambil tangkapan layar.');
    showWorkspace();
    win.webContents.send('sela:show-active', id, 'screen');
  }
  handle('overlay-screen', openScreenWorkspace, 'overlay');
  let capturingShortcut = false;
  async function captureWithFallback() {
    const id = meetings.active()?.id;
    if (!id) throw new Error('Mulai rapat sebelum mengambil konteks tab.');
    if (capturingShortcut) return false;
    capturingShortcut = true;
    try {
      if (await captureCoding(id)) {
        if (!overlay?.isVisible()) await openOverlay(false);
        else if (overlayCollapsed) focusOverlay();
        return true;
      }
      openScreenWorkspace();
      return false;
    } finally { capturingShortcut = false; }
  }
  handle('overlay-browser-capture-coding', captureWithFallback, 'overlay');
  handle('overlay-end-request', id => {
    if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
    win.webContents.send('sela:overlay-end-request', id);
  }, 'overlay');
  handle('overlay-models', models, 'overlay');
  async function transcribeDictation(pcm) {
    if (!(pcm instanceof ArrayBuffer) || pcm.byteLength < 2 || pcm.byteLength % 2 || pcm.byteLength > 16_000 * 2 * 15) {
      throw new Error('Rekaman dikte tidak valid. Maksimum 15 detik.');
    }
    const config = await providers.speech();
    return transcribeChunk(pcm, config);
  }
  handle('dictate', transcribeDictation);
  handle('overlay-dictate', transcribeDictation, 'overlay');
  async function overlayAnswer(id, question, model, length, mode, manual, smart) {
    if (!meetings.isActive(id)) throw new Error('Rapat sudah tidak aktif.');
    const panel = overlay;
    const answers = await answer(id, question, model, length, mode, false, text => {
      if (panel && !panel.isDestroyed()) panel.webContents.send('sela:overlay-answer-progress', id, text);
    }, manual, smart);
    if (!win.isDestroyed()) win.webContents.send('sela:answers-update', id, answers);
    return answers.at(-1);
  }
  handle('overlay-ask', (id, question, model, length, mode, smart) => overlayAnswer(id, question, model, length, mode, true, smart === true), 'overlay');
  handle('overlay-auto', async (id, question, model, length, mode) => {
    if (!question || !isCurrentAudioQuestion(audioQuestion, id, question) ||
        !claimAutoAnswer(lastAuto, id, question) || !meetings.isActive(id)) return null;
    const panel = overlay;
    const section = meetings.section(id);
    const signal = AbortSignal.timeout(30_000);
    const current = () => overlay === panel && !panel.isDestroyed() && meetings.isActive(id) && meetings.section(id) === section;
    const stillCurrent = () => current() && isCurrentAudioQuestion(audioQuestion, id, question);
    lastAuto = { id, question };
    try {
      const providerView = await providers.view();
      const background = providerView.llm.backgroundModel?.trim();
      const config = withModel(await providers.llm(), background || model);
      const responseLanguage = providerView.llm.responseLanguage;
      if (!stillCurrent()) return null;
      const references = meetings.referenceText(id, question);
      const modeContext = modes.context(mode, question);
      const profileContext = profile.meetingContext(question);
      const search = await liveWebSearch(question, signal, 10_000);
      if (!stillCurrent()) return null;
      const meeting = meetings.get(id);
      const text = await autoReply({
        config, question, length, mode, modeContext, transcript: meeting.transcript, signal,
        references, notes: meeting.notes, profile: profileContext, webSearch: search, responseLanguage,
        onPartial: partial => {
          if (stillCurrent()) panel.webContents.send('sela:overlay-answer-progress', id, partial);
        },
      });
      if (!text || !stillCurrent()) return null;
      const sources = collectAnswerSources({ references, modeContext, webSearch: search, profileContext });
      meetings.addAnswer(id, question, text, model, sources);
      const answers = meetings.get(id).answers;
      publishOverlay();
      if (!win.isDestroyed()) win.webContents.send('sela:answers-update', id, answers);
      return answers.at(-1);
    } catch (error) {
      if (lastAuto?.id === id && lastAuto.question === question) lastAuto = undefined;
      throw error;
    }
  }, 'overlay');
  handle('copy-markdown', id => {
    clipboard.writeText(meetingMarkdown(meetings.get(id)));
    return true;
  });
  handle('export', async (id, format) => {
    const name = exportFormats.get(format);
    if (!name) throw new Error('Pilih format ekspor yang tersedia.');
    const meeting = meetings.get(id);
    const selection = await dialog.showSaveDialog(win, {
      title: 'Ekspor rapat', defaultPath: `rapat-${meeting.id}.${format}`,
      filters: [{ name, extensions: [format] }],
    });
    if (selection.canceled) return false;
    const body = renderMeetingExport(meeting, format);
    await writeFile(selection.filePath, format === 'pdf' ? await meetingPdf(BrowserWindow, body) : body, 'utf8');
    return true;
  });
  win.once('ready-to-show', () => win.show());
  await win.loadURL(page.href);
  if (!globalShortcut.register('CommandOrControl+Shift+D', () => {
    if (!win.isDestroyed()) win.webContents.send('sela:dictate-toggle');
  })) console.warn('Pintasan dikte Ctrl+Shift+D tidak tersedia.');
  if (!globalShortcut.register('CommandOrControl+Shift+N', () => toggleNotepad())) {
    console.warn('Pintasan Notepad Ctrl+Shift+N tidak tersedia.');
  }
  processRecaps();
  embeddings.start();
}
