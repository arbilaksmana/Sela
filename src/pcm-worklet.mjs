class PcmCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.continuous = options.processorOptions?.continuous;
    this.length = Math.round(sampleRate * (this.continuous ? .1 : 3));
    this.preRoll = Math.round(sampleRate * .16);
    this.pause = Math.round(sampleRate * .35);
    this.buffer = new Int16Array(this.length);
    this.offset = 0;
    this.lastVoice = 0;
    this.stopped = false;
    this.noise = 0;
    this.calibration = 0;
    this.noiseSamples = 0;
    this.noiseSamplesTarget = Math.round(sampleRate * .16);
    this.port.onmessage = event => {
      if (event.data !== 'stop') return;
      this.stopped = true;
      this.flush();
      this.port.postMessage(null);
    };
  }

  flush() {
    if (this.offset && (this.continuous || (this.offset >= sampleRate / 8 && this.lastVoice))) {
      const pcm = this.offset === this.buffer.length ? this.buffer : this.buffer.slice(0, this.offset);
      this.port.postMessage(pcm.buffer, [pcm.buffer]);
      if (!this.buffer.byteLength && !this.stopped) this.buffer = new Int16Array(this.length);
    }
    this.offset = 0;
    this.lastVoice = 0;
  }

  process([channels]) {
    if (this.stopped) return false;
    if (!channels.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      const sample = Math.max(-32768, Math.min(32767, Math.round(sum * 32768 / channels.length)));
      this.buffer[this.offset++] = sample;
      if (!this.continuous) {
        const amplitude = Math.abs(sample);
        if (this.noiseSamples < this.noiseSamplesTarget) {
          this.calibration += amplitude;
          this.noiseSamples++;
          if (this.noiseSamples === this.noiseSamplesTarget) {
            this.noise = Math.min(60, this.calibration / this.noiseSamplesTarget);
          }
        } else {
          const threshold = Math.max(30, Math.round(this.noise * 1.8));
          if (amplitude >= threshold) {
            this.lastVoice = this.offset;
            this.noise += (amplitude - this.noise) * 0.000002;
          } else {
            this.noise += (amplitude - this.noise) * 0.0005;
          }
        }
        if (!this.lastVoice && this.offset === this.preRoll * 2) {
          this.buffer.copyWithin(0, this.preRoll, this.offset);
          this.offset = this.preRoll;
        }
      }
      if (this.offset === this.buffer.length || (this.lastVoice && this.offset - this.lastVoice >= this.pause)) this.flush();
    }
    return true;
  }
}

registerProcessor('pcm-capture', PcmCapture);
