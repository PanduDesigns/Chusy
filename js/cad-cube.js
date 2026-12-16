// ============================================================================
// Cubo de vistas (v101): un cubo CSS 3D en una esquina del visor que gira igual que la cámara; al pulsar una cara se va a esa vista. Lógica pura (sin DOM ni Three.js).
//
//   cubeFaces(upAxis)            →  [{ view, label, transform }]  las 6 caras: `transform` es el matrix3d CSS de cada cara dentro del cubo (lado `CUBE_SIZE`)
//   cubeCameraTransform(matrixWorldInverse)  →  el matrix3d CSS del cubo entero para que gire como la cámara (acepta `camera.matrixWorldInverse.elements`)
//
// v106 · el cubo se maneja como el de Inventor:
//   cubeCells(upAxis)                        →  las 9 zonas de cada cara (3 × 3): el centro = la cara, los 4 bordes = la vista de la arista (dos caras a la vez) y las
//                                               4 esquinas = la vista diagonal (tres caras). Cada zona lleva `key` ('1,1,0') y `dir` (unitario) hacia donde se mira.
//   adjacentFaceDirection(right, up, side)   →  la cara contigua a la que llevan las flechas ◀ ▶ ▲ ▼ según cómo está girada la cámara (`right` y `up` son los ejes de pantalla)
//   orbitDirection(dir, up, yaw, pitch)      →  la dirección de la cámara tras girar `yaw` alrededor del eje vertical y `pitch` hacia arriba (arrastrar el cubo)
//   rolledUp(right, way)                     →  el nuevo «arriba» de la cámara al girar la vista 90º alrededor de su eje (↺ ↻)
// Las caras se colocan con las MISMAS coordenadas del mundo (x, y, z): lo que hace girar al cubo es la parte de rotación de la matriz de la cámara con el eje Y
// cambiado de signo (en CSS «abajo» es +Y). Cada cara se orienta con su vertical en pantalla: la «frontal» y las laterales con el eje vertical arriba; «planta» e
// «inferior» con la frontal hacia abajo / arriba, como pide cadViewDirection (cad-viewer.js).
// ============================================================================
import { cadViewDirection, cadUpVector } from "./cad-viewer.js";

export const CUBE_SIZE = 64;
export const CUBE_SIZE_TOUCH = 84; // en una tablet el cubo es más grande para acertar con el dedo en las esquinas
export const CUBE_LABELS = Object.freeze({ front: "Frontal", back: "Trasera", top: "Planta", bottom: "Inferior", side: "Derecha", left: "Izquierda" });
export const CUBE_VIEWS = Object.freeze(["front", "back", "top", "bottom", "side", "left"]);

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const neg = (a) => a.map((c) => -c + 0);
const num = (n) => (Math.abs(n) < 1e-9 ? 0 : Math.round(n * 1e6) / 1e6);

/** Los ejes de una cara del cubo: `d` (hacia fuera), `u` (derecha de la pantalla mirándola de frente) y `v` (abajo, como en CSS). */
function faceBasis(view, upAxis) {
  const up = cadUpVector(upAxis);
  const front = cadViewDirection("front", upAxis);
  const d = cadViewDirection(view, upAxis);
  const screenUp = view === "top" ? neg(front) : view === "bottom" ? front : up; // «planta»: la frontal queda abajo; «inferior»: arriba
  return { d, u: cross(neg(d), screenUp).map((c) => c + 0), v: neg(screenUp) };
}

export function cubeFaces(upAxis = "y", size = CUBE_SIZE) {
  const h = size / 2;
  return CUBE_VIEWS.map((view) => {
    const { d, u, v } = faceBasis(view, upAxis);
    const m = [...u, 0, ...v, 0, ...d, 0, d[0] * h, d[1] * h, d[2] * h, 1].map(num);
    return { view, label: CUBE_LABELS[view], transform: `matrix3d(${m.join(",")})` };
  });
}

