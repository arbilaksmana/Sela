import { defaultShortcuts, shortcutKeys, shortcutModifiers } from './shortcuts.mjs';

const $ = id => document.getElementById(id);

export function initShortcutSettings(api) {
  const modifier = /Mac/i.test(navigator.platform) ? 'Cmd' : 'Ctrl';
  const captureEnabled = $('shortcut-capture-enabled');
  const status = $('shortcut-status');
  const error = $('shortcut-error');
  const buttons = [$('shortcut-save'), $('shortcut-defaults')];
  let busy = false;
  for (const action of ['overlay', 'capture']) {
    for (const key of shortcutKeys) $(`shortcut-${action}-key`).add(new Option(key, key));
    for (const value of shortcutModifiers) {
      $(`shortcut-${action}-modifiers`).add(new Option(value.replace('CommandOrControl', modifier).replaceAll('+', ' + '), value));
    }
  }
  $('coding-key').textContent = `${modifier} + Y`;

  function showChoice() { $('shortcut-capture-choice').hidden = !captureEnabled.checked; }
  captureEnabled.addEventListener('change', showChoice);
  function render(values) {
    captureEnabled.checked = Boolean(values.capture);
    for (const action of ['overlay', 'capture']) {
      const parts = (values[action] || 'CommandOrControl+Shift+Y').split('+');
      $(`shortcut-${action}-key`).value = parts.pop();
      $(`shortcut-${action}-modifiers`).value = parts.join('+');
    }
    showChoice();
    if (!values.active) return 'Pintasan global mulai berlaku saat rapat aktif.';
    if (!values.registered.overlay || (values.capture && !values.registered.capture)) {
      return 'Ada pintasan yang tidak tersedia. Ubah kombinasinya atau gunakan tombol Sela.';
    }
    return values.capture ? 'Pintasan global panel dan tangkap konteks aktif.' : 'Pintasan global panel aktif.';
  }
  render({ ...defaultShortcuts, active: false });

  async function run(task, saved = false) {
    if (busy) return;
    busy = true;
    const focus = document.activeElement;
    for (const button of buttons) button.disabled = true;
    try {
      error.textContent = '';
      const message = render(await task());
      status.textContent = saved ? `Pintasan disimpan. ${message}` : message;
    } catch (failure) {
      error.textContent = failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally {
      busy = false;
      for (const button of buttons) button.disabled = false;
      if (buttons.includes(focus) && document.activeElement === document.body && $('settings').open) focus.focus();
    }
  }

  $('shortcut-form').addEventListener('submit', event => {
    event.preventDefault();
    const value = action => `${$(`shortcut-${action}-modifiers`).value}+${$(`shortcut-${action}-key`).value}`;
    void run(() => api.saveShortcuts({ overlay: value('overlay'), capture: captureEnabled.checked ? value('capture') : '' }), true);
  });
  $('shortcut-defaults').addEventListener('click', () => { void run(() => api.saveShortcuts(defaultShortcuts), true); });
  return () => { void run(api.shortcuts); };
}
