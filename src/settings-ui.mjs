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
  const cloudSpeech = speechKind === 'groq' || speechKind === 'deepgram';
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
  $('speech-key-field').hidden = !cloudSpeech;
  const speechKey = values?.speech.kind === speechKind && values.speech.hasKey;
  $('speech-key').required = cloudSpeech && !speechKey;
  $('speech-key-hint').textContent = speechKey ? 'Kosongkan untuk memakai kunci yang tersimpan.' : 'Kunci dienkripsi di perangkat ini.';
}

function showSettings(next) {
  values = next;
  $('llm-kind').value = next.llm.kind;
  $('llm-url').value = next.llm.baseUrl;
  $('llm-model').value = next.llm.model;
  $('llm-fallback-kind').value = next.llm.fallback?.kind ?? 'none';
  $('llm-fallback-url').value = next.llm.fallback?.baseUrl ?? '';
  $('llm-fallback-model').value = next.llm.fallback?.model ?? '';
  $('llm-fallback-key').value = '';
  $('speech-kind').value = next.speech.kind;
  $('speech-endpoint').value = next.speech.endpoint;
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
  }
  $('open-settings').addEventListener('click', event => void open('llm', event.currentTarget));
  $('setup-audio').addEventListener('click', event => void open('speech', event.currentTarget));
  $('setup-calendar').addEventListener('click', event => void open('calendar', event.currentTarget));
  $('setup-connector').addEventListener('click', () => {
    $('share-dialog').close();
    void open('connectors', $('share-notes'));
  });
  api.onOpenSettings(() => void open('llm', $('open-settings')));
  for (const button of navigation) button.addEventListener('click', () => {
    selectSection(button.dataset.settings);
    if (button.dataset.settings === 'shortcuts') refreshShortcuts();
  });
  $('llm-kind').addEventListener('change', () => {
    $('llm-url').value = $('llm-kind').value === values?.llm.kind ? values.llm.baseUrl
      : $('llm-kind').value === 'local' ? 'http://127.0.0.1:11434/v1' : '';
    $('llm-model').value = $('llm-kind').value === values?.llm.kind ? values.llm.model : '';
    $('llm-key').value = '';
    updateInputs();
  });
  $('llm-url').addEventListener('input', updateInputs);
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
          fallbackKind: $('llm-fallback-kind').value,
          fallbackBaseUrl: $('llm-fallback-url').value,
          fallbackModel: $('llm-fallback-model').value,
          fallbackKey: $('llm-fallback-key').value,
        });
        else inputs.endpoint = $('speech-endpoint').value;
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
