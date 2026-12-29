// Archive ZIP sans compression : suffisant pour un petit dossier de pages.
const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (o) => { let c = 0xffffffff; for (const b of o) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function zip(fichiers) {
  const enc = new TextEncoder(), parts = [], index = []; let pos = 0;
  const d = new Date(), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), heure = (d.getHours() << 11) | (d.getMinutes() << 5);
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const n = enc.encode(nom), o = typeof contenu === 'string' ? enc.encode(contenu) : new Uint8Array(contenu), c = crc(o);
    const champs = (v) => { v.setUint16(0, 20, true); v.setUint16(2, 0x800, true); v.setUint16(4, 0, true); v.setUint16(6, heure, true); v.setUint16(8, date, true); v.setUint32(10, c, true); v.setUint32(14, o.length, true); v.setUint32(18, o.length, true); v.setUint16(22, n.length, true); };
    const t = new Uint8Array(30 + n.length), vt = new DataView(t.buffer); vt.setUint32(0, 0x04034b50, true); champs(new DataView(t.buffer, 4)); t.set(n, 30);
    const i = new Uint8Array(46 + n.length), vi = new DataView(i.buffer); vi.setUint32(0, 0x02014b50, true); vi.setUint16(4, 20, true); champs(new DataView(i.buffer, 6)); vi.setUint32(42, pos, true); i.set(n, 46);
    parts.push(t, o); index.push(i); pos += t.length + o.length;
  }
  const taille = index.reduce((a, i) => a + i.length, 0), f = new Uint8Array(22), vf = new DataView(f.buffer), nb = index.length;
  vf.setUint32(0, 0x06054b50, true); vf.setUint16(8, nb, true); vf.setUint16(10, nb, true); vf.setUint32(12, taille, true); vf.setUint32(16, pos, true);
  return new Blob([...parts, ...index, f], { type: 'application/zip' });
}
