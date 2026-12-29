/** Collects the microphone into blocks of about a tenth of a second and hands them to the page. */
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Int16Array(4096); this.n = 0; }
  process(inputs) {
    const input = inputs[0];
    if (!input.length) return true;
    const x = input[0];
    for (let i = 0; i < x.length; i++) {
      const v = Math.max(-1, Math.min(1, x[i]));
      this.block[this.n++] = v < 0 ? v * 32768 : v * 32767;
      if (this.n === this.block.length) { this.port.postMessage(this.block, [this.block.buffer]); this.block = new Int16Array(4096); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
