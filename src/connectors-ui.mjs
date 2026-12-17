const $ = id => document.getElementById(id);
const api = window.sela;
const dialog = $('share-dialog');
let changing = false;
let sending = false;
let meeting;
let destination;

function showFields() {
  const notion = $('connector-kind').value === 'notion';
  $('notion-fields').hidden = !notion;
  $('notion-page').required = notion;
  $('connector-secret-label').textContent = notion ? 'Token integrasi Notion' : 'URL webhook HTTPS';
  $('connector-url').inputMode = notion ? 'text' : 'url';
}

function render(config) {
  $('connector-state').textContent = config ? `Tujuan tersimpan: ${config.host}` : 'Belum ada tujuan tersimpan.';
  $('connector-clear').hidden = !config;
  if (config) $('connector-kind').value = config.kind;
  $('notion-page').value = config?.pageId ?? '';
  showFields();
}

function friendly(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
}

async function change(task) {
  if (changing) return;
  changing = true;
  const buttons = $('connector-form').querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  $('connector-error').textContent = $('connector-status').textContent = '';
  try { await task(); }
  catch (error) { $('connector-error').textContent = friendly(error); }
  finally {
    changing = false;
    for (const button of buttons) button.disabled = false;
  }
}

$('connector-form').addEventListener('submit', event => {
  event.preventDefault();
  void change(async () => {
    render(await api.saveConnector($('connector-kind').value, $('connector-url').value, $('notion-page').value));
    $('connector-url').value = '';
    $('connector-status').textContent = 'Tujuan disimpan. Belum ada catatan yang dikirim.';
  });
});
$('connector-kind').addEventListener('change', () => {
  $('connector-url').value = '';
  showFields();
});
$('connector-clear').addEventListener('click', () => {
  if (!confirm('Lepas tujuan konektor dari Sela? Catatan yang sudah dikirim tidak ditarik kembali.')) return;
  void change(async () => {
    await api.clearConnector();
    render(null);
    $('connector-url').focus();
  });
});
$('settings').addEventListener('close', () => { $('connector-url').value = ''; });
void change(async () => render(await api.connector()));

export async function openShare(meetingId, notes, recap) {
  destination = await api.connector();
  meeting = meetingId;
  $('share-destination').textContent = destination?.kind === 'notion'
    ? `Tujuan: halaman Notion ${destination.pageId}. Pengiriman membuat subhalaman baru.`
    : destination ? `Tujuan: ${destination.host}. Catatan akan dikirim keluar dari perangkat ini.`
      : 'Belum ada tujuan. Atur konektor terlebih dahulu.';
  $('share-preview').textContent = destination ? notes.trim().slice(0, 400) + (notes.trim().length > 400 ? '…' : '') : '';
  $('share-status').textContent = $('share-error').textContent = '';
  $('share-transcript').checked = false;
  const showRecap = destination && recap?.state === 'ready';
  $('share-recap').checked = Boolean(showRecap) && !notes.trim();
  $('share-recap-field').hidden = !showRecap;
  $('share-recap-preview').hidden = !showRecap;
  $('share-recap-preview').open = false;
  $('share-recap-text').textContent = showRecap ? recap.body : '';
  $('share-transcript-field').hidden = destination?.kind !== 'webhook';
  $('share-form').hidden = !destination;
  $('setup-connector').hidden = Boolean(destination);
  dialog.showModal();
}

$('share-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (sending || !destination) return;
  sending = true;
  const button = event.submitter ?? $('share-form').querySelector('button');
  button.disabled = true;
  $('share-status').textContent = 'Mengirim catatan…';
  $('share-error').textContent = '';
  try {
    await api.sendNotes(meeting, destination.id, $('share-transcript').checked, $('share-recap').checked);
    $('share-status').textContent = 'Catatan diterima konektor.';
    button.disabled = true;
  } catch (error) {
    $('share-status').textContent = '';
    $('share-error').textContent = friendly(error);
    button.disabled = false;
    button.focus();
  } finally { sending = false; }
});
dialog.addEventListener('cancel', event => { if (sending) event.preventDefault(); });
dialog.querySelector('.settings-header form').addEventListener('submit', event => { if (sending) event.preventDefault(); });
dialog.addEventListener('close', () => {
  $('share-form').querySelector('button').disabled = false;
  if (!$('settings').open) $('share-notes').focus();
});
