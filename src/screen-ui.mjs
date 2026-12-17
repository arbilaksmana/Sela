const $ = id => document.getElementById(id);
const api = window.sela;
const dialog = $('screen-dialog');
const canvas = $('screen-preview');
const keys = ['x', 'y', 'width', 'height'];
let image;
let start;
let meeting;
let revision = 0;
let busy = false;

function clearOcr() {
  $('screen-ocr-result').hidden = true;
  $('screen-ocr-text').value = '';
  $('screen-ocr-status').textContent = '';
}

function region() {
  return Object.fromEntries(keys.map(key => [key, $(`crop-${key}`).valueAsNumber]));
}

function draw() {
  if (!image) return;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { x, y, width, height } = region();
  if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > canvas.width || y + height > canvas.height) return;
  context.fillStyle = 'rgba(0, 0, 0, .6)';
  context.fillRect(0, 0, canvas.width, y);
  context.fillRect(0, y + height, canvas.width, canvas.height - y - height);
  context.fillRect(0, y, x, height);
  context.fillRect(x + width, y, canvas.width - x - width, height);
  context.lineWidth = Math.max(2, canvas.width / 275);
  context.strokeStyle = '#70baff';
  context.strokeRect(x, y, width, height);
}

function select(area) {
  for (const key of keys) $(`crop-${key}`).value = area[key];
  clearOcr();
  draw();
}

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(canvas.width, Math.round((event.clientX - bounds.left) * canvas.width / bounds.width))),
    y: Math.max(0, Math.min(canvas.height, Math.round((event.clientY - bounds.top) * canvas.height / bounds.height))),
  };
}

canvas.addEventListener('pointerdown', event => {
  if (!image || event.button !== 0) return;
  start = point(event);
  canvas.setPointerCapture(event.pointerId);
});
function drag(event) {
  if (!start) return;
  const end = point(event);
  const width = Math.abs(start.x - end.x);
  const height = Math.abs(start.y - end.y);
  if (width && height) select({ x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width, height });
}
canvas.addEventListener('pointermove', drag);
canvas.addEventListener('pointerup', event => { drag(event); start = undefined; });
canvas.addEventListener('pointercancel', () => { start = undefined; });
$('screen-crop-form').addEventListener('input', event => {
  if (event.target.id?.startsWith('crop-') || event.target.id === 'screen-ocr-language') clearOcr();
  draw();
});

async function run(message, task) {
  if (busy) return;
  busy = true;
  const savedRevision = revision;
  $('screen-status').textContent = message;
  $('screen-error').textContent = '';
  try { await task(() => dialog.open && savedRevision === revision); }
  catch (error) {
    if (dialog.open && savedRevision === revision) {
      $('screen-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    }
  } finally {
    if (revision === savedRevision) {
      $('screen-status').textContent = '';
      busy = false;
    }
  }
}

export function openScreen(id) {
  if (!id || dialog.open) return;
  revision++;
  meeting = id;
  clearOcr();
  $('screen-source').replaceChildren(new Option('Pilih layar atau jendela', ''));
  $('screen-crop-form').hidden = true;
  dialog.showModal();
  void run('Mencari sumber gambar…', async current => {
    const sources = await api.screenSources(meeting);
    if (!current()) return;
    if (!sources.length) throw new Error('Tidak ada sumber gambar. Periksa izin tangkapan layar perangkat.');
    $('screen-source').append(...sources.map(source => new Option(source.name, source.id)));
    $('screen-source').focus();
  });
}

$('screen-source-form').addEventListener('submit', event => {
  event.preventDefault();
  void run('Menyiapkan pratinjau…', async current => {
    $('screen-crop-form').hidden = true;
    clearOcr();
    const source = await api.screenPreview(meeting, $('screen-source').value);
    if (!current()) return;
    const next = new Image();
    next.src = source.data;
    await next.decode();
    if (!current()) return;
    image = next;
    canvas.width = source.width;
    canvas.height = source.height;
    $('crop-x').max = source.width - 1;
    $('crop-y').max = source.height - 1;
    $('crop-width').max = source.width;
    $('crop-height').max = source.height;
    select({ x: 0, y: 0, width: source.width, height: source.height });
    $('screen-crop-form').hidden = false;
    $('crop-x').focus();
  });
});
$('screen-crop-form').addEventListener('submit', event => {
  event.preventDefault();
  if (event.submitter?.value === 'local-ocr') {
    void run('Membaca teks di perangkat ini…', async current => {
      clearOcr();
      const area = region();
      const language = $('screen-ocr-language').value;
      const text = await api.readScreenText(meeting, area, language);
      if (!current()) return;
      const now = region();
      if (keys.some(key => area[key] !== now[key]) || language !== $('screen-ocr-language').value) {
        $('screen-ocr-status').textContent = 'Area atau bahasa berubah. Baca lagi untuk melihat hasil terbaru.';
        return;
      }
      if (!text) {
        $('screen-ocr-status').textContent = 'Tidak ada teks yang terbaca. Coba perbesar teks atau pilih area lain.';
        return;
      }
      $('screen-ocr-text').value = text;
      $('screen-ocr-result').hidden = false;
      $('screen-ocr-status').textContent = 'Teks siap disalin.';
      $('screen-ocr-text').focus();
    });
    return;
  }
  void run('Melampirkan potongan…', async current => {
    await api.attachScreen(meeting, region());
    if (!current()) return;
    dialog.close('attached');
    if (event.submitter?.value === 'vision') {
      $('question').value = 'Salin teks yang terlihat pada gambar. Pertahankan urutan dan tandai bagian yang tidak terbaca.';
    }
    $('question').focus();
  });
});
$('screen-ocr-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('screen-ocr-text').value);
    if (dialog.open) $('screen-ocr-status').textContent = 'Teks disalin.';
  } catch {
    if (dialog.open) {
      $('screen-ocr-text').select();
      $('screen-ocr-status').textContent = 'Pilih Salin dari menu perangkat untuk menyalin teks.';
    }
  }
});
dialog.addEventListener('close', () => {
  revision++;
  busy = false;
  image = start = meeting = undefined;
  clearOcr();
  canvas.width = canvas.height = 0;
  void api.cancelScreen().catch(() => {});
  if (dialog.returnValue !== 'attached') $('open-screen').focus();
  dialog.returnValue = '';
});
