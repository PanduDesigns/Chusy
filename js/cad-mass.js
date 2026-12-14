// ============================================================================
// Volumen, peso y centro de gravedad estimados (v102). Lógica pura (sin DOM ni Three.js).
//
//   MASS_MATERIALS                      materiales de uso común con su densidad en g/cm³ (más «Otro…» con la densidad que se escriba)
//   meshProperties(positions, index, tri0, triN, v0)   volumen, superficie y centro de gravedad de una malla (rangos de triángulos del buffer)
//   combineProperties(list)             suma varias: volumen total y centro de gravedad ponderado por el volumen
//   massKg(volumeMm3, densityGcm3)      peso en kg
//   isReliable(props, bboxSize)         ¿el volumen es creíble para un sólido cerrado? (no para superficies sueltas ni mallas rotas)
//
// El volumen sale de la fórmula del teorema de la divergencia: la suma de los tetraedros con vértice en un punto de referencia y base en cada triángulo,
// con signo. Para un sólido cerrado y bien orientado es exacto salvo por el teselado: las curvas son polígonos INSCRITOS, así que el volumen sale algo por debajo
// (menos de un 1 % con el teselado normal; más con «simplificado» y bastante más con «muy simplificado»). Las caras B-Rep de occt-import-js llevan sus propios vértices, pero
// la fórmula no necesita que la malla sea estanca: basta con que, geométricamente, la superficie esté cerrada y orientada hacia fuera.
// ============================================================================
export const MASS_MATERIALS = Object.freeze([
  { id: "steel", label: "Acero", density: 7.85 },
  { id: "stainless", label: "Acero inoxidable", density: 8.0 },
  { id: "cast-iron", label: "Fundición de hierro", density: 7.2 },
  { id: "aluminium", label: "Aluminio", density: 2.7 },
  { id: "brass", label: "Latón", density: 8.5 },
  { id: "bronze", label: "Bronce", density: 8.8 },
  { id: "copper", label: "Cobre", density: 8.96 },
  { id: "titanium", label: "Titanio", density: 4.5 },
  { id: "plastic", label: "Plástico (PA / POM)", density: 1.4 },
  { id: "custom", label: "Otro…", density: null },
]);

export const materialDensity = (id, custom) => {
  if (id === "custom") { const d = Number(custom); return Number.isFinite(d) && d > 0 ? d : null; }
  const m = MASS_MATERIALS.find((x) => x.id === id);
  return m ? m.density : null;
};

/** Volumen (mm³, con signo según la orientación), superficie (mm²) y centro del volumen de los triángulos [tri0, tri0 + triN) de un buffer. `v0` = primer vértice de la malla (no se usa para indexar: el índice ya apunta al buffer completo). */
export function meshProperties(positions, index, tri0, triN) {
  let vol = 0, area = 0, cx = 0, cy = 0, cz = 0;
  if (!triN) return { volume: 0, area: 0, center: null, triangles: 0 };
  // punto de referencia = primer vértice: los tetraedros salen pequeños aunque el modelo esté lejos del origen (menos error de redondeo)
  const r = index[3 * tri0] * 3;
  const rx = positions[r], ry = positions[r + 1], rz = positions[r + 2];
  for (let t = tri0; t < tri0 + triN; t++) {
    const a = index[3 * t] * 3, b = index[3 * t + 1] * 3, c = index[3 * t + 2] * 3;
    const ax = positions[a] - rx, ay = positions[a + 1] - ry, az = positions[a + 2] - rz;
    const bx = positions[b] - rx, by = positions[b + 1] - ry, bz = positions[b + 2] - rz;
    const cx0 = positions[c] - rx, cy0 = positions[c + 1] - ry, cz0 = positions[c + 2] - rz;
    const dv = (ax * (by * cz0 - bz * cy0) - ay * (bx * cz0 - bz * cx0) + az * (bx * cy0 - by * cx0)) / 6;
    vol += dv;
    cx += dv * (ax + bx + cx0) / 4; cy += dv * (ay + by + cy0) / 4; cz += dv * (az + bz + cz0) / 4;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx0 - ax, wy = cy0 - ay, wz = cz0 - az;
    area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
  }
  const center = Math.abs(vol) > 1e-12 ? [rx + cx / vol, ry + cy / vol, rz + cz / vol] : null;
  return { volume: vol, area, center, triangles: triN };
}

/** Suma de propiedades de varias piezas (volumen con signo ya corregido a positivo por quien llama). Centro ponderado por el volumen. */
export function combineProperties(list) {
  let volume = 0, area = 0, sx = 0, sy = 0, sz = 0, used = 0;
  for (const p of list) {
    if (!p || !(p.volume > 0)) continue;
    volume += p.volume; area += p.area || 0; used++;
    if (p.center) { sx += p.volume * p.center[0]; sy += p.volume * p.center[1]; sz += p.volume * p.center[2]; }
  }
  return { volume, area, center: volume > 0 ? [sx / volume, sy / volume, sz / volume] : null, used };
}

export const massKg = (volumeMm3, densityGcm3) => (Number.isFinite(volumeMm3) && Number.isFinite(densityGcm3) ? (volumeMm3 / 1000) * densityGcm3 / 1000 : null);

/** ¿Tiene sentido el volumen como el de un sólido? Positivo, no mayor que la caja que lo contiene y no ridículamente pequeño (una superficie suelta o una malla abierta da casi 0). */
export function isReliable(props, bboxSize) {
  if (!props || !(props.volume > 0) || !bboxSize) return false;
  const box = bboxSize[0] * bboxSize[1] * bboxSize[2];
  if (!(box > 0)) return false;
  const ratio = props.volume / box;
  return ratio > 1e-4 && ratio <= 1.02;
}

/** Texto de un número con coma decimal y los decimales que pidan (miles con punto solo en el texto largo). */
export const fmtNum = (n, d = 2) => (Number.isFinite(n) ? n.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
