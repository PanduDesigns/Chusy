// ============================================================================
// Cubo de vistas (v101): un cubo CSS 3D en una esquina del visor que gira igual que la cámara; al pulsar una cara se va a esa vista. Lógica pura (sin DOM ni Three.js).
//
//   cubeFaces(upAxis)            →  [{ view, label, transform }]  las 6 caras: `transform` es el matrix3d CSS de cada cara dentro del cubo (lado `CUBE_SIZE`)
//   cubeCameraTransform(matrixWorldInverse)  →  el matrix3d CSS del cubo entero para que gire como la cámara (acepta `camera.matrixWorldInverse.elements`)
// Las caras se colocan con las MISMAS coordenadas del mundo (x, y, z): lo que hace girar al cubo es la parte de rotación de la matriz de la cámara con el eje Y
// cambiado de signo (en CSS «abajo» es +Y). Cada cara se orienta con su vertical en pantalla: la «frontal» y las laterales con el eje vertical arriba; «planta» e
// «inferior» con la frontal hacia abajo / arriba, como pide cadViewDirection (cad-viewer.js).
// ============================================================================
import { cadViewDirection, cadUpVector } from "./cad-viewer.js";

export const CUBE_SIZE = 64;
export const CUBE_LABELS = Object.freeze({ front: "Frontal", back: "Trasera", top: "Planta", bottom: "Inferior", side: "Derecha", left: "Izquierda" });
export const CUBE_VIEWS = Object.freeze(["front", "back", "top", "bottom", "side", "left"]);

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const neg = (a) => a.map((c) => -c + 0);
const num = (n) => (Math.abs(n) < 1e-9 ? 0 : Math.round(n * 1e6) / 1e6);

export function cubeFaces(upAxis = "y", size = CUBE_SIZE) {
  const up = cadUpVector(upAxis);
  const front = cadViewDirection("front", upAxis);
  const h = size / 2;
  return CUBE_VIEWS.map((view) => {
    const d = cadViewDirection(view, upAxis);
    const dotUp = d[0] * up[0] + d[1] * up[1] + d[2] * up[2];
    const screenUp = view === "top" ? neg(front) : view === "bottom" ? front : up; // «planta»: la frontal queda abajo; «inferior»: arriba
    void dotUp;
    const u = cross(neg(d), screenUp); // «derecha» de la pantalla mirando la cara de frente
    const v = neg(screenUp); // «abajo» de la cara (CSS)
    const m = [...u, 0, ...v, 0, ...d, 0, d[0] * h, d[1] * h, d[2] * h, 1].map(num);
    return { view, label: CUBE_LABELS[view], transform: `matrix3d(${m.join(",")})` };
  });
}

export function cubeCameraTransform(e) {
  const m = [];
  for (let j = 0; j < 3; j++) m.push(num(e[j * 4]), num(-e[j * 4 + 1]), num(e[j * 4 + 2]), 0);
  m.push(0, 0, 0, 1);
  return `matrix3d(${m.join(",")})`;
}
