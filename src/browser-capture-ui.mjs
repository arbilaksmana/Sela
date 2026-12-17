export function browserCaptureUI(api, report) {
  const chip = document.getElementById('browser-capture');
  const label = document.getElementById('browser-capture-label');
  const clear = document.getElementById('browser-capture-clear');
  let meetingId;
  let revision = 0;
  function render(meta) {
    label.textContent = !meta ? '' : meta.kind === 'screen' ? `${meta.count} potongan layar untuk jawaban berikutnya`
      : `${meta.hasRun ? 'Soal dan hasil run' : 'Tab'} untuk jawaban berikutnya: ${meta.title} · ${meta.site}`;
    const focused = !meta && chip.contains(document.activeElement);
    chip.hidden = !meta;
    if (focused) document.getElementById('question').focus();
  }
  api.onCaptureUpdate((id, meta) => {
    if (id !== meetingId) return;
    revision++;
    render(meta);
  });
  clear.addEventListener('click', () => { void api.clearBrowserCapture(meetingId).catch(report); });
  return id => {
    if (id === meetingId) return;
    meetingId = id;
    const latest = ++revision;
    render(null);
    if (id !== undefined) void api.browserCapture(id).then(meta => { if (latest === revision) render(meta); }).catch(report);
  };
}
