import { fork } from 'node:child_process';

export function extractReference(name, bytes) {
  if (typeof name !== 'string' || name.length > 255 || !(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength > 4_000_000) {
    throw new Error('File referensi kosong atau melebihi 4 MB.');
  }
  const format = /\.(txt|md|pdf|docx)$/i.exec(name)?.[1].toLowerCase();
  if (!format) throw new Error('Pilih file TXT, Markdown, PDF, atau DOCX.');
  if (format === 'txt' || format === 'md') {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('Simpan file teks dengan pengodean UTF-8 terlebih dahulu.');
    }
  }
  return new Promise((resolve, reject) => {
    // A native PDF dependency can crash the whole app when reloaded on Windows worker threads.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      /^(systemroot|windir|temp|tmp|tmpdir)$/i.test(name)));
    const worker = fork(new URL('./document-worker.mjs', import.meta.url), [], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      execArgv: ['--max-old-space-size=128'],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true,
    });
    let settled = false;
    const timeout = setTimeout(() => finish(new Error('Dokumen terlalu lama diproses. Coba file yang lebih kecil.')), 12_000);
    function finish(error, text) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (worker.exitCode === null && worker.signalCode === null) worker.kill();
      if (error) reject(error);
      else resolve(text);
    }
    worker.once('message', result => finish(result.error ? new Error(result.error) : null, result.text));
    worker.once('error', () => finish(new Error('Pemroses dokumen tidak dapat menyelesaikan file.')));
    worker.once('exit', () => finish(new Error('Pemroses dokumen berhenti sebelum mengembalikan teks.')));
    worker.send({ format, bytes }, error => {
      if (error) finish(new Error('Pemroses dokumen tidak dapat menerima file.'));
    });
  });
}
