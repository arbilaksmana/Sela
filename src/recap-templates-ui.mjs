const $ = id => document.getElementById(id);
const api = window.sela;
const form = $('custom-template-form');
const list = $('custom-template-list');
const status = $('custom-template-status');
const error = $('custom-template-error');
let busy = false;

const message = failure => failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '');

function render(templates) {
  list.replaceChildren(...templates.map(template => {
    const item = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `${template.title} · ${template.sections.join('; ')}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Hapus';
    remove.className = 'danger-button';
    remove.setAttribute('aria-label', `Hapus templat ${template.title}`);
    remove.addEventListener('click', async () => {
      if (busy) return;
      if (!confirm(`Hapus templat "${template.title}"? Rapat yang memakainya kembali ke templat Umum.`)) return;
      busy = true;
      remove.disabled = true;
      status.textContent = 'Menghapus templat...';
      error.textContent = '';
      try {
        render(await api.removeCustomTemplate(template.id));
        status.textContent = 'Templat kustom dihapus.';
      } catch (failure) {
        status.textContent = '';
        error.textContent = message(failure);
        remove.disabled = false;
      } finally {
        busy = false;
        if (document.activeElement === document.body || !document.activeElement?.isConnected) {
          $('custom-template-title').focus();
        }
      }
    });
    item.append(text, remove);
    return item;
  }));
}

async function refresh() {
  try { render(await api.customTemplates()); }
  catch (failure) { error.textContent = message(failure); }
}
void refresh();

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const sections = $('custom-template-sections').value.split(';').map(section => section.trim()).filter(Boolean);
  busy = true;
  const submit = event.submitter ?? $('custom-template-save');
  submit.disabled = true;
  status.textContent = 'Menyimpan templat...';
  error.textContent = '';
  try {
    await api.addCustomTemplate({
      title: $('custom-template-title').value,
      context: $('custom-template-context').value,
      sections,
    });
    form.reset();
    render(await api.customTemplates());
    status.textContent = 'Templat kustom disimpan.';
    $('custom-template-title').focus();
  } catch (failure) {
    status.textContent = '';
    error.textContent = message(failure);
  } finally {
    busy = false;
    submit.disabled = false;
  }
});
