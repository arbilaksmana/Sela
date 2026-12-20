import { initHistoryIndex } from './history-index-ui.mjs';
import { initShortcutSettings } from './shortcut-settings-ui.mjs';

const $ = id => document.getElementById(id);
const api = window.sela;
const dialog = $('settings');
const navigation = Array.from(dialog.querySelectorAll('[data-settings]'));
let values;
let saving = false;

function selectSection(name) {
  for (const button of navigation) {
    const selected = button.dataset.settings === name;
    if (selected) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
    $(`settings-${button.dataset.settings}`).hidden = !selected;
  }
  $('settings-status').textContent = '';
  $('settings-error').textContent = '';
}

function updateInputs() {
  const modelKind = $('llm-kind').value;
  const speechKind = $('speech-kind').value;
  const cloudSpeech = speechKind === 'groq' || speechKind === 'deepgram' || speechKind === 'custom';
  $('llm-fields').hidden = modelKind === 'env';
  $('llm-key-field').hidden = modelKind !== 'cloud';
  $('llm-url').required = $('llm-model').required = modelKind !== 'env';
  $('llm-url').placeholder = modelKind === 'local' ? 'http://127.0.0.1:11434/v1' : 'https://api.openai.com/v1';
  const llmKey = modelKind === 'cloud' && values?.llm.kind === modelKind &&
    values.llm.baseUrl === $('llm-url').value.trim() && values.llm.hasKey;
  $('llm-key').required = modelKind === 'cloud' && !llmKey;
  $('llm-key-hint').textContent = llmKey ? 'Kosongkan untuk memakai kunci yang tersimpan.' : 'Kunci dienkripsi di perangkat ini.';
  const fallbackKind = $('llm-fallback-kind').value;
  $('llm-fallback-fields').hidden = fallbackKind === 'none';
  $('llm-fallback-key-field').hidden = fallbackKind !== 'cloud';
  $('llm-fallback-url').required = $('llm-fallback-model').required = fallbackKind !== 'none';
  $('llm-fallback-url').placeholder = fallbackKind === 'cloud' ? 'https://api.openai.com/v1' : 'http://127.0.0.1:11434/v1';
  const fallbackKey = fallbackKind === 'cloud' && values?.llm?.fallback?.kind === fallbackKind &&
    values.llm.fallback.baseUrl === $('llm-fallback-url').value.trim() && values.llm.fallback.hasKey;
  $('llm-fallback-key').required = fallbackKind === 'cloud' && !fallbackKey;
  $('llm-fallback-key-hint').textContent = fallbackKey ? 'Kosongkan untuk memakai kunci cadangan yang tersimpan.' : 'Kunci dienkripsi di perangkat ini.';
  $('speech-endpoint-field').hidden = speechKind !== 'whisper';
  $('speech-endpoint').required = speechKind === 'whisper';
  $('speech-custom-fields').hidden = speechKind !== 'custom';
  $('speech-base-url').required = $('speech-model').required = speechKind === 'custom';
  $('speech-key-field').hidden = !cloudSpeech;
  const speechKey = values?.speech.kind === speechKind && values.speech.hasKey &&
    (speechKind !== 'custom' || (values.speech.baseUrl === $('speech-base-url').value.trim() &&
      values.speech.model === $('speech-model').value.trim()));
  $('speech-key').required = cloudSpeech && !speechKey;
  $('speech-key-hint').textContent = speechKey ? 'Kosongkan untuk memakai kunci yang tersimpan.' : 'Kunci dienkripsi di perangkat ini.';
}

