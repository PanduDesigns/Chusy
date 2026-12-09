// ============================================================================
// Colores del visor 3D (v100): gris, colores del STEP o cada pieza de un color. Lógica pura (sin DOM ni Three.js).
//
//   CAD_COLOR_MODES / CAD_COLOR_LABELS
//   resolveColorMode(requested, { hasColors, pieces })  →  { mode, available: { gray, real, parts } }
//       `requested` = lo elegido (o `null` si no ha elegido nunca). Sin elección: «real» si el STEP trae colores y, si no, gris. Una opción que no está
//       disponible en este modelo (el STEP no trae colores / solo hay una pieza) cae a gris sin borrar la preferencia guardada.
//   partColorLinear(i)  →  [r, g, b] en LINEAL (el espacio de trabajo de Three.js) de la pieza número `i`: tonos repartidos con el ángulo áureo, para
//                          que piezas seguidas no se parezcan, con dos claridades alternas.
// ============================================================================
export const CAD_COLOR_MODES = Object.freeze(["gray", "real", "parts"]);
export const CAD_COLOR_LABELS = Object.freeze({ gray: "Gris", real: "Colores del STEP", parts: "Cada pieza de un color" });

export function resolveColorMode(requested, { hasColors = false, pieces = 0 } = {}) {
  const available = { gray: true, real: !!hasColors, parts: pieces > 1 };
  const wanted = CAD_COLOR_MODES.includes(requested) ? requested : hasColors ? "real" : "gray";
  return { mode: available[wanted] ? wanted : "gray", available };
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

function hslToSrgb(h, s, l) {
  const f = (n) => { const k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}

export function partColorLinear(i) {
  const n = Math.max(0, Math.floor(Number(i) || 0));
  const hue = (n * 0.6180339887498949) % 1;
  return hslToSrgb(hue, 0.62, n % 2 ? 0.52 : 0.64).map(srgbToLinear);
}
