import { parseSkillMarkdown } from './skill-import.mjs';

const $ = id => document.getElementById(id);
const api = window.sela;
let mode;
let busy = false;
const selector = $('mode-manage');

function render(item, reset = true) {
  mode = item;
  $('custom-mode').hidden = Boolean(item?.builtin);
  $('custom-mode-remove').hidden = !item;
  if (reset) {
    $('custom-mode-name').value = item?.builtin ? '' : item?.name ?? '';
    $('custom-mode-prompt').value = item?.prompt ?? '';
    $('mode-reference').value = '';
  }
  $('mode-references').hidden = !item;
  $('mode-file-list').replaceChildren(...(item?.files ?? []).map(file => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = file.name;
    const remove = document.createElement('button');
    remove.textContent = 'Lepas';
    remove.className = 'danger-button';
    remove.setAttribute('aria-label', `Lepas ${file.name}`);
    remove.addEventListener('click', () => {
      if (!confirm(`Lepas "${file.name}" dari mode ini?`)) return;
      void run(async () => render(await api.unlinkModeFile(item.id, file.id), false), 'File dilepas.', () => $('mode-reference'));
    });
    li.append(name, remove);
    return li;
  }));
}

async function refresh(id) {
  const options = await api.modeOptions();
  selector.replaceChildren(...options.map(({ id, name }) => new Option(name, id)), new Option('Buat mode sendiri…', ''));
  selector.value = id;
  render(id ? await api.modeDetails(id) : undefined);
}

async function run(task, success = '', fallback = () => selector) {
  if (busy) return;
  busy = true;
  const section = $('settings-modes');
  const focus = document.activeElement;
  const controls = section.querySelectorAll('input, select, button, textarea');
  for (const control of controls) control.disabled = true;
  $('mode-error').textContent = $('mode-status').textContent = '';
  try {
    await task();
    $('mode-status').textContent = success;
  } catch (error) {
    $('mode-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    busy = false;
    for (const control of controls) control.disabled = false;
    if (section.contains(focus) || !focus.isConnected) {
      const target = focus.isConnected && !focus.closest('[hidden]') ? focus : fallback();
      if (!target.closest('[hidden], dialog:not([open])')) target.focus();
    }
  }
}

selector.addEventListener('change', () => void run(async () => render(selector.value ? await api.modeDetails(selector.value) : undefined)));
$('custom-mode').addEventListener('submit', event => {
  event.preventDefault();
  void run(async () => {
    const updated = await api.saveMode(mode?.id ?? '', $('custom-mode-name').value, $('custom-mode-prompt').value);
    await refresh(updated.id);
  }, 'Mode disimpan.');
});
$('custom-mode-remove').addEventListener('click', () => {
  if (!mode || !confirm(`Hapus mode "${mode.name}" dan referensinya?`)) return;
  void run(async () => { await api.removeMode(mode.id); await refresh('general'); }, 'Mode dihapus.');
});
 $('mode-references').addEventListener('submit', event => {
  event.preventDefault();
  if (!mode || busy) return;
  const file = $('mode-reference').files[0];
  if (!file) return;
  void run(async () => {
    if (file.size > 4_000_000) throw new Error('Pilih file tidak lebih besar dari 4 MB.');
    render(await api.attachModeFile(mode.id, file.name, await file.arrayBuffer()), false);
    $('mode-reference').value = '';
  }, 'File ditambahkan.');
});
$('skill-import').addEventListener('submit', event => {
  event.preventDefault();
  if (busy) return;
  const file = $('skill-file').files[0];
  if (!file) return;
  void run(async () => {
    if (file.size > 100_000) throw new Error('File skill terlalu besar. Maksimum 100 KB.');
    const skill = parseSkillMarkdown(await file.text(), file.name);
    const saved = await api.saveMode('', skill.name, skill.prompt);
    await refresh(saved.id);
    $('skill-file').value = '';
    $('skill-status').textContent = `Skill "${skill.name}" ditambahkan. Panggil dengan /${skill.name.toLowerCase().replace(/\s+/g, '-')} di awal pertanyaan.`;
  }, '');
});
void run(() => refresh('general'));
