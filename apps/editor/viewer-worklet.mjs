// The review engine runs at 48 kHz. Send stereo blocks of 1024 samples, skipping silence.
class PreviewTap extends globalThis.AudioWorkletProcessor {
  buffer = new Int16Array(2048);
  offset = 0;
  audible = false;
  process(inputs) {
    const [left, right = left] = inputs[0];
    if (!left) return true;
    for (let i = 0; i < left.length; i++) {
      this.buffer[this.offset++] = Math.round(32767 * Math.max(-1, Math.min(1, left[i])));
      this.buffer[this.offset++] = Math.round(32767 * Math.max(-1, Math.min(1, right[i])));
      if (left[i] || right[i]) this.audible = true;
      if (this.offset === this.buffer.length) {
        if (this.audible) this.port.postMessage(this.buffer.buffer);
        this.offset = 0;
        this.audible = false;
      }
    }
    return true;
  }
}
globalThis.registerProcessor('sniptale-preview', PreviewTap);
