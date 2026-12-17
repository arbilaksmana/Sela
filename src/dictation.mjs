const maxBytes = 16_000 * 2 * 15;

export async function startDictation() {
  const context = new AudioContext({ sampleRate: 16_000 });
  let stream;
  let node;
  const chunks = [];
  let total = 0;
  try {
    const ready = context.audioWorklet.addModule(new URL('./pcm-worklet.mjs', import.meta.url));
    const resume = context.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    await Promise.all([ready, resume]);
    const input = context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    node = new AudioWorkletNode(context, 'pcm-capture', { processorOptions: { continuous: true } });
    node.port.onmessage = ({ data }) => {
      if (!data || total >= maxBytes) return;
      const bytes = new Uint8Array(data);
      const keep = bytes.subarray(0, Math.min(bytes.byteLength, maxBytes - total));
      chunks.push(keep);
      total += keep.byteLength;
    };
    input.connect(node).connect(context.destination);
  } catch (error) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    await context.close().catch(() => {});
    if (['NotAllowedError', 'AbortError'].includes(error.name)) throw new Error('Izin mikrofon dibatalkan atau ditolak.');
    throw error;
  }
  let stopped;
  function stop() {
    if (stopped) return stopped;
    stopped = (async () => {
      await new Promise(resolve => {
        let timer;
        const done = ({ data }) => {
          if (data !== null) return;
          clearTimeout(timer);
          node.port.removeEventListener('message', done);
          resolve();
        };
        timer = setTimeout(() => {
          node.port.removeEventListener('message', done);
          resolve();
        }, 800);
        node.port.addEventListener('message', done);
        node.port.postMessage('stop');
      });
      for (const track of stream.getTracks()) track.stop();
      await context.close().catch(() => {});
      node.port.close();
      const joined = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        joined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return joined.buffer;
    })();
    return stopped;
  }
  return { stop };
}
