const $ = id => document.getElementById(id);
const api = window.sela;
const dialog = $('profile');
const trigger = $('open-profile');
const dates = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
const taskLabels = new Map([
  ['match', 'Skor kecocokan'], ['role', 'Analisis peran'], ['letter', 'Surat lamaran'],
  ['negotiation', 'Negosiasi'], ['company', 'Ringkasan perusahaan'],
]);
let view;
let busy = false;

function formatPreparation({ structured, answer }) {
  if (!structured) return answer;
  const lines = [`Skor kecocokan: ${structured.score}/100`];
  if (structured.summary) lines.push('', structured.summary);
  for (const [label, items] of [
    ['Terpenuhi', structured.matched], ['Sebagian', structured.partial],
    ['Belum ada bukti', structured.missing], ['Langkah berikutnya', structured.next],
  ]) {
    if (items.length) lines.push('', label, ...items.map(item => `- ${item}`));
  }
  return lines.join('\n');
}

function render(state) {
  const role = $('role-text');
  if (!view || role.value === view.role || state.role !== view.role) role.value = state.role;
  view = state;
  $('profile-enabled').checked = state.enabled;
  const suggestions = state.projectSuggestions ?? [];
  $('profile-suggestions').hidden = suggestions.length === 0;
  $('profile-suggestion-list').replaceChildren(...suggestions.map(url => {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = url;
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = 'Tambahkan';
    add.setAttribute('aria-label', `Tambahkan proyek ${url}`);
    add.addEventListener('click', async () => {
      const added = await run('Membaca repositori GitHub publik...', () => api.importProfileProject(url));
      if (added) $('profile-url').focus(); else add.focus();
    });
    item.append(label, add);
    return item;
  }));
  $('prep-history').replaceChildren(...(state.preparations ?? []).map(entry => {
    const item = document.createElement('li');
    const label = taskLabels.get(entry.task) ?? entry.task;
    const when = dates.format(new Date(entry.created_at));
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = `${label} · ${when}`;
    open.setAttribute('aria-label', `Buka hasil ${label} ${when}`);
    open.addEventListener('click', async () => {
      if (busy) return;
      $('profile-error').textContent = '';
      try {
        const record = await api.profilePreparation(entry.id);
        $('prep-answer').textContent = formatPreparation(record);
        $('prep-answer').hidden = false;
        $('prep-answer').focus();
        $('profile-status').textContent = 'Hasil persiapan dari riwayat ditampilkan.';
      } catch (error) {
        $('profile-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      }
    });
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.textContent = 'Hapus';
    drop.className = 'danger-button';
    drop.setAttribute('aria-label', `Hapus riwayat ${label} ${when}`);
    drop.addEventListener('click', async () => {
      if (!confirm(`Hapus hasil persiapan "${label}"? Hasil yang dihapus tidak dapat dikembalikan.`)) return;
      const removed = await run('Menghapus riwayat persiapan...', () => api.removeProfilePreparation(entry.id));
      if (removed) ($('prep-history').querySelector('button') ?? $('prep-context')).focus();
      else drop.focus();
    });
    item.append(open, drop);
    return item;
  }));
  $('profile-list').replaceChildren(...state.sources.map(source => {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = source.name;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Hapus';
    button.className = 'danger-button';
    button.setAttribute('aria-label', `Hapus ${source.name}`);
    button.addEventListener('click', async () => {
      if (!confirm(`Hapus "${source.name}" dari profil?`)) return;
      await run('Menghapus sumber profil...', () => api.removeProfileSource(source.id));
      $('profile-enabled').focus();
    });
    item.append(name, button);
    return item;
  }));
}

async function run(message, task) {
  if (busy) return;
  busy = true;
  const disabled = Array.from(dialog.querySelectorAll('button, input, textarea')).filter(control => !control.closest('.settings-header'));
  for (const control of disabled) control.disabled = true;
  $('profile-error').textContent = '';
  $('profile-status').textContent = message;
  try {
    const result = await task();
    if (Array.isArray(result)) {
      renderCompanies(result);
      $('profile-status').textContent = result.length ? `${result.length} hasil. Pilih satu sumber.` : 'Tidak ada hasil yang cocok.';
    } else if (typeof result === 'string') {
      $('prep-answer').textContent = result;
      $('prep-answer').hidden = false;
      $('prep-answer').focus();
      $('profile-status').textContent = 'Hasil persiapan tersedia.';
    } else if (result && typeof result.answer === 'string') {
      if (result.profile) render(result.profile);
      $('prep-answer').textContent = formatPreparation(result);
      $('prep-answer').hidden = false;
      $('prep-answer').focus();
      $('profile-status').textContent = 'Hasil persiapan tersedia.';
    } else {
      render(result);
      $('profile-status').textContent = 'Profil diperbarui.';
    }
    return true;
  } catch (error) {
    $('profile-error').textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    $('profile-status').textContent = '';
    if (view) $('profile-enabled').checked = view.enabled;
    return false;
  } finally {
    busy = false;
    for (const control of disabled) control.disabled = false;
  }
}

function renderCompanies(results) {
  $('company-results').replaceChildren(...results.map(({ key, title, description }) => {
    const item = document.createElement('li');
    const details = document.createElement('span');
    details.textContent = description ? `${title} · ${description}` : title;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Gunakan';
    button.setAttribute('aria-label', `Gunakan ${title}`);
    button.addEventListener('click', async () => {
      if (await run('Membaca artikel perusahaan…', () => api.saveCompany(key))) {
        $('company-results').replaceChildren();
        $('company-query').focus();
      } else button.focus();
    });
    item.append(details, button);
    return item;
  }));
}

trigger.addEventListener('click', async () => {
  dialog.showModal();
  $('profile-status').textContent = '';
  $('profile-error').textContent = '';
  try {
    render(await api.profile());
  } catch (error) {
    $('profile-error').textContent = error.message;
  }
});
dialog.addEventListener('close', () => trigger.focus());
$('profile-enabled').addEventListener('change', () => {
  void run('Memperbarui konteks profil...', () => api.enableProfile($('profile-enabled').checked));
});
$('profile-resume').addEventListener('submit', async event => {
  event.preventDefault();
  const file = $('resume-file').files[0];
  if (!file) return;
  const saved = await run('Membaca CV...', async () => api.importResume(file.name, await file.arrayBuffer()));
  if (saved) $('resume-file').value = '';
  $('resume-file').focus();
});
$('profile-project').addEventListener('submit', async event => {
  event.preventDefault();
  const saved = await run('Membaca repositori GitHub publik...', () => api.importProfileProject($('profile-url').value));
  if (saved) $('profile-url').value = '';
  $('profile-url').focus();
});
$('profile-role').addEventListener('submit', async event => {
  event.preventDefault();
  await run('Menyimpan deskripsi pekerjaan...', () => api.saveRole($('role-text').value));
  $('role-text').focus();
});
$('profile-company').addEventListener('submit', async event => {
  event.preventDefault();
  const id = $('company-query');
  if (await run('Mencari perusahaan di Wikipedia…', () => api.searchCompany(id.value))) {
    ($('company-results').querySelector('button') ?? id).focus();
  } else id.focus();
});
for (const button of dialog.querySelectorAll('[data-prep]')) {
  button.addEventListener('click', async () => {
    $('prep-answer').hidden = true;
    const answered = await run('Menyiapkan jawaban...', () => api.prepareProfile(button.dataset.prep, $('prep-context').value));
    if (!answered) button.focus();
  });
}
