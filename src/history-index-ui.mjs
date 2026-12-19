const $ = id => document.getElementById(id);

export function initHistoryIndex(api) {
  const form = $('history-index-form');
  const endpoint = $('history-index-endpoint');
  const model = $('history-index-model');
  const key = $('history-index-key');
  const build = $('history-index-build');
  const disable = $('history-index-disable');
  const status = $('history-index-state');
  const error = $('history-index-error');
  let busy = false;
  let state;

  function render(next, updateFields = false) {
    state = next;
    disable.hidden = !next.config;
    build.textContent = next.config ? 'Simpan dan lanjutkan indeks' : 'Aktifkan indeks';
    if (updateFields && next.config) {
      endpoint.value = next.config.endpoint.replace(/\/embeddings$/, '');
      model.value = next.config.model;
    }
    status.textContent = !next.config ? 'Indeks embedding belum aktif. Tanya riwayat memakai kata kunci.'
      : next.working ? `Mengindeks rapat: ${next.indexed} dari ${next.total}.`
        : `Indeks embedding: ${next.indexed} dari ${next.total} rapat.`;
    error.textContent = next.error ? `${next.error} Tanya riwayat tetap bisa memakai kata kunci.` : '';
  }
  function showError(failure) {
    error.textContent = failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  }
  async function configure(config, trigger) {
    if (busy) return;
    busy = build.disabled = disable.disabled = true;
    error.textContent = '';
    try { render(await api.configureHistoryIndex(config), true); }
    catch (failure) { showError(failure); }
    finally {
      busy = build.disabled = disable.disabled = false;
      if (!$('settings-recaps').hidden && $('settings').open && document.activeElement === document.body) {
        (trigger.hidden ? build : trigger).focus();
      }
    }
  }
  api.onHistoryIndex(next => render(next, !state));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const input = { endpoint: endpoint.value, model: model.value, key: key.value };
    void configure(input, build).finally(() => { key.value = ''; });
  });
  disable.addEventListener('click', () => { void configure(null, disable); });
  void api.historyIndexState().then(next => { if (!state) render(next, true); }).catch(showError);
}
