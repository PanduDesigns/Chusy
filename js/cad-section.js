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
// Convención: el plano deja ver lo que cumple `normal · p + constant >= 0` (la de Three.js). Por defecto se conserva el lado de
// coordenadas MENORES (se quita lo que queda hacia el +eje, que es hacia donde mira la vista isométrica); `flip` conserva el otro.
// ============================================================================

export const SECTION_AXES = Object.freeze(["x", "y", "z"]);
export const SECTION_INTERIOR_COLOR = Object.freeze([0.96, 0.55, 0.13]); // sRGB (se escribe tras la conversión de color: es el color que se ve)
const AXIS_INDEX = { x: 0, y: 1, z: 2 };
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);

/**
 * El plano de corte. `bounds` = `{ min: [x,y,z], max: [x,y,z] }` (mm). `t` ∈ [0, 1] es la posición dentro de la caja a lo largo del eje.
 */
export function computeSectionPlane(bounds, { axis = "x", t = 0.5, flip = false } = {}) {
  const a = SECTION_AXES.includes(axis) ? axis : "x";
  const k = AXIS_INDEX[a];
  const min = Number(bounds && bounds.min && bounds.min[k]);
  const max = Number(bounds && bounds.max && bounds.max[k]);
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) && max >= lo ? max : lo;
  const position = lo + clamp01(t) * (hi - lo);
  const sign = flip ? 1 : -1; // sin invertir: se queda lo que está por debajo de `position` (normal hacia -eje)
  const normal = [0, 0, 0];
  normal[k] = sign;
  return { axis: a, normal, constant: -sign * position, position, min: lo, max: hi, flip: !!flip };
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
  return `${plane.axis.toUpperCase()} = ${(Math.round(plane.position * 10) / 10).toLocaleString("es-ES")} mm`;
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
