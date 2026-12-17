import { meetingMarkdown } from './meetings.mjs';

export const exportFormats = new Map([
  ['md', 'Markdown'], ['json', 'JSON'], ['txt', 'Teks biasa'], ['html', 'HTML'], ['pdf', 'PDF'],
]);

function content(meeting) {
  return {
    title: meeting.title, started_at: meeting.started_at, ended_at: meeting.ended_at,
    notes: meeting.notes, transcript: meeting.transcript, answers: meeting.answers,
    recap: meeting.recap?.state === 'ready' ? meeting.recap.body : null,
  };
}

function documentParts(meeting) {
  const sections = [];
  if (meeting.recap) sections.push(['Rangkuman AI', meeting.recap]);
  sections.push(['Catatan', meeting.notes], ['Transkrip', meeting.transcript]);
  for (const item of meeting.answers) sections.push([item.question, `Model: ${item.model}\n\n${item.answer}`]);
  return { title: meeting.title, times: `Mulai: ${meeting.started_at}${meeting.ended_at ? `\nSelesai: ${meeting.ended_at}` : ''}`, sections };
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = text => text.replace(/[&<>"']/g, character => entities[character]);

export function renderMeetingExport(meeting, format) {
  if (format === 'md') return meetingMarkdown(meeting);
  const fields = content(meeting);
  if (format === 'json') return JSON.stringify({ version: 1, ...fields }, null, 2) + '\n';
  const { title, times, sections } = documentParts(fields);
  if (format === 'txt') return [title, times, ...sections.flat()].join('\n\n') + '\n';
  if (format === 'html' || format === 'pdf') return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${escape(title)}</title><style>
@page { size: A4; margin: 17mm; }
body { margin: 2rem auto; padding-inline: 1rem; max-width: 70ch; color: #171922; font: 1rem/1.55 'Segoe UI', sans-serif; overflow-wrap: anywhere; }
h1 { line-height: 1.2; }
h2 { font-size: 1.15rem; break-after: avoid; }
p { white-space: pre-wrap; }
@media print { body { margin: 0; padding: 0; max-width: none; font-size: 10pt; } }
</style></head><body><main>
<h1>${escape(title)}</h1><p>${escape(times)}</p>
${sections.map(([heading, body]) => `<section><h2>${escape(heading)}</h2><p>${escape(body || 'Tidak ada isi.')}</p></section>`).join('\n')}
</main></body></html>`;
  throw new Error('Pilih format ekspor yang tersedia.');
}

export async function meetingPdf(BrowserWindow, html) {
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  printWindow.webContents.on('will-navigate', event => event.preventDefault());
  try {
    await printWindow.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html).toString('base64'));
    return await printWindow.webContents.printToPDF({ preferCSSPageSize: true, generateTaggedPDF: true });
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
}
