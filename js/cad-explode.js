// ============================================================================
// Explosionado de un ensamblaje (v101): cada pieza se aleja del centro del conjunto. Lógica pura (sin DOM ni Three.js).
//
//   computeExplodeOffsets(groups, centers, modelCenter, factor, gain)  →  Map(malla → [dx, dy, dz])
//       `groups`: `[{ meshes: [índices de malla] }]` — cada grupo (una pieza del árbol, con todos sus cuerpos) se mueve entero.
//       `centers`: Map(malla → [x, y, z]) con el centro de cada malla (en su sitio, sin explosionar).
//       `factor` 0–1 (la posición del deslizador); con `gain` = 1,5 una pieza a la distancia r del centro acaba a r + 1,5·r.
//       Una pieza justo en el centro no se mueve. Las mallas sin centro (no construidas todavía) se ignoran.
//   explodeFactor(t)  →  de la posición del deslizador (0–100) al factor: 0 = en su sitio.
//
// v106 · mover SOLO una pieza o un subensamblaje (sin tocar el resto), además del explosionado general:
//   radialDirection(center, modelCenter, fallback)  →  la dirección «hacia fuera» de una pieza (desde el centro del conjunto), unitaria
//   componentAlong(offset, axis)                    →  cuánto está movida a lo largo de un eje unitario
//   offsetAlongAxis(offset, axis, t)                →  el mismo desplazamiento pero con `t` mm a lo largo del eje (lo demás no cambia)
//   mergeOffsets(base, moves)                       →  suma al explosionado general (`Map(malla → [dx,dy,dz])`) los movimientos sueltos (`[{ meshes, offset }]`)
//   moveRange(radius)                               →  el recorrido (mm) de cada lado del deslizador de «Separar»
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

const unit3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? a.map((c) => c / l) : null; };

export function radialDirection(center, modelCenter, fallback = [0, 1, 0]) {
  const d = [center[0] - modelCenter[0], center[1] - modelCenter[1], center[2] - modelCenter[2]];
  return unit3(d) || unit3(fallback) || [0, 1, 0];
}

export function componentAlong(offset, axis) {
  return offset[0] * axis[0] + offset[1] * axis[1] + offset[2] * axis[2];
}

export function offsetAlongAxis(offset, axis, t) {
  const k = (Number.isFinite(t) ? t : 0) - componentAlong(offset, axis);
  return [offset[0] + axis[0] * k, offset[1] + axis[1] * k, offset[2] + axis[2] * k];
}

export function mergeOffsets(base, moves) {
  const out = new Map(base || []);
  (moves || []).forEach((m) => {
    const o = m && m.offset;
    if (!o || !o.some((v) => Math.abs(v) > 1e-9)) return;
    (m.meshes || []).forEach((mesh) => {
      const prev = out.get(mesh) || [0, 0, 0];
      out.set(mesh, [prev[0] + o[0], prev[1] + o[1], prev[2] + o[2]]);
    });
  });
  return out;
}

export function moveRange(radius) {
  const r = Number.isFinite(radius) && radius > 0 ? radius : 100;
  return r * 1.5;
}
