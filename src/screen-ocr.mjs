import { fork } from 'node:child_process';

export function screenOcr() {
  let cancelCurrent;
  return {
    cancel() { cancelCurrent?.(); },
    recognize(bytes, language) {
      if (cancelCurrent) throw new Error('Tunggu sampai pembacaan teks selesai.');
      if (!Buffer.isBuffer(bytes) || bytes.length > 2_000_000 || bytes[0] !== 255 || bytes[1] !== 216 ||
          !['ind', 'eng'].includes(language)) throw new Error('Pilih potongan gambar dan bahasa yang tersedia.');
      return new Promise((resolve, reject) => {
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
          /^(systemroot|windir|temp|tmp|tmpdir)$/i.test(name)));
        const child = fork(new URL('./screen-ocr-worker.mjs', import.meta.url), [], {
          env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, execArgv: [],
          serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        });
        const failed = () => finish(new Error('Teks tidak dapat dibaca. Coba potongan yang lebih kecil atau pilih bahasa lain.'));
        const timer = setTimeout(failed, 18_000);
        const cancel = () => finish(new Error('Pembacaan teks dibatalkan.'));
        cancelCurrent = cancel;
        function finish(error, text) {
          if (cancelCurrent !== cancel) return;
          cancelCurrent = undefined;
          clearTimeout(timer);
          if (child.exitCode === null && child.signalCode === null) child.kill();
          if (error) reject(error);
          else resolve(text);
        }
        child.once('message', result => {
          if (typeof result?.text !== 'string') failed();
          else finish(null, result.text);
        });
        child.once('error', failed);
        child.once('exit', failed);
        child.send({ bytes, language }, error => { if (error) failed(); });
      });
    },
  };
}
