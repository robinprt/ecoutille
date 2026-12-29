// D'où vient le son : le micro du visiteur, ou un film de la page (démonstration).
const CAPTEUR = new URL('./capteur.js', import.meta.url);

// Chargé d'avance : le réseau peut tomber entre l'ouverture de la page et le choix de la langue.
const avance = fetch(CAPTEUR).then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => URL.createObjectURL(new Blob([b], { type: 'text/javascript' }))).catch(() => null);

async function brancher(ctx, noeud, recevoir) {
  const local = await avance;
  await (local ? ctx.audioWorklet.addModule(local).catch(() => ctx.audioWorklet.addModule(CAPTEUR)) : ctx.audioWorklet.addModule(CAPTEUR));
  const capteur = new AudioWorkletNode(ctx, 'capteur', { numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
  capteur.port.onmessage = (e) => recevoir(e.data);
  const muet = ctx.createGain(); muet.gain.value = 0;
  noeud.connect(capteur).connect(muet).connect(ctx.destination);
  return () => { capteur.port.onmessage = null; noeud.disconnect(capteur); capteur.disconnect(); muet.disconnect(); };
}

/** Micro : ouvert seulement pendant les quelques secondes d'écoute, puis rendu au téléphone. */
export class Micro {
  ouvrir() { return (this.ouverture ??= this.#ouvrir().finally(() => { this.ouverture = null; })); }
  async #ouvrir() {
    if (this.vivant) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('Micro indisponible', 'NotSupportedError');
    const flux = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    this.fermer();
    this.flux = flux;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.freq = this.ctx.sampleRate;
    this.entree = this.ctx.createMediaStreamSource(flux);
  }
  /** Renvoie la fonction qui met fin à cette écoute, et à elle seule. */
  async ecouter(recevoir) {
    this.actives = (this.actives || 0) + 1;
    const couper = await brancher(this.ctx, this.entree, recevoir), ctx = this.ctx;
    return () => { couper(); if (ctx === this.ctx && --this.actives <= 0) this.fermer(); };
  }
  /** Rouvrir sans déranger : seulement si l'autorisation est déjà acquise. */
  async discret() {
    try { return (await navigator.permissions.query({ name: 'microphone' })).state === 'granted'; } catch { return false; }
  }
  fermer() { this.actives = 0; this.flux?.getTracks().forEach((p) => p.stop()); this.ctx?.close().catch(() => {}); this.flux = this.ctx = null; }
  get vivant() { return !!this.flux && this.flux.getTracks().every((p) => p.readyState === 'live'); }
}

/** Démonstration : le « téléphone » entend le film de la page, plus un brouhaha réglable. */
export class Haut_parleur {
  constructor(ctx, noeud) { this.ctx = ctx; this.noeud = noeud; this.freq = ctx.sampleRate; }
  async ouvrir() { if (this.ctx.state !== 'running') await this.ctx.resume(); }
  ecouter(recevoir) { return brancher(this.ctx, this.noeud, recevoir); }
  async discret() { return true; }
  fermer() {}
  get vivant() { return true; }
}
