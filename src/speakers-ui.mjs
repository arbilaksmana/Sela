import { renameSpeaker, transcriptSpeakers } from './speaker-labels.mjs';

const $ = id => document.getElementById(id);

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
  trigger.addEventListener('click', () => {
    labels = transcriptSpeakers(transcript.value);
    number.replaceChildren(...Array.from(labels, ([id, label]) => new Option(label ? `Pembicara ${id}: ${label}` : `Pembicara ${id}`, id)));
    $('speaker-attendees').replaceChildren(...(current()?.calendar?.attendees ?? []).map(label => new Option(label)));
    showName();
    dialog.showModal();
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
