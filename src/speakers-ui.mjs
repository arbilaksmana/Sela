import { renameSpeaker, transcriptSpeakers } from './speaker-labels.mjs';

const $ = id => document.getElementById(id);
const api = window.sela;

export function initSpeakers(current, persist) {
  const trigger = $('name-speakers');
  const dialog = $('speaker-dialog');
  const number = $('speaker-number');
  const name = $('speaker-name');
  const transcript = $('transcript');
  const error = $('speaker-error');
  const submit = $('speaker-save');
  let labels;
  function refresh() { trigger.hidden = !current() || !transcriptSpeakers(transcript.value).size; }
  function showName() {
    name.value = labels.get(Number(number.value)) ?? '';
    name.removeAttribute('aria-invalid');
    error.textContent = '';
  }
  function refreshOptions() {
    const selected = number.value;
    number.replaceChildren(...Array.from(labels, ([id, label]) => new Option(label ? `Pembicara ${id}: ${label}` : `Pembicara ${id}`, id)));
    if ([...number.options].some(option => option.value === selected)) number.value = selected;
  }
  trigger.addEventListener('click', () => {
    labels = transcriptSpeakers(transcript.value);
    number.replaceChildren(...Array.from(labels, ([id, label]) => new Option(label ? `Pembicara ${id}: ${label}` : `Pembicara ${id}`, id)));
    $('speaker-attendees').replaceChildren(...(current()?.calendar?.attendees ?? []).map(label => new Option(label)));
    $('speaker-suggest-status').textContent = '';
    $('speaker-suggest').disabled = false;
    showName();
    dialog.showModal();
  });
  $('speaker-suggest').addEventListener('click', async () => {
    const meeting = current();
    const button = $('speaker-suggest');
    if (!meeting || button.disabled) return;
    const original = transcript.value;
    button.disabled = true;
    submit.disabled = true;
    error.textContent = '';
    $('speaker-suggest-status').textContent = 'Mencari nama dari konteks percakapan…';
    try {
      const suggestions = await api.suggestSpeakers(meeting.id, original);
      if (!Array.isArray(suggestions) || !suggestions.length) {
        $('speaker-suggest-status').textContent = 'Tidak ada nama yang cukup yakin ditemukan.';
        return;
      }
      let updated = original;
      const applied = [];
      for (const suggestion of suggestions) {
        try {
          updated = renameSpeaker(updated, Number(suggestion?.number), String(suggestion?.name ?? ''));
          applied.push(`Pembicara ${suggestion.number}: ${suggestion.name}`);
        } catch { /* Skip labels that disappeared or names that are invalid. */ }
      }
      if (!applied.length) {
        $('speaker-suggest-status').textContent = 'Tidak ada saran nama yang dapat diterapkan.';
        return;
      }
      transcript.value = updated;
      await persist();
      labels = transcriptSpeakers(updated);
      refreshOptions();
      showName();
      $('speaker-suggest-status').textContent = `Saran diterapkan: ${applied.join(', ')}. Periksa lalu simpan.`;
    } catch (failure) {
      transcript.value = original;
      error.textContent = failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      $('speaker-suggest-status').textContent = '';
    } finally {
      button.disabled = false;
      submit.disabled = false;
    }
  });
  number.addEventListener('change', showName);
  transcript.addEventListener('input', refresh);
  $('speaker-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const original = transcript.value;
    let updated;
    try { updated = renameSpeaker(original, Number(number.value), name.value); }
    catch (failure) {
      name.setAttribute('aria-invalid', 'true');
      error.textContent = failure.message;
      name.focus();
      return;
    }
    name.removeAttribute('aria-invalid');
    error.textContent = '';
    submit.disabled = true;
    transcript.value = updated;
    try {
      await persist();
      dialog.close();
    } catch (failure) {
      transcript.value = original;
      error.textContent = failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    } finally { submit.disabled = false; }
  });
  return refresh;
}
