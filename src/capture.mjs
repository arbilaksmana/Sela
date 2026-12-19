export async function startCapture({ microphone, system, microphoneId }, { transcribe, onError, onReady }) {
  if (!microphone && !system) throw new Error('Pilih setidaknya satu sumber audio.');
  const tracks = [];
  const nodes = [];
  const context = new AudioContext({ sampleRate: 16_000 });
  const lanes = [0, 1].map(() => ({ queued: 0, pending: Promise.resolve() }));
  let failed = false;
  let stopped;

  function fail(error) {
    if (failed) return;
    failed = true;
    onError(error);
  }

  function addInput(stream, source, continuous = false) {
    const audio = stream.getAudioTracks();
    if (!audio.length) throw new Error(`Sumber ${source} tidak menyediakan audio.`);
    const input = context.createMediaStreamSource(new MediaStream(audio));
    const lane = lanes[source === 'Sistem' ? 1 : 0];
    const node = new AudioWorkletNode(context, 'pcm-capture', {
      processorOptions: { continuous },
    });
    for (const track of audio) track.addEventListener('ended', () => {
      if (!stopped) fail(new Error(`Sumber ${source} terputus.`));
    }, { once: true });
    node.addEventListener('processorerror', () => fail(new Error('Pemroses audio berhenti.')));
    node.port.onmessage = ({ data }) => {
      if (data === null || failed) return;
      if (lane.queued >= (continuous ? 20 : 4)) return fail(new Error('Transkripsi tertinggal dari audio. Periksa koneksi atau pilih model yang lebih cepat, lalu mulai ulang.'));
      lane.queued++;
      lane.pending = lane.pending.then(() => failed ? undefined : transcribe(source, data))
        .catch(fail).finally(() => lane.queued--);
    };
    nodes.push(node);
    input.connect(node).connect(context.destination);
  }

  function stop() {
    if (stopped) return stopped;
    stopped = (async () => {
      await Promise.all(nodes.map(node => new Promise(resolve => {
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
      })));
      for (const track of tracks) track.stop();
      await context.close();
      for (const node of nodes) node.port.close();
      await Promise.all(lanes.map(lane => lane.pending));
    })();
    return stopped;
  }

  try {
    // The display picker must be called directly in the button's user gesture.
    const screen = system ? navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }) : undefined;
    const ready = context.audioWorklet.addModule(new URL('./pcm-worklet.mjs', import.meta.url));
    const resume = context.resume();
    const results = await Promise.allSettled([screen, ready, resume]);
    if (results[0].status === 'fulfilled' && results[0].value) {
      tracks.push(...results[0].value.getTracks());
    }
    const rejection = results.find(result => result.status === 'rejected');
    if (rejection) throw rejection.reason;
    if (system && !results[0].value.getAudioTracks().length) throw new Error('Sumber Sistem tidak menyediakan audio.');
    let mic;
    if (microphone) {
      const audio = microphoneId ? { deviceId: { exact: microphoneId } } : true;
      mic = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      tracks.push(...mic.getTracks());
    }
    const streamingSystem = await onReady();
    if (results[0].value) addInput(results[0].value, 'Sistem', streamingSystem);
    if (mic) addInput(mic, 'Mikrofon');
    return { stop };
  } catch (error) {
    failed = true;
    await stop();
    if (['NotAllowedError', 'AbortError'].includes(error.name)) throw new Error('Izin pengambilan audio dibatalkan atau ditolak.');
    throw error;
  }
}
