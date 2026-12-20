const $ = id => document.getElementById(id);
const api = window.sela;
let busy = false;

function hideCode() {
  $('phone-qr').removeAttribute('src');
  $('phone-link').value = '';
  $('phone-details').hidden = true;
  $('phone-show').textContent = 'Tampilkan kode';
  $('phone-show').setAttribute('aria-expanded', 'false');
}

function render(state) {
  const address = $('phone-address').value;
  $('phone-enabled').checked = state.enabled;
  $('phone-lan').checked = state.lan;
  $('phone-lan').disabled = !state.enabled;
  $('phone-pairing').hidden = !state.enabled;
  $('phone-address').replaceChildren(...state.addresses.map(value => new Option(value, value)));
  $('phone-address').value = state.addresses.includes(address) && (address !== '127.0.0.1' || !state.lan)
    ? address : (state.addresses.find(value => value !== '127.0.0.1') ?? '127.0.0.1');
  $('phone-server').textContent = state.enabled ? `Port ${state.port} · ${state.lan ? 'Jaringan lokal' : 'Komputer ini saja'}` : 'Tidak aktif';
}

async function run(action) {
  if (busy) return;
  busy = true;
  $('phone-error').textContent = '';
  $('phone-status').textContent = '';
  try { await action(); }
  catch (error) {
    $('phone-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    render(await api.phoneStatus());
  } finally { busy = false; }
}

for (const id of ['phone-enabled', 'phone-lan']) {
  $(id).addEventListener('change', () => void run(async () => {
    const enabled = $('phone-enabled').checked;
    const lan = $('phone-lan').checked;
    hideCode();
    render(await api.configurePhone(enabled, lan));
  }));
}
$('phone-show').addEventListener('click', () => void run(async () => {
  if (!$('phone-details').hidden) { hideCode(); return; }
  const code = await api.pairPhone($('phone-address').value);
  if (!$('settings').open || $('settings-phone').hidden) return;
  $('phone-qr').src = code.qr;
  $('phone-link').value = code.link;
  $('phone-details').hidden = false;
  $('phone-show').textContent = 'Sembunyikan kode';
  $('phone-show').setAttribute('aria-expanded', 'true');
}));
$('phone-address').addEventListener('change', hideCode);
$('phone-reset').addEventListener('click', () => {
  if (!confirm('Reset pairing Phone Mirror? Semua ponsel yang terhubung terputus dan perlu memindai kode baru.')) return;
  void run(async () => {
    hideCode();
    render(await api.resetPhone());
    $('phone-status').textContent = 'Tautan lama dicabut. Pindai kode baru untuk terhubung lagi.';
  });
});
$('phone-copy').addEventListener('click', () => void run(async () => {
  await navigator.clipboard.writeText($('phone-link').value);
  $('phone-status').textContent = 'Tautan disalin.';
}));
$('settings').addEventListener('close', hideCode);
for (const nav of $('settings').querySelectorAll('[data-settings]:not([data-settings="phone"])')) nav.addEventListener('click', hideCode);
void run(async () => { render(await api.phoneStatus()); });
