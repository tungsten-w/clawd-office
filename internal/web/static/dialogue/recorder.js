// Hands the raw samples of the microphone to the page, ~85 ms at a time.
registerProcessor('recorder', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.n = 0; }
  process([input]) {
    if (input[0]) { this.buf.push(input[0].slice()); this.n += input[0].length; }
    if (this.n >= 4096) {
      const out = new Float32Array(this.n); let o = 0;
      for (const b of this.buf) { out.set(b, o); o += b.length; }
      this.port.postMessage(out, [out.buffer]); this.buf = []; this.n = 0;
    }
    return true;
  }
});
