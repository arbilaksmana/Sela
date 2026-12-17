const $ = id => document.getElementById(id);
const dates = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium' });

export function initHistoryChat(openMeeting) {
  const api = window.sela;
  const dialog = $('history-chat');
  const input = $('history-question');
  const turns = $('history-turns');
  const send = $('history-send');
  const reset = $('history-reset');
  const status = $('history-chat-status');
  const error = $('history-chat-error');
  let previous = '';
  let busy = false;

  function addTurn(question, result) {
    const turn = document.createElement('li');
    const heading = document.createElement('h3');
    heading.textContent = question;
    heading.tabIndex = -1;
    const answer = document.createElement('p');
    answer.className = 'history-answer';
    answer.textContent = result.answer || 'Tidak ada rapat selesai yang cocok. Sertakan nama proyek, topik, atau kata kunci dari rapat.';
    turn.append(heading, answer);
    if (result.sources.length) {
      const list = document.createElement('ol');
      list.className = 'history-sources';
      list.setAttribute('aria-label', 'Rapat yang digunakan sebagai sumber');
      for (const { id, title, started_at } of result.sources) {
        const item = document.createElement('li');
        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = title;
        open.title = 'Buka rapat sumber';
        const date = document.createElement('time');
        date.dateTime = started_at;
        date.textContent = dates.format(new Date(started_at));
        open.addEventListener('click', () => {
          dialog.close();
          void openMeeting(id);
        });
        item.append(open, date);
        list.append(item);
      }
      turn.append(list);
    }
    turns.append(turn);
    if (dialog.open && (document.activeElement === input || document.activeElement === document.body)) heading.focus();
  }

  $('open-history-chat').addEventListener('click', () => {
    if (dialog.open) return;
    if (!turns.childElementCount && !input.value) input.value = $('query').value.trim();
    dialog.showModal();
    input.focus();
  });
  reset.addEventListener('click', () => {
    if (busy) return;
    previous = input.value = status.textContent = error.textContent = '';
    input.removeAttribute('aria-invalid');
    turns.replaceChildren();
    reset.hidden = true;
    input.focus();
  });
  input.addEventListener('input', () => {
    if (input.hasAttribute('aria-invalid') && input.value.trim()) {
      input.removeAttribute('aria-invalid');
      error.textContent = '';
    }
  });
  $('history-ask').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const question = input.value.trim();
    if (!question) {
      input.setAttribute('aria-invalid', 'true');
      error.textContent = 'Isi pertanyaan sebelum mengirim.';
      input.focus();
      return;
    }
    busy = send.disabled = reset.disabled = input.readOnly = true;
    input.removeAttribute('aria-invalid');
    error.textContent = '';
    status.textContent = 'Mencari bukti di riwayat rapat…';
    try {
      const result = await api.askHistory(question, previous);
      addTurn(question, result);
      if (result.sources.length) previous = question;
      input.value = '';
      reset.hidden = false;
      status.textContent = result.answer ? 'Jawaban riwayat tersedia.' : '';
    } catch (failure) {
      status.textContent = '';
      error.textContent = failure.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      if (dialog.open && document.activeElement === document.body) input.focus();
    } finally {
      busy = send.disabled = reset.disabled = input.readOnly = false;
    }
  });
}
