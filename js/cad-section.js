// ============================================================================
// Sección del visor 3D (v98): un plano de corte para ver las piezas POR DENTRO.
//
// Lógica pura (sin DOM): el visor (components/cad-viewer-modal.js) la usa para colocar el plano de Three.js (`renderer.clippingPlanes`),
// para descartar los clics que caerían en la parte cortada y para pintar de naranja el interior de las piezas cortadas.
//
//   computeSectionPlane(bounds, { axis, t, flip })  →  { axis, normal, constant, position, min, max, flip }
//   isPointClipped(plane, point)                    →  true si el punto queda en la parte que se corta (no se ve)
//   installSectionShading(THREE, material)          →  { uniforms } — las caras VISTAS POR DETRÁS salen en naranja con un poco de sombreado
//
// v101: también por una cara elegida (`vector`), con tapa de color (stencil, en cad-model.js) y arrastrando el plano.
//
// Convención: el plano deja ver lo que cumple `normal · p + constant >= 0` (la de Three.js). Por defecto se conserva el lado de
// coordenadas MENORES (se quita lo que queda hacia el +eje, que es hacia donde mira la vista isométrica); `flip` conserva el otro.
// ============================================================================

export const SECTION_AXES = Object.freeze(["x", "y", "z"]);
export const SECTION_CAP_COLOR = 0xd9480f; // la tapa del corte (v101): un naranja más oscuro que el interior
export const SECTION_INTERIOR_COLOR = Object.freeze([0.96, 0.55, 0.13]); // sRGB (se escribe tras la conversión de color: es el color que se ve)
const AXIS_INDEX = { x: 0, y: 1, z: 2 };
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);

/**
 * El plano de corte. `bounds` = `{ min: [x,y,z], max: [x,y,z] }` (mm). `t` ∈ [0, 1] es la posición dentro de la caja a lo largo del eje.
 * v101: en lugar de un eje X/Y/Z puede ser `vector` (la normal de una cara elegida; cualquier dirección): la posición se mide a lo largo de ese vector
 * (de la esquina de la caja más baja a la más alta) y todo lo demás —invertir, lado que se conserva— funciona igual.
 */
export function computeSectionPlane(bounds, { axis = "x", vector = null, t = 0.5, flip = false } = {}) {
  const custom = !!vector && vector.length >= 3 && vector.every(Number.isFinite) && Math.hypot(vector[0], vector[1], vector[2]) > 1e-9;
  const a = SECTION_AXES.includes(axis) ? axis : "x";
  const dir = custom ? unit3(vector) : [0, 0, 0].map((_, i) => (i === AXIS_INDEX[a] ? 1 : 0));
  const lo0 = bounds && bounds.min ? bounds.min : [0, 0, 0];
  const hi0 = bounds && bounds.max ? bounds.max : lo0;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 8; i++) {
    const c = [i & 1 ? hi0[0] : lo0[0], i & 2 ? hi0[1] : lo0[1], i & 4 ? hi0[2] : lo0[2]].map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
    const d = dir[0] * c[0] + dir[1] * c[1] + dir[2] * c[2];
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  if (!Number.isFinite(lo) || hi < lo) { lo = 0; hi = 0; }
  const position = lo + clamp01(t) * (hi - lo);
  const sign = flip ? 1 : -1; // sin invertir: se queda lo que está por debajo de `position` (normal hacia -eje)
  const normal = dir.map((c) => c * sign + 0);
  return { axis: custom ? "custom" : a, normal, constant: -sign * position + 0, position, min: lo, max: hi, flip: !!flip, vector: dir, custom };
}

function unit3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

/** La posición (0–1) que corresponde a un punto: `t` para que el plano de `vector` pase por `point` (cortar por una cara elegida). */
export function sectionTForPoint(bounds, vector, point) {
  const base = computeSectionPlane(bounds, { vector, t: 0 });
  const span = base.max - base.min;
  const d = base.vector[0] * point[0] + base.vector[1] * point[1] + base.vector[2] * point[2];
  return span > 1e-9 ? clamp01((d - base.min) / span) : 0.5;
}

/**
 * Arrastrar el plano con el ratón: el parámetro `s` del punto de la recta `axisPoint + s·axisDir` más cercano al rayo del puntero
 * (`origin`, `direction`). Si el rayo es paralelo a la recta devuelve `null`. La diferencia de `s` entre dos movimientos es lo que se desplaza el plano.
 */
