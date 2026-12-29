// Regroupe le son du micro par blocs de ~85 ms et l'envoie à la page.
registerProcessor('capteur', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(4096); this.n = 0; }
  process([entree]) {
    const c = entree[0];
    if (c) for (let i = 0; i < c.length; i++) {
      this.b[this.n++] = c[i];
      if (this.n === this.b.length) { this.port.postMessage(this.b); this.b = new Float32Array(4096); this.n = 0; }
    }
    return true;
  }
});
