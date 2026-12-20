const $ = id => document.getElementById(id);
const api = window.sela;
let busy = false;
let expiry;

function hideCode() {
  clearTimeout(expiry);
  $('browser-code').value = '';
  $('browser-code-area').hidden = true;
}

function render(state) {
  $('browser-enable').checked = state.enabled;
  $('browser-controls').hidden = !state.enabled;
  $('browser-state').textContent = state.smart ? 'Browser terhubung · konteks coding aktif' : state.connected ? 'Browser terhubung'
    : state.enabled ? 'Menunggu pairing' : 'Tidak aktif';
}

async function run(task) {
  if (busy) return;
  busy = true;
  const controls = ['browser-enable', 'browser-pair', 'browser-reset', 'browser-copy'].map($);
  for (const control of controls) control.disabled = true;
  $('browser-error').textContent = $('browser-status').textContent = '';
  try { await task(); }
  catch (error) { $('browser-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''); }
  finally {
    busy = false;
    for (const control of controls) control.disabled = false;
  }
}

$('browser-enable').addEventListener('change', () => void run(async () => {
  hideCode();
  try { render(await api.configureBrowser($('browser-enable').checked)); }
  catch (error) { render(await api.browserStatus()); throw error; }
}));
$('browser-pair').addEventListener('click', () => void run(async () => {
  hideCode();
  const code = await api.pairBrowser();
  if (!$('settings').open || $('settings-phone').hidden) return;
  $('browser-code').value = code;
  $('browser-code-area').hidden = false;
  $('browser-code').focus();
  $('browser-code').select();
  expiry = setTimeout(() => {
    const focused = $('browser-code-area').contains(document.activeElement);
    hideCode();
    if (focused) $('browser-pair').focus();
    $('browser-status').textContent = 'Kode kedaluwarsa. Buat kode baru jika perlu.';
  }, 120_000);
}));
$('browser-copy').addEventListener('click', () => void run(async () => {
  await navigator.clipboard.writeText($('browser-code').value);
  $('browser-status').textContent = 'Kode disalin. Tempel di popup ekstensi.';
}));
$('browser-reset').addEventListener('click', () => {
  if (!confirm('Reset pairing browser? Ekstensi yang terhubung terputus dan perlu kode pairing baru.')) return;
  void run(async () => {
    hideCode();
    render(await api.resetBrowser());
    $('browser-status').textContent = 'Akses browser dicabut.';
  });
});
api.onBrowserPair(() => {
  const focused = $('browser-code-area').contains(document.activeElement);
  hideCode();
  if (focused) $('browser-pair').focus();
  void api.browserStatus().then(render).catch(() => {});
  $('browser-status').textContent = 'Browser berhasil dipasangkan.';
});
api.onBrowserStatus(render);
$('settings').addEventListener('close', hideCode);
for (const button of $('settings').querySelectorAll('[data-settings]:not([data-settings="phone"])')) button.addEventListener('click', hideCode);
void run(async () => { render(await api.browserStatus()); });