const unitVec = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return a.map((c) => num(c / l)); };
const dotV = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Cómo se llama lo que hay en una dirección entera del cubo: «Frontal», «Frontal + Planta» o «Frontal + Planta + Derecha». */
function cellName(key, upAxis) {
  const sum = key.split(",").map(Number);
  const names = CUBE_VIEWS.filter((view) => dotV(cadViewDirection(view, upAxis), sum) > 0.5).map((view) => CUBE_LABELS[view]);
  return names.join(" + ");
}

/**
 * Las 9 zonas de cada cara, en orden de lectura (fila a fila): `{ view, col, row, kind, key, dir, name }`.
 * `col` y `row` valen −1, 0 o 1 (izquierda/arriba … derecha/abajo, mirando la cara de frente). `kind`: «face», «edge» o «corner».
 * Una arista o una esquina aparece en varias caras con la MISMA `key` (la suma de las normales de las caras que toca).
 */
export function cubeCells(upAxis = "y") {
  const out = [];
  CUBE_VIEWS.forEach((view) => {
    const { d, u, v } = faceBasis(view, upAxis);
    for (let row = -1; row <= 1; row++) {
      for (let col = -1; col <= 1; col++) {
        const sum = [0, 1, 2].map((i) => d[i] + col * u[i] + row * v[i] + 0).map((c) => Math.round(c) + 0);
        const key = sum.join(",");
        const nonzero = Math.abs(col) + Math.abs(row);
        out.push({ view, col, row, kind: nonzero === 0 ? "face" : nonzero === 1 ? "edge" : "corner", key, dir: unitVec(sum), name: cellName(key, upAxis) });
      }
    }
  });
  return out;
}

/** El eje del mundo más cercano a un vector, con su signo: [1,0,0], [0,-1,0]… */
export function snapToAxis(vec) {
  let k = 0;
  for (let i = 1; i < 3; i++) if (Math.abs(vec[i]) > Math.abs(vec[k]) + 1e-9) k = i;
  const out = [0, 0, 0];
  out[k] = vec[k] < 0 ? -1 : 1;
  return out;
}

/** A qué cara lleva una flecha (`left`, `right`, `up`, `down`): la cara del mundo que queda más hacia ese lado de la pantalla. */
export function adjacentFaceDirection(camRight, camUp, side) {
  const s = side === "right" ? camRight : side === "left" ? neg(camRight) : side === "up" ? camUp : neg(camUp);
  return snapToAxis(s);
}

/**
 * Gira la dirección de la cámara (del modelo a la cámara): `yaw` radianes alrededor del eje vertical `up` y `pitch` hacia arriba (positivo = la cámara sube).
 * El ángulo con el eje vertical se acota para no pasar del polo (la cámara no da la vuelta).
 */
export function orbitDirection(dir, up, yaw = 0, pitch = 0, margin = 0.02) {
  const u = unitVec(up), d = unitVec(dir);
  const c = Math.min(1, Math.max(-1, dotV(d, u)));
  let h = [0, 1, 2].map((i) => d[i] - u[i] * c);
  if (Math.hypot(h[0], h[1], h[2]) < 1e-6) h = Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 0, 1]);
  h = unitVec(h);
  const uh = cross(u, h);
  const h2 = [0, 1, 2].map((i) => h[i] * Math.cos(yaw) + uh[i] * Math.sin(yaw));
  const phi = Math.min(Math.PI - margin, Math.max(margin, Math.acos(c) - pitch));
  return unitVec([0, 1, 2].map((i) => u[i] * Math.cos(phi) + h2[i] * Math.sin(phi)));
}

/** El «arriba» de la cámara tras girar la vista 90º: `cw` (↻, la imagen gira en el sentido del reloj) o `ccw` (↺). */
export function rolledUp(camRight, way) {
  return unitVec(way === "cw" ? neg(camRight) : camRight);
}

export function cubeCameraTransform(e) {
  const m = [];
  for (let j = 0; j < 3; j++) m.push(num(e[j * 4]), num(-e[j * 4 + 1]), num(e[j * 4 + 2]), 0);
  m.push(0, 0, 0, 1);
  return `matrix3d(${m.join(",")})`;
}
