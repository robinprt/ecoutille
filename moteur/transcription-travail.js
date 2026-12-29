const BIBLIOTHEQUE = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/dist/transformers.min.js';
onmessage = async ({ data: { son, langue, modele: { depot, dtype, device, poids } } }) => {
  try {
    const { pipeline, env } = await import(BIBLIOTHEQUE).catch((e) => { throw new Error('import ' + e.message); });
    env.allowLocalModels = false;
    const tailles = {};
    const modele = await pipeline('automatic-speech-recognition', 'onnx-community/' + depot, {
      dtype: { encoder_model: dtype, decoder_model_merged: dtype }, device,
      progress_callback: (p) => { if (p.status !== 'progress' || !p.total) return; tailles[p.file] = [p.loaded, p.total]; const v = Object.values(tailles); const t = Math.max(poids * 0.95e6, v.reduce((a, x) => a + x[1], 0)); postMessage({ modele: Math.min(0.99, v.reduce((a, x) => a + x[0], 0) / t) }); },
    });
    postMessage({ modele: 1 });
    // Fenêtres de 28 s : chaque coupe tombe au moment le plus calme, jamais au milieu d'un mot.
    const S = 16000, segments = []; let d = 0;
    while (d < son.length) {
      let f = Math.min(son.length, d + 28 * S);
      if (f < son.length) { let min = Infinity, ou = f; for (let i = d + 18 * S; i < d + 28 * S; i += 1600) { let e = 0; for (let k = i; k < i + 4800; k++) e += son[k] * son[k]; if (e < min) { min = e; ou = i + 2400; } } f = ou; }
      const r = await modele(son.subarray(d, f), { language: langue, task: 'transcribe', return_timestamps: true });
      for (const c of r.chunks || []) segments.push({ text: c.text, timestamp: [c.timestamp[0] + d / S, Math.min(c.timestamp[1] ?? (f - d) / S, (f - d) / S) + d / S] });
      d = f; postMessage({ avance: Math.min(1, d / son.length) });
    }
    postMessage({ fini: segments });
  } catch (e) { postMessage({ erreur: String(e?.message || e) }); }
};
