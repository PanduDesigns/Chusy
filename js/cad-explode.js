// ============================================================================
// Explosionado de un ensamblaje (v101): cada pieza se aleja del centro del conjunto. Lógica pura (sin DOM ni Three.js).
//
//   computeExplodeOffsets(groups, centers, modelCenter, factor, gain)  →  Map(malla → [dx, dy, dz])
//       `groups`: `[{ meshes: [índices de malla] }]` — cada grupo (una pieza del árbol, con todos sus cuerpos) se mueve entero.
//       `centers`: Map(malla → [x, y, z]) con el centro de cada malla (en su sitio, sin explosionar).
//       `factor` 0–1 (la posición del deslizador); con `gain` = 1,5 una pieza a la distancia r del centro acaba a r + 1,5·r.
//       Una pieza justo en el centro no se mueve. Las mallas sin centro (no construidas todavía) se ignoran.
//   explodeFactor(t)  →  de la posición del deslizador (0–100) al factor: 0 = en su sitio.
// ============================================================================
export const EXPLODE_GAIN = 1.5;

export function explodeFactor(position) {
  const n = Number(position);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : 0;
}

export function computeExplodeOffsets(groups, centers, modelCenter, factor, gain = EXPLODE_GAIN) {
  const out = new Map();
  const f = Number.isFinite(factor) ? Math.max(0, factor) : 0;
  if (!f) return out;
  for (const g of groups) {
    const cs = (g.meshes || []).map((m) => centers.get(m)).filter(Boolean);
    if (!cs.length) continue;
    const c = [0, 1, 2].map((i) => cs.reduce((a, p) => a + p[i], 0) / cs.length);
    const d = [c[0] - modelCenter[0], c[1] - modelCenter[1], c[2] - modelCenter[2]];
    const off = d.map((v) => v * f * gain);
    if (!off.some((v) => Math.abs(v) > 1e-9)) continue;
    (g.meshes || []).forEach((m) => { if (centers.has(m)) out.set(m, off); });
  }
  return out;
}
