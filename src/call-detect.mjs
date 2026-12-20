import { execFile } from 'node:child_process';

const apps = [
  { app: 'zoom', label: 'Zoom', test: ({ name, title }) => /^zoom(\.exe)?$/i.test(name) && /zoom (meeting|webinar)|meeting/i.test(title) },
  { app: 'teams', label: 'Microsoft Teams', test: ({ name, title }) => /^(ms-teams|teams)(\.exe)?$/i.test(name) &&
    /\|\s*microsoft teams\s*$/i.test(title) && !/^(chat|calendar|activity|calls|files|teams|settings)\b/i.test(title) },
  { app: 'webex', label: 'Webex', test: ({ name, title }) => /^(ciscocollabhost|webexmta|webex)(\.exe)?$/i.test(name) && /(meeting|call)/i.test(title) },
  { app: 'slack', label: 'Slack', test: ({ name, title }) => /^slack(\.exe)?$/i.test(name) && /(huddle|call|meeting)/i.test(title) },
  { app: 'meet', label: 'Google Meet', test: ({ name, title }) => /^(chrome|msedge|brave|firefox)(\.exe)?$/i.test(name) && /(google meet|\bmeet\b.*(chrome|edge|firefox)|\bmeet\s*[-–])/i.test(title) },
];

export function detectCallApp(processes) {
  if (!Array.isArray(processes)) return null;
  for (const row of processes) {
    if (!row || typeof row.name !== 'string' || typeof row.title !== 'string') continue;
    const entry = { name: row.name.trim(), title: row.title.trim() };
    if (!entry.title) continue;
    const match = apps.find(candidate => candidate.test(entry));
    if (match) return { app: match.app, label: match.label, title: entry.title.slice(0, 200) };
  }
  return null;
}

export function parseWindowList(output) {
  if (typeof output !== 'string' || !output.trim()) return [];
  let parsed;
  try { parsed = JSON.parse(output); } catch { return []; }
  const rows = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  return rows.map(row => ({
    name: typeof row.ProcessName === 'string' ? row.ProcessName : '',
    title: typeof row.MainWindowTitle === 'string' ? row.MainWindowTitle : '',
  }));
}

const command = 'Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object ProcessName,MainWindowTitle | ConvertTo-Json -Compress';

export async function detectActiveCall(exec = execFile) {
  if (process.platform !== 'win32') return null;
  let output;
  try {
    output = await new Promise((resolve, reject) => {
      exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 4_000, windowsHide: true }, (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      });
    });
  } catch { return null; }
  return detectCallApp(parseWindowList(output));
}