function showSettings(next) {
  values = next;
  $('llm-kind').value = next.llm.kind === 'env' && !next.llm.envReady ? 'cloud' : next.llm.kind;
  $('llm-url').value = next.llm.baseUrl;
  $('llm-preset').value = [...$('llm-preset').options].some(option => option.value === next.llm.baseUrl)
    ? next.llm.baseUrl : '';
  $('llm-model').value = next.llm.model;
  $('llm-background-model').value = next.llm.backgroundModel ?? '';
  $('llm-language').value = next.llm.responseLanguage ?? 'auto';
  $('speech-dictionary').value = Array.isArray(next.speech.dictionary) ? next.speech.dictionary.join('\n') : '';
  $('llm-fallback-kind').value = next.llm.fallback?.kind ?? 'none';
  $('llm-fallback-url').value = next.llm.fallback?.baseUrl ?? '';
  $('llm-fallback-model').value = next.llm.fallback?.model ?? '';
  $('llm-fallback-key').value = '';
  $('speech-kind').value = next.speech.kind === 'env' && !next.speech.envReady ? 'groq' : next.speech.kind;
  $('speech-endpoint').value = next.speech.endpoint ?? '';
  $('speech-base-url').value = next.speech.baseUrl ?? '';
  $('speech-model').value = next.speech.model ?? '';
  $('llm-key').value = $('speech-key').value = '';
  updateInputs();
}

