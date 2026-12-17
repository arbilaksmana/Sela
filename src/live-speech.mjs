import WebSocket from 'ws';

const endpoint = 'wss://api.deepgram.com/v1/listen?model=nova-3&language=multi&encoding=linear16&sample_rate=16000&punctuate=true&endpointing=350';

function line(text) {
  return typeof text === 'string' ? text.replace(/[\r\n]+/g, ' ').trim() : '';
}

export function speakerLines(frame, number = speaker => speaker + 1) {
  if (frame?.type !== 'Results' || frame.is_final !== true) return [];
  const alternative = frame.channel?.alternatives?.[0];
  const words = alternative?.words;
  const text = line(alternative?.transcript);
  if (!text || text.length > 10_000) return [];
  if (!Array.isArray(words) || !words.some(word => Number.isSafeInteger(word?.speaker))) return [`Sistem: ${text}`];
  const groups = [];
  for (const word of words.slice(0, 2_000)) {
    const text = line(word?.punctuated_word ?? word?.word);
    if (!text) continue;
    const label = Number.isSafeInteger(word?.speaker) && word.speaker >= 0 && word.speaker < 1_000
      ? `Sistem (Pembicara ${number(word.speaker)})` : 'Sistem';
    if (groups.at(-1)?.label !== label) groups.push({ label, words: [] });
    groups.at(-1).words.push(text);
  }
  return groups.map(group => `${group.label}: ${group.words.join(' ')}`);
}

export function liveSpeech(key, receive, onError, connect = (url, options) => new WebSocket(url, options), number, separate = true) {
  const socket = connect(`${endpoint}&diarize=${separate}`, {
    headers: { Authorization: `Token ${key}` }, followRedirects: false, perMessageDeflate: false,
    maxPayload: 250_000, handshakeTimeout: 8_000,
  });
  let closing = false;
  let opened = false;
  let failed;
  let stopTimer;
  let keepAlive;
  let resolveClosed;
  let rejectReady;
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  const ready = new Promise((resolve, reject) => { rejectReady = reject; socket.once('open', resolve); });

  function fail(message) {
    if (failed) return;
    failed = new Error(message);
    if (opened && !closing) onError(failed);
    if (!opened) rejectReady(failed);
    if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
  }
  function send(payload) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payload, error => { if (error) fail('Audio tidak dapat dikirim ke Deepgram.'); });
    }
  }
  socket.once('open', () => {
    opened = true;
    keepAlive = setInterval(() => send('{"type":"KeepAlive"}'), 3_000);
    keepAlive.unref();
  });
  socket.on('message', message => {
    try {
      const frame = JSON.parse(message.toString());
      if (frame.type === 'Error') throw new Error();
      const lines = speakerLines(frame, number);
      if (lines.length) receive(lines);
    } catch { fail('Deepgram mengirim hasil yang tidak dapat diproses.'); }
  });
  socket.on('error', () => fail('Streaming Deepgram tidak dapat dihubungi. Periksa API key dan koneksi.'));
  socket.once('close', code => {
    clearInterval(keepAlive);
    clearTimeout(stopTimer);
    if (!closing || code !== 1000) fail('Streaming Deepgram terputus sebelum semua audio selesai.');
    resolveClosed();
  });
  return {
    ready,
    audio(bytes) {
      if (failed) throw failed;
      if (closing || !opened || !(bytes instanceof ArrayBuffer) || bytes.byteLength < 2 ||
          bytes.byteLength > 192_000 || bytes.byteLength % 2) throw new Error('Potongan audio streaming tidak valid.');
      if (socket.bufferedAmount > 192_000) {
        fail('Streaming Deepgram tertinggal dari audio. Mulai ulang transkripsi.');
        throw failed;
      }
      send(Buffer.from(bytes));
    },
    async stop() {
      if (!closing) {
        closing = true;
        if (socket.readyState === WebSocket.OPEN) {
          send('{"type":"CloseStream"}');
          stopTimer = setTimeout(() => fail('Deepgram belum menyelesaikan audio terakhir.'), 5_000);
          stopTimer.unref();
        } else if (!opened && socket.readyState !== WebSocket.CLOSED) socket.terminate();
      }
      await closed;
      if (failed) throw failed;
    },
  };
}