export function closestParamOnAxis(origin, direction, axisPoint, axisDir) {
  const d = direction, e = axisDir;
  const w = [origin[0] - axisPoint[0], origin[1] - axisPoint[1], origin[2] - axisPoint[2]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const A = dot(d, d), B = dot(d, e), C = dot(e, e), D = dot(d, w), E = dot(e, w);
  const den = A * C - B * B;
  if (Math.abs(den) < 1e-12) return null;
  return (A * E - B * D) / den;
}

/**
 * El cuadro del plano de corte: su centro, dos vectores unitarios `u` y `v` dentro del plano y el ancho/alto que cubre la caja del modelo (con un
 * margen del 6 %). El centro va un pelo hacia el lado que se ve (`nudge` mm) para que el propio plano de corte no recorte el cuadro.
 */
export function sectionQuad(bounds, plane, nudge = 0) {
  const n = plane.vector;
  const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  // los ejes alineados conservan «las otras dos coordenadas» (X→Y,Z · Y→X,Z · Z→X,Y), como el cuadro de la v98
  let u, v;
  if (!plane.custom) { const k = AXIS_INDEX[plane.axis]; const rest = [0, 1, 2].filter((i) => i !== k); u = [0, 0, 0]; v = [0, 0, 0]; u[rest[0]] = 1; v[rest[1]] = 1; }
  else { u = unit3(cross(ref, n)); v = unit3(cross(n, u)); }
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  const lo = bounds.min, hi = bounds.max;
  for (let i = 0; i < 8; i++) {
    const c = [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
    const du = u[0] * c[0] + u[1] * c[1] + u[2] * c[2], dv = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
    u0 = Math.min(u0, du); u1 = Math.max(u1, du); v0 = Math.min(v0, dv); v1 = Math.max(v1, dv);
  }
  const mu = (u0 + u1) / 2, mv = (v0 + v1) / 2;
  const side = Math.sign(plane.normal[0] * n[0] + plane.normal[1] * n[1] + plane.normal[2] * n[2]) * nudge; // la normal apunta al lado que se ve
  const center = [0, 1, 2].map((i) => n[i] * (plane.position + side) + u[i] * mu + v[i] * mv);
  return { center, u, v, normal: n, width: Math.max((u1 - u0) * 1.06, 1), height: Math.max((v1 - v0) * 1.06, 1) };
}

/** ¿Queda el punto en la parte cortada (la que no se ve)? Con una pizca de tolerancia para que los puntos SOBRE el plano cuenten como visibles. */
export function isPointClipped(plane, point, epsilon = 1e-6) {
  if (!plane || !point) return false;
  const d = plane.normal[0] * point[0] + plane.normal[1] * point[1] + plane.normal[2] * point[2] + plane.constant;
  return d < -epsilon;
}

/** `Math.round` a 1 decimal, para enseñar la posición del plano en mm. */
export function formatSectionPosition(plane) {
  if (!plane) return "";
  const label = plane.custom ? "Cara" : plane.axis.toUpperCase();
  return `${label} = ${(Math.round(plane.position * 10) / 10).toLocaleString("es-ES")} mm`;
}

/**
 * Hace que las caras de un MeshStandardMaterial vistas POR DETRÁS (el interior de una pieza cortada) salgan en naranja, con algo de
 * sombreado según cómo miran a la cámara para que se entienda la forma. Inyecta unas líneas en el fragment shader de Three.js;
 * `uniforms.uSectionOn.value` = 1 lo activa y 0 lo apaga (sin sección no cambia nada). Devuelve `{ uniforms, disable }` (`disable()` quita el parche).
 */
export function installSectionShading(THREE, material, color = SECTION_INTERIOR_COLOR) {
  const uniforms = { uSectionOn: { value: 0 }, uSectionColor: { value: new THREE.Vector3(color[0], color[1], color[2]) } };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSectionOn = uniforms.uSectionOn;
    shader.uniforms.uSectionColor = uniforms.uSectionColor;
    shader.fragmentShader = patchSectionFragment(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => "chusy-section-v98";
  // Red de seguridad: si un navegador no compilara el shader parcheado, se vuelve al shader de serie (el corte sigue, sin naranja) en vez de dejar la pieza sin dibujar.
  const disable = () => {
    uniforms.uSectionOn.value = 0;
    material.onBeforeCompile = () => {};
    material.customProgramCacheKey = () => "chusy-section-off";
    material.needsUpdate = true;
  };
  return { uniforms, disable };
}

/** El fragment shader de Three.js con la rama de «cara vista por detrás». Se exporta para poder comprobarlo contra la versión de Three.js que se use. */
export function patchSectionFragment(source) {
  const decl = "uniform float uSectionOn;\nuniform vec3 uSectionColor;\nvoid main() {";
  const body = "#include <dithering_fragment>\n  if (uSectionOn > 0.5 && !gl_FrontFacing) {\n    float facing = abs(dot(normalize(normal), vec3(0.0, 0.0, 1.0)));\n    gl_FragColor = vec4(uSectionColor * (0.62 + 0.38 * facing), 1.0);\n  }";
  if (!source.includes("void main() {") || !source.includes("#include <dithering_fragment>")) return source; // otra versión de Three.js: sin color de interior, pero sin romper nada
  return source.replace("void main() {", decl).replace("#include <dithering_fragment>", body);
}