function showError(error) {
  $('settings-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
}

export function initSettings(onModelSaved) {
  initHistoryIndex(api);
  const refreshShortcuts = initShortcutSettings(api);
  const autoRecap = $('auto-recap');
  autoRecap.disabled = true;
  void api.recapEnabled().then(enabled => {
    autoRecap.checked = enabled;
    autoRecap.disabled = false;
  }).catch(showRecapError);
  function showRecapError(error) {
    $('auto-recap-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  autoRecap.addEventListener('change', async () => {
    const enabled = autoRecap.checked;
    autoRecap.disabled = true;
    $('auto-recap-error').textContent = $('auto-recap-status').textContent = '';
    try {
      autoRecap.checked = await api.setRecapEnabled(enabled);
      $('auto-recap-status').textContent = enabled ? 'Rangkuman otomatis aktif.' : 'Rangkuman untuk rapat berikutnya tidak dibuat otomatis.';
    } catch (error) {
      autoRecap.checked = !enabled;
      showRecapError(error);
    } finally {
      autoRecap.disabled = false;
      if (dialog.open && !$('settings-recaps').hidden && document.activeElement === document.body) autoRecap.focus();
    }
  });
  const webSearch = $('web-search');
  webSearch.disabled = true;
  function showSearchError(error) {
    $('web-search-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.webSearchEnabled().then(enabled => {
    webSearch.checked = enabled;
    webSearch.disabled = false;
  }).catch(showSearchError);
  webSearch.addEventListener('change', async () => {
    const enabled = webSearch.checked;
    webSearch.disabled = true;
    $('web-search-error').textContent = $('web-search-status').textContent = '';
    try {
      webSearch.checked = await api.setWebSearchEnabled(enabled);
      $('web-search-status').textContent = enabled
        ? 'Pencarian web aktif untuk jawaban dan Jawab otomatis.'
        : 'Pencarian web dimatikan.';
    } catch (error) {
      webSearch.checked = !enabled;
      showSearchError(error);
    } finally {
      webSearch.disabled = false;
      if (dialog.open && !$('settings-llm').hidden && document.activeElement === document.body) webSearch.focus();
    }
  });
  const autoSpeakerNames = $('auto-speaker-names');
  autoSpeakerNames.disabled = true;
  function showAutoSpeakerError(error) {
    $('auto-speaker-names-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.autoSpeakerNamesEnabled().then(enabled => {
    autoSpeakerNames.checked = enabled;
    autoSpeakerNames.disabled = false;
  }).catch(showAutoSpeakerError);
  const autoEnd = $('auto-end');
  autoEnd.disabled = true;
  function showAutoEndError(error) {
    $('auto-end-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.autoEndEnabled().then(enabled => {
    autoEnd.checked = enabled;
    autoEnd.disabled = false;
  }).catch(showAutoEndError);
  autoEnd.addEventListener('change', async () => {
    const enabled = autoEnd.checked;
    autoEnd.disabled = true;
    $('auto-end-error').textContent = $('auto-end-status').textContent = '';
    try {
      autoEnd.checked = await api.setAutoEndEnabled(enabled);
      $('auto-end-status').textContent = enabled
        ? 'Rapat akan berakhir otomatis setelah 15 menit tanpa suara saat transkripsi aktif.'
        : 'Rapat tidak berakhir otomatis.';
    } catch (error) {
      autoEnd.checked = !enabled;
      showAutoEndError(error);
    } finally {
      autoEnd.disabled = false;
    }
  });
  const callDetect = $('call-detect');
  callDetect.disabled = true;
  function showCallDetectError(error) {
    $('call-detect-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.callDetectEnabled().then(enabled => {
    callDetect.checked = enabled;
    callDetect.disabled = false;
  }).catch(showCallDetectError);
  callDetect.addEventListener('change', async () => {
    const enabled = callDetect.checked;
    callDetect.disabled = true;
    $('call-detect-error').textContent = $('call-detect-status').textContent = '';
    try {
      callDetect.checked = await api.setCallDetectEnabled(enabled);
      $('call-detect-status').textContent = enabled
        ? 'Sela akan menawarkan dan memulai rapat otomatis saat panggilan terdeteksi.'
        : 'Deteksi panggilan dimatikan.';
    } catch (error) {
      callDetect.checked = !enabled;
      showCallDetectError(error);
    } finally {
      callDetect.disabled = false;
    }
  });
  const autoTranscribe = $('auto-transcribe');
  autoTranscribe.checked = localStorage.getItem('sela-auto-transcribe') === '1';
  autoTranscribe.addEventListener('change', () => {
    if (autoTranscribe.checked) localStorage.setItem('sela-auto-transcribe', '1');
    else localStorage.removeItem('sela-auto-transcribe');
    $('auto-transcribe-status').textContent = autoTranscribe.checked
      ? 'Rapat hasil deteksi panggilan akan mulai transkripsi otomatis.'
      : 'Transkripsi otomatis dimatikan.';
  });
  const screenSnapshot = $('screen-snapshot');
  screenSnapshot.disabled = true;
  function showSnapshotError(error) {
    $('screen-snapshot-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.screenSnapshotEnabled().then(enabled => {
    screenSnapshot.checked = enabled;
    screenSnapshot.disabled = false;
  }).catch(showSnapshotError);
  screenSnapshot.addEventListener('change', async () => {
    const enabled = screenSnapshot.checked;
    screenSnapshot.disabled = true;
    $('screen-snapshot-error').textContent = $('screen-snapshot-status').textContent = '';
    try {
      screenSnapshot.checked = await api.setScreenSnapshotEnabled(enabled);
      $('screen-snapshot-status').textContent = enabled
        ? 'Snapshot layar utama diambil setiap 10 detik selama rapat aktif.'
        : 'Snapshot layar dimatikan.';
      document.dispatchEvent(new CustomEvent('sela-snapshot-changed', { detail: enabled }));
    } catch (error) {
      screenSnapshot.checked = !enabled;
      showSnapshotError(error);
    } finally {
      screenSnapshot.disabled = false;
    }
  });
  autoSpeakerNames.addEventListener('change', async () => {
    const enabled = autoSpeakerNames.checked;
    autoSpeakerNames.disabled = true;
    $('auto-speaker-names-error').textContent = $('auto-speaker-names-status').textContent = '';
    try {
      autoSpeakerNames.checked = await api.setAutoSpeakerNamesEnabled(enabled);
      $('auto-speaker-names-status').textContent = enabled
        ? 'Nama pembicara dianalisis otomatis setelah transkripsi berhenti.'
        : 'Saran nama pembicara hanya berjalan dari tombol Saran otomatis.';
    } catch (error) {
      autoSpeakerNames.checked = !enabled;
      showAutoSpeakerError(error);
    } finally {
      autoSpeakerNames.disabled = false;
      if (dialog.open && !$('settings-speech').hidden && document.activeElement === document.body) autoSpeakerNames.focus();
    }
  });
  const calendarReminders = $('calendar-reminders');
  calendarReminders.disabled = true;
  function showReminderError(error) {
    $('calendar-reminders-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.calendarRemindersEnabled().then(enabled => {
    calendarReminders.checked = enabled;
    calendarReminders.disabled = false;
  }).catch(showReminderError);
  calendarReminders.addEventListener('change', async () => {
    const enabled = calendarReminders.checked;
    calendarReminders.disabled = true;
    $('calendar-reminders-error').textContent = $('calendar-reminders-status').textContent = '';
    try {
      calendarReminders.checked = await api.setCalendarRemindersEnabled(enabled);
      $('calendar-reminders-status').textContent = enabled
        ? 'Pengingat kalender aktif.'
        : 'Pengingat kalender dimatikan.';
    } catch (error) {
      calendarReminders.checked = !enabled;
      showReminderError(error);
    } finally {
      calendarReminders.disabled = false;
      if (dialog.open && !$('settings-calendar').hidden && document.activeElement === document.body) calendarReminders.focus();
    }
  });
  const autoLiveRecap = $('auto-live-recap');
  autoLiveRecap.disabled = true;
  function showLiveError(error) {
    $('auto-live-recap-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.liveRecapEnabled().then(enabled => {
    autoLiveRecap.checked = enabled;
    autoLiveRecap.disabled = false;
  }).catch(showLiveError);
  autoLiveRecap.addEventListener('change', async () => {
    const enabled = autoLiveRecap.checked;
    autoLiveRecap.disabled = true;
    $('auto-live-recap-error').textContent = $('auto-live-recap-status').textContent = '';
    try {
      autoLiveRecap.checked = await api.setLiveRecapEnabled(enabled);
      $('auto-live-recap-status').textContent = enabled
        ? 'Ringkasan langsung diperbarui otomatis selama rapat.'
        : 'Ringkasan langsung hanya dibuat saat Anda menekan Ringkas sekarang.';
    } catch (error) {
      autoLiveRecap.checked = !enabled;
      showLiveError(error);
    } finally {
      autoLiveRecap.disabled = false;
      if (dialog.open && !$('settings-recaps').hidden && document.activeElement === document.body) autoLiveRecap.focus();
    }
  });
  const overlayProtection = $('overlay-protection');
  overlayProtection.disabled = true;
  function showProtectionError(error) {
    $('overlay-protection-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  void api.overlayProtection().then(enabled => {
    overlayProtection.checked = enabled;
    overlayProtection.disabled = false;
  }).catch(showProtectionError);
  overlayProtection.addEventListener('change', async () => {
    const enabled = overlayProtection.checked;
    overlayProtection.disabled = true;
    $('overlay-protection-error').textContent = $('overlay-protection-status').textContent = '';
    try {
      overlayProtection.checked = await api.setOverlayProtection(enabled);
      $('overlay-protection-status').textContent = enabled
        ? 'Panel disembunyikan dari tangkapan layar dan berbagi layar.'
        : 'Panel terlihat seperti biasa saat layar dibagikan.';
    } catch (error) {
      overlayProtection.checked = !enabled;
      showProtectionError(error);
    } finally {
      overlayProtection.disabled = false;
      if (dialog.open && !$('settings-appearance').hidden && document.activeElement === document.body) overlayProtection.focus();
    }
  });
  const overlayOpacity = $('overlay-opacity');
  function showOverlayUiError(error) {
    $('overlay-opacity-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  function renderOverlayActions(actions) {
    $('overlay-action-list').replaceChildren(...actions.map(action => {
      const li = document.createElement('li');
      const text = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = action.label;
      const detail = document.createElement('small');
      detail.textContent = action.prompt;
      text.append(name, detail);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Hapus';
      remove.className = 'danger-button';
      remove.setAttribute('aria-label', `Hapus tombol ${action.label}`);
      remove.addEventListener('click', async () => {
        if (!confirm(`Hapus tombol "${action.label}" dari panel?`)) return;
        $('overlay-action-error').textContent = '';
        try {
          renderOverlayActions(await api.removeOverlayAction(action.id));
          $('overlay-action-status').textContent = 'Tombol kustom dihapus.';
        } catch (error) {
          $('overlay-action-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
        }
      });
      li.append(text, remove);
      return li;
    }));
  }
  async function refreshOverlayUi() {
    const [opacity, actions] = await Promise.all([api.overlayOpacity(), api.overlayActions()]);
    overlayOpacity.value = opacity;
    $('overlay-opacity-value').textContent = `${opacity}%`;
    renderOverlayActions(actions);
  }
  overlayOpacity.addEventListener('input', () => {
    $('overlay-opacity-value').textContent = `${overlayOpacity.value}%`;
  });
  overlayOpacity.addEventListener('change', async () => {
    $('overlay-opacity-status').textContent = '';
    $('overlay-opacity-error').textContent = '';
    try {
      const opacity = await api.setOverlayOpacity(Number(overlayOpacity.value));
      overlayOpacity.value = opacity;
      $('overlay-opacity-value').textContent = `${opacity}%`;
      $('overlay-opacity-status').textContent = 'Kepekatan panel disimpan.';
    } catch (error) {
      showOverlayUiError(error);
      void refreshOverlayUi().catch(showOverlayUiError);
    }
  });
  $('overlay-action-form').addEventListener('submit', async event => {
    event.preventDefault();
    $('overlay-action-status').textContent = '';
    $('overlay-action-error').textContent = '';
    try {
      const action = await api.addOverlayAction($('overlay-action-label').value, $('overlay-action-prompt').value);
      renderOverlayActions(await api.overlayActions());
      $('overlay-action-label').value = '';
      $('overlay-action-prompt').value = '';
      $('overlay-action-status').textContent = `Tombol "${action.label}" ditambahkan.`;
    } catch (error) {
      $('overlay-action-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    }
  });
  void refreshOverlayUi().catch(showOverlayUiError);
  const audioInput = $('audio-input-device');
  const audioLevel = $('audio-level');
  const micDeviceKey = 'sela-microphone-device';
  let audioTest;
  async function refreshAudioInputs() {
    const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
    const inputs = devices.filter(device => device.kind === 'audioinput');
    const saved = localStorage.getItem(micDeviceKey) ?? '';
    audioInput.replaceChildren(new Option('Default sistem', ''),
      ...inputs.map((device, index) => new Option(device.label || `Mikrofon ${index + 1}`, device.deviceId)));
    audioInput.value = [...audioInput.options].some(option => option.value === saved) ? saved : '';
    $('audio-device-error').textContent = '';
  }
  audioInput.addEventListener('change', () => {
    if (audioInput.value) localStorage.setItem(micDeviceKey, audioInput.value);
    else localStorage.removeItem(micDeviceKey);
  });
  $('audio-device-refresh').addEventListener('click', () => { void refreshAudioInputs(); });
  $('audio-test-mic').addEventListener('click', async () => {
    if (audioTest) return;
    const button = $('audio-test-mic');
    button.disabled = true;
    $('audio-device-error').textContent = '';
    $('audio-device-status').textContent = 'Menguji mikrofon… bicara atau bunyikan suara.';
    try {
      const deviceId = audioInput.value;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true, video: false,
      });
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      let peak = 0;
      const data = new Uint8Array(analyser.fftSize);
      const timer = setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const value of data) sum += ((value - 128) / 128) ** 2;
        const level = Math.min(100, Math.round(Math.sqrt(sum / data.length) * 180));
        peak = Math.max(peak, level);
        audioLevel.value = level;
      }, 80);
      audioTest = {
        async stop() {
          clearInterval(timer);
          for (const track of stream.getTracks()) track.stop();
          await context.close().catch(() => {});
          audioLevel.value = 0;
          $('audio-device-status').textContent = `Tes mikrofon selesai. Level tertinggi ${peak}%.`;
        },
      };
      setTimeout(async () => {
        if (!audioTest) return;
        const current = audioTest;
        audioTest = undefined;
        await current.stop();
        button.disabled = false;
      }, 3_000);
    } catch (error) {
      audioTest = undefined;
      button.disabled = false;
      $('audio-device-status').textContent = '';
      const message = ['NotAllowedError', 'AbortError'].includes(error.name)
        ? 'Izin mikrofon ditolak atau dibatalkan.' : error.message;
      $('audio-device-error').textContent = message;
    }
  });
  void refreshAudioInputs();
  const mcpEnabled = $('mcp-enabled');
  async function refreshMcp() {
    const state = await api.mcpStatus();
    mcpEnabled.checked = state.enabled;
    $('mcp-url').value = state.url;
    $('mcp-token').value = state.token;
    $('mcp-details').hidden = !state.token;
    $('mcp-status').textContent = state.running
      ? `MCP server aktif di ${state.url}.`
      : state.enabled ? (state.error || 'MCP server belum berjalan.') : 'MCP server lokal nonaktif.';
  }
  function showMcpError(error) {
    $('mcp-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  mcpEnabled.addEventListener('change', async () => {
    const enabled = mcpEnabled.checked;
    mcpEnabled.disabled = true;
    $('mcp-error').textContent = '';
    try {
      await api.configureMcp(enabled);
      await refreshMcp();
      $('mcp-status').textContent = enabled ? 'MCP server lokal aktif.' : 'MCP server lokal dimatikan.';
    } catch (error) {
      mcpEnabled.checked = !enabled;
      showMcpError(error);
    } finally {
      mcpEnabled.disabled = false;
    }
  });
  $('mcp-copy-url').addEventListener('click', async () => {
    try { await api.copyText($('mcp-url').value); $('mcp-status').textContent = 'URL MCP disalin.'; }
    catch (error) { showMcpError(error); }
  });
  $('mcp-copy-token').addEventListener('click', async () => {
    try { await api.copyText($('mcp-token').value); $('mcp-status').textContent = 'Token MCP disalin.'; }
    catch (error) { showMcpError(error); }
  });
  $('mcp-rotate').addEventListener('click', async () => {
    if (!confirm('Ganti token MCP? Klien yang memakai token lama berhenti terhubung sampai diperbarui.')) return;
    $('mcp-error').textContent = '';
    try {
      await api.rotateMcp();
      await refreshMcp();
      $('mcp-status').textContent = 'Token MCP diganti. Perbarui klien yang memakai token lama.';
    } catch (error) { showMcpError(error); }
  });
  void refreshMcp().catch(showMcpError);
  async function runProviderTest(section, button) {
    button.disabled = true;
    const status = $(`${section}-test-status`);
    status.textContent = 'Menguji koneksi…';
    try {
      const result = await api.testProvider(section);
      status.textContent = result.message;
    } catch (error) {
      status.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally {
      button.disabled = false;
    }
  }
  $('llm-test').addEventListener('click', () => { void runProviderTest('llm', $('llm-test')); });
  $('speech-test').addEventListener('click', () => { void runProviderTest('speech', $('speech-test')); });
  async function open(section, trigger) {
    if (dialog.open) return;
    selectSection(section);
    dialog.showModal();
    navigation.find(button => button.dataset.settings === section)?.focus();
    dialog.addEventListener('close', () => {
      $('llm-key').value = $('llm-fallback-key').value = $('speech-key').value = '';
      trigger.focus();
    }, { once: true });
    if (section === 'shortcuts') refreshShortcuts();
    try { showSettings(await api.providers()); } catch (error) { showError(error); }
    if (section === 'appearance') void refreshOverlayUi().catch(showOverlayUiError);
    if (section === 'speech') void refreshAudioInputs().catch(() => {});
    if (section === 'connectors') void refreshMcp().catch(showMcpError);
  }
  $('open-settings').addEventListener('click', event => void open('llm', event.currentTarget));
  $('setup-audio').addEventListener('click', event => void open('speech', event.currentTarget));
  $('setup-calendar').addEventListener('click', event => void open('calendar', event.currentTarget));
  $('setup-connector').addEventListener('click', () => {
    $('share-dialog').close();
    void open('connectors', $('share-notes'));
  });
  api.onOpenSettings(section => {
    const allowed = ['llm', 'speech', 'modes', 'recaps', 'appearance', 'shortcuts', 'calendar', 'phone', 'connectors'];
    void open(allowed.includes(section) ? section : 'llm', $('open-settings'));
  });
  for (const button of navigation) button.addEventListener('click', () => {
    selectSection(button.dataset.settings);
    if (button.dataset.settings === 'shortcuts') refreshShortcuts();
  });
  $('llm-preset').addEventListener('change', () => {
    const url = $('llm-preset').value;
    if (!url) return;
    $('llm-kind').value = 'cloud';
    $('llm-url').value = url;
    $('llm-key').value = '';
    updateInputs();
  });
  $('llm-kind').addEventListener('change', () => {
    $('llm-url').value = $('llm-kind').value === values?.llm.kind ? values.llm.baseUrl
      : $('llm-kind').value === 'local' ? 'http://127.0.0.1:11434/v1' : '';
    $('llm-model').value = $('llm-kind').value === values?.llm.kind ? values.llm.model : '';
    $('llm-key').value = '';
    updateInputs();
  });
  $('llm-url').addEventListener('input', updateInputs);
  $('llm-model-fetch').addEventListener('click', async () => {
    const button = $('llm-model-fetch');
    const status = $('llm-model-status');
    button.disabled = true;
    status.textContent = 'Memuat daftar model…';
    try {
      const kind = $('llm-kind').value;
      const key = $('llm-key').value;
      const storedKey = values?.llm.kind === kind && values.llm.hasKey &&
        values.llm.baseUrl === $('llm-url').value.trim();
      if (kind === 'cloud' && !key && !storedKey) throw new Error('Isi API key dulu, atau simpan key lalu muat ulang daftar.');
      const names = await api.providerModels({
        kind: kind === 'local' ? 'local' : 'cloud',
        baseUrl: $('llm-url').value, model: $('llm-model').value, key,
      });
      $('llm-model-options').replaceChildren(...names.map(name => new Option(name, name)));
      if (!$('llm-model').value && names.length) $('llm-model').value = names[0];
      status.textContent = `${names.length} model tersedia. Klik kolom ID model untuk memilih, atau ketik sendiri.`;
    } catch (error) {
      status.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally {
      button.disabled = false;
    }
  });
  $('llm-fallback-kind').addEventListener('change', () => {
    const kind = $('llm-fallback-kind').value;
    if (kind !== values?.llm?.fallback?.kind) {
      $('llm-fallback-url').value = kind === 'local' ? 'http://127.0.0.1:11434/v1' : kind === 'cloud' ? '' : '';
      $('llm-fallback-model').value = '';
    }
    $('llm-fallback-key').value = '';
    updateInputs();
  });
  $('llm-fallback-url').addEventListener('input', updateInputs);
  $('speech-kind').addEventListener('change', () => {
    $('speech-key').value = '';
    if ($('speech-kind').value === 'whisper' && !$('speech-endpoint').value) {
      $('speech-endpoint').value = 'http://127.0.0.1:8080/inference';
    }
    updateInputs();
  });
  $('speech-base-url').addEventListener('input', updateInputs);
  $('speech-model').addEventListener('input', updateInputs);

  for (const section of ['llm', 'speech']) {
    $(`${section}-settings`).addEventListener('submit', async event => {
      event.preventDefault();
      if (saving) return;
      const submit = event.submitter ?? event.currentTarget.querySelector('button');
      saving = true;
      submit.disabled = true;
      $('settings-status').textContent = 'Menyimpan pengaturan...';
      $('settings-error').textContent = '';
      try {
        const inputs = { kind: $(`${section}-kind`).value, key: $(`${section}-key`).value };
        if (section === 'llm') Object.assign(inputs, {
          baseUrl: $('llm-url').value, model: $('llm-model').value,
          backgroundModel: $('llm-background-model').value, responseLanguage: $('llm-language').value,
          fallbackKind: $('llm-fallback-kind').value,
          fallbackBaseUrl: $('llm-fallback-url').value,
          fallbackModel: $('llm-fallback-model').value,
          fallbackKey: $('llm-fallback-key').value,
        });
        else {
          inputs.endpoint = $('speech-endpoint').value;
          inputs.baseUrl = $('speech-base-url').value;
          inputs.model = $('speech-model').value;
          inputs.dictionary = $('speech-dictionary').value;
        }
        showSettings(await api.saveProvider(section, inputs));
        if (section === 'llm') onModelSaved();
        $('settings-status').textContent = 'Pengaturan tersimpan.';
      } catch (error) {
        $('settings-status').textContent = '';
        showError(error);
      } finally {
        saving = false;
        submit.disabled = false;
      }
    });
  }
}
