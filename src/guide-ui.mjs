import { guideItems } from './setup-guide.mjs';

const api = window.sela;
const $ = id => document.getElementById(id);
const dialog = $('guide-dialog');

function render(items) {
  $('guide-list').replaceChildren(...items.map(item => {
    const li = document.createElement('li');
    li.className = 'guide-item';
    const text = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent = item.title;
    const badge = document.createElement('span');
    badge.className = item.done ? 'guide-badge done' : 'guide-badge';
    badge.textContent = item.done ? 'Siap' : 'Belum';
    const detail = document.createElement('p');
    detail.className = 'field-hint';
    detail.textContent = item.detail;
    text.append(heading, ' ', badge, detail);
    const action = document.createElement('button');
    action.type = 'button';
    action.textContent = item.action;
    action.addEventListener('click', () => {
      dialog.close();
      if (item.target?.section) void api.openSettings(item.target.section);
      else if (item.target?.profile) $('open-profile').click();
      else if (item.target?.start) document.querySelector('.launcher-start')?.click();
    });
    li.append(text, action);
    return li;
  }));
}

async function refresh() {
  $('guide-error').textContent = '';
  $('guide-status').textContent = 'Memeriksa kesiapan…';
  try {
    const state = await api.guideStatus();
    render(guideItems(state));
    $('guide-status').textContent = 'Periksa izin mikrofon dan audio sistem lewat tombol di atas.';
  } catch (error) {
    $('guide-status').textContent = '';
    $('guide-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
}

$('open-guide').addEventListener('click', event => {
  const trigger = event.currentTarget;
  if (!dialog.open) dialog.showModal();
  void refresh();
  dialog.addEventListener('close', () => trigger.focus(), { once: true });
});
$('guide-refresh').addEventListener('click', () => { void refresh(); });
