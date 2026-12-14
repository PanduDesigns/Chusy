// ============================================================================
// Modelo 3D del visor (v90): del resultado de occt-import-js a una malla de Three.js con sus CARAS LÓGICAS.
//
// Three.js NO se importa aquí (se carga bajo demanda desde un CDN, ver cad-engine.js): cada función recibe el espacio de
// nombres `THREE` como primer parámetro. Así este archivo se prueba en Node con el paquete `three` de npm y un STEP real.
//
// Caras. Cada `mesh.brep_faces` de occt-import-js dice, por cada cara B-Rep, desde qué triángulo hasta cuál (ambos
// incluidos) la forman; se conserva tal cual para poder seleccionar y resaltar una cara ENTERA al hacer clic. Si el STEP
// no las trae (o faltan triángulos por cubrir), se agrupan los triángulos coplanares contiguos (cad-viewer.js,
// groupCoplanarTriangles). Cada cara recibe un `faceId` único en todo el modelo.
//
// v94 · Piezas complejas (ensamblajes). occt-import-js devuelve UNA malla por cada instancia de pieza: un ensamblaje de 20 MB son 5.900 mallas
// y 1,2 millones de triángulos, o sea ~12.000 llamadas de dibujo (malla + aristas) por fotograma: la navegación va a saltos. Para eso:
//   · planCadBuild decide qué se construye: la VISTA SIMPLIFICADA muestra primero las piezas grandes hasta un presupuesto de triángulos
//     y deja fuera la tornillería y las piezas diminutas (siguen en memoria: extendCadModel las añade con «Mostrar todo»);
//   · las mallas pequeñas se FUSIONAN en trozos espaciales (orden de Morton, ~80.000 triángulos): unas decenas de llamadas en vez de miles,
//     y el rayo de los clics sigue descartando trozos enteros por su esfera envolvente;
//   · las aristas de un modelo grande salen de los BORDES de cada cara B-Rep (cuesta una pasada por los triángulos) en vez de
//     EdgesGeometry (que compara ángulos y construye cadenas de texto por vértice);
//   · buildCadModelAsync construye por tandas cediendo el hilo al navegador, para poder enseñar el avance y cancelar.
// Con pocos triángulos todo funciona exactamente como antes (una malla = una pieza, aristas por ángulo).
// ============================================================================
import { buildFaceDescriptor, groupCoplanarTriangles, snapPointToTriangle } from "./cad-viewer.js";
import { partColorLinear } from "./cad-colors.js";
import { meshProperties, combineProperties, isReliable } from "./cad-mass.js";

const NO_FACE = 0xffffffff;

/** Un color de occt-import-js (`[r, g, b]` en lineal, 0–1) o `null`. */
const colorOrNull = (c) => (Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((v) => Number.isFinite(v)) ? [c[0], c[1], c[2]] : null);

/** Los triángulos de una malla repartidos en caras: `[{ triangles: number[] }]`. */
function splitIntoFaces(mesh, positions, indices, triCount) {
  const faces = [];
  const owner = new Uint32Array(triCount).fill(NO_FACE);
  (Array.isArray(mesh.brep_faces) ? mesh.brep_faces : []).forEach((range) => {
    const first = Number(range && range.first);
    const last = Number(range && range.last);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || last >= triCount) return;
    const triangles = [];
    for (let t = first; t <= last; t++) if (owner[t] === NO_FACE) { owner[t] = faces.length; triangles.push(t); }
    if (triangles.length) faces.push({ triangles, source: "brep", color: colorOrNull(range.color) });
  });
  // Lo que ninguna cara B-Rep cubre (o todo, si el STEP no las trae): triángulos coplanares contiguos.
  const rest = [];
  for (let t = 0; t < triCount; t++) if (owner[t] === NO_FACE) rest.push(t);
  if (rest.length) {
    const sub = new Uint32Array(rest.length * 3);
    rest.forEach((t, i) => { sub[3 * i] = indices[3 * t]; sub[3 * i + 1] = indices[3 * t + 1]; sub[3 * i + 2] = indices[3 * t + 2]; });
    groupCoplanarTriangles(positions, sub).forEach((group) => faces.push({ triangles: group.map((i) => rest[i]), source: "coplanar" }));
  }
  return faces;
}

// ---------------------------------------------------------------------------
// v94 · Planificar qué se construye y cómo se agrupa
// ---------------------------------------------------------------------------

const arr = (a) => (a && a.length !== undefined ? a : []);

/** Por cada malla del resultado de occt-import-js: `{ index, tris, min, max, center, diag }` (caja envolvente en mm). Una pasada por los vértices. */
export function summarizeMeshes(occtResult) {
  const out = [];
  ((occtResult && occtResult.meshes) || []).forEach((m, index) => {
    const pos = m && m.attributes && m.attributes.position && m.attributes.position.array;
    const idx = m && m.index && m.index.array;
    if (!pos || !pos.length || !idx || idx.length < 3) return;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i + 2 < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    out.push({
      index, tris: Math.floor(idx.length / 3), min: [x0, y0, z0], max: [x1, y1, z1],
      center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], diag: Math.hypot(x1 - x0, y1 - y0, z1 - z0),
    });
  });
  return out;
}

/** Código de Morton (orden espacial en Z) de un punto normalizado a 0..1023 por eje: las mallas cercanas en el espacio quedan seguidas. */
function morton3(x, y, z) {
  const spread = (v) => { v &= 0x3ff; v = (v | (v << 16)) & 0x030000ff; v = (v | (v << 8)) & 0x0300f00f; v = (v | (v << 4)) & 0x030c30c3; v = (v | (v << 2)) & 0x09249249; return v; };
  return (spread(x) | (spread(y) << 1) | (spread(z) << 2)) >>> 0;
}

export const CAD_BUILD_DEFAULTS = Object.freeze({
  chunkAbove: 250000,     // por encima de estos triángulos (o de CHUNK_MESHES mallas) se fusionan mallas pequeñas en trozos
  chunkMeshes: 400,
  chunkTriangles: 80000,  // tamaño objetivo de cada trozo
  simplifyAbove: 450000,  // por encima de esto, la vista simplificada deja fuera las piezas más pequeñas
  triangleBudget: 350000, // triángulos que enseña la vista simplificada
  keepFraction: 0.05,     // una pieza con la diagonal de al menos esta fracción de la del conjunto se muestra siempre
});

/** Agrupa mallas (en orden espacial) en trozos de ≈`chunkTriangles` triángulos; una malla más grande que eso va sola. */
function groupSummaries(list, bounds, chunkTriangles) {
  const size = [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]];
  const norm = (v, k) => (size[k] > 0 ? Math.min(1023, Math.max(0, Math.floor(((v - bounds.min[k]) / size[k]) * 1023))) : 0);
  const sorted = list.slice().sort((a, b) => morton3(norm(a.center[0], 0), norm(a.center[1], 1), norm(a.center[2], 2)) - morton3(norm(b.center[0], 0), norm(b.center[1], 1), norm(b.center[2], 2)));
  const groups = [];
  let cur = [];
  let curTris = 0;
  const flush = () => { if (cur.length) groups.push(cur); cur = []; curTris = 0; };
  sorted.forEach((m) => {
    if (m.tris >= chunkTriangles) { flush(); groups.push([m.index]); return; }
    if (curTris + m.tris > chunkTriangles) flush();
    cur.push(m.index);
    curTris += m.tris;
  });
  flush();
  return groups;
}

/**
 * Decide cómo se construye un resultado de occt-import-js (ver la cabecera): `summaries` sale de summarizeMeshes. Devuelve
 *   { heavy, simplified, shown: [mallas], hidden: [mallas], groups: [[mallas…]], edgeMode: 'angle' | 'boundary',
 *     totalMeshes, totalTriangles, shownTriangles, bounds }
 * `heavy` = se fusiona en trozos y las aristas salen de los bordes de cara; `simplified` = hay piezas fuera (`hidden`).
 * Un modelo pequeño devuelve `heavy:false, simplified:false` y un grupo por malla (el comportamiento de siempre).
 */
export function planCadBuild(summaries, options = {}) {
  const o = { ...CAD_BUILD_DEFAULTS, ...options };
  const list = Array.isArray(summaries) ? summaries : [];
  const totalTriangles = list.reduce((n, m) => n + m.tris, 0);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  list.forEach((m) => { for (let k = 0; k < 3; k++) { if (m.min[k] < min[k]) min[k] = m.min[k]; if (m.max[k] > max[k]) max[k] = m.max[k]; } });
  const bounds = { min, max };
  const totalDiag = list.length ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0;
  const heavy = totalTriangles > o.chunkAbove || list.length > o.chunkMeshes;
  const simplified = totalTriangles > o.simplifyAbove;
  let shownList = list;
  if (simplified) {
    // Las más grandes primero hasta el presupuesto de triángulos; las que miden ≥ keepFraction del conjunto entran siempre.
    const bySize = list.slice().sort((a, b) => b.diag - a.diag);
    let used = 0;
    const keep = new Set();
    bySize.forEach((m) => {
      if (used + m.tris <= o.triangleBudget || m.diag >= o.keepFraction * totalDiag || !keep.size) { keep.add(m.index); used += m.tris; }
    });
    shownList = list.filter((m) => keep.has(m.index));
  }
  const shownSet = new Set(shownList.map((m) => m.index));
  const hidden = list.filter((m) => !shownSet.has(m.index)).map((m) => m.index);
  const groups = heavy ? groupSummaries(shownList, bounds, o.chunkTriangles) : shownList.map((m) => [m.index]);
  return {
    heavy, simplified: simplified && hidden.length > 0, shown: shownList.map((m) => m.index), hidden, groups,
    edgeMode: heavy ? "boundary" : "angle", totalMeshes: list.length, totalTriangles,
    shownTriangles: shownList.reduce((n, m) => n + m.tris, 0), bounds, options: o,
  };
}

/** Los grupos de unas mallas concretas (para «Mostrar todo»: las que estaban fuera), con los mismos criterios que el plan original. */
export function planGroupsFor(summaries, indices, options = {}) {
  const o = { ...CAD_BUILD_DEFAULTS, ...options };
  const set = new Set(indices);
  const subset = (summaries || []).filter((m) => set.has(m.index));
  if (!subset.length) return [];
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  subset.forEach((m) => { for (let k = 0; k < 3; k++) { if (m.min[k] < bounds.min[k]) bounds.min[k] = m.min[k]; if (m.max[k] > bounds.max[k]) bounds.max[k] = m.max[k]; } });
  return groupSummaries(subset, bounds, o.chunkTriangles);
}

/** Une varias mallas de occt-import-js en UNA (vértices e índices concatenados; los rangos `brep_faces` desplazados). */
export function mergeOcctMeshes(meshes) {
  const list = (meshes || []).filter((m) => m && m.attributes && m.attributes.position && m.attributes.position.array && m.index && m.index.array);
  let vCount = 0, iCount = 0, allNormals = true;
  list.forEach((m) => {
    vCount += m.attributes.position.array.length;
    iCount += m.index.array.length;
    const n = m.attributes.normal && m.attributes.normal.array;
    if (!n || n.length !== m.attributes.position.array.length) allNormals = false;
  });
  const position = new Float32Array(vCount);
  const normal = allNormals ? new Float32Array(vCount) : null;
  const index = new Uint32Array(iCount);
  const brepFaces = [];
  let vOff = 0, iOff = 0;
  list.forEach((m) => {
    const p = m.attributes.position.array;
    const ix = m.index.array;
    position.set(p, vOff);
    if (normal) normal.set(m.attributes.normal.array, vOff);
    const vBase = vOff / 3;
    const tBase = iOff / 3;
    for (let k = 0; k < ix.length; k++) index[iOff + k] = ix[k] + vBase;
    arr(m.brep_faces).forEach((f) => brepFaces.push({ first: f.first + tBase, last: f.last + tBase, color: f.color || null }));
    vOff += p.length;
    iOff += ix.length;
  });
  return { name: "merged", attributes: { position: { array: position }, ...(normal ? { normal: { array: normal } } : {}) }, index: { array: index }, brep_faces: brepFaces };
}

/**
 * Segmentos (pares de puntos) de los BORDES de las caras B-Rep: las aristas que solo recorre un triángulo de su cara. Float32Array de 6 por segmento.
 * v102: sin `Map`. Cada cara reúne las claves de sus aristas (`menor·vértices + mayor`) en un Float64Array, las ordena (ordenar es nativo y muy rápido en trozos
 * pequeños) y se quedan las que aparecen UNA vez. Es ~4 veces más rápido que el `Map` en un ensamblaje de 6.000 piezas (y no deja basura al recolector); el orden de los
 * segmentos dentro de cada cara ya no es el de aparición, pero solo se usa para dibujarlos. Las caras de un mismo modelo no comparten vértices, así que no hace falta
 * contar entre caras.
 */
export function boundaryEdgePositions(positions, index, faces) {
  const verts = positions.length / 3;
  let total = 0;
  for (const f of faces) total += f.triangles.length * 3;
  const keys = new Float64Array(total);
  const single = new Uint8Array(total); // 1 = la arista de esta posición aparece una sola vez
  let off = 0, count = 0;
  for (const f of faces) {
    const tris = f.triangles;
    const start = off;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i] * 3;
      const a = index[t], b = index[t + 1], c = index[t + 2];
      keys[off++] = a < b ? a * verts + b : b * verts + a;
      keys[off++] = b < c ? b * verts + c : c * verts + b;
      keys[off++] = c < a ? c * verts + a : a * verts + c;
    }
    const face = keys.subarray(start, off);
    face.sort();
    for (let i = 0; i < face.length; i++) {
      if ((i === 0 || face[i] !== face[i - 1]) && (i === face.length - 1 || face[i] !== face[i + 1])) { single[start + i] = 1; count++; }
    }
  }
  const out = new Float32Array(count * 6);
  let o = 0;
  for (let i = 0; i < total; i++) {
    if (!single[i]) continue;
    const key = keys[i];
    const u = Math.floor(key / verts), w = key - u * verts;
    out[o++] = positions[3 * u]; out[o++] = positions[3 * u + 1]; out[o++] = positions[3 * u + 2];
    out[o++] = positions[3 * w]; out[o++] = positions[3 * w + 1]; out[o++] = positions[3 * w + 2];
  }
  return out;
}

const nextTick = () => new Promise((r) => setTimeout(r, 0));

export const GHOST_OPACITY = 0.18;

/** Estado compartido de una construcción (la síncrona y la asíncrona usan exactamente las mismas funciones). */
function createBuildContext(THREE, { edgeAngle, color, edgeColor, edgeMode }) {
  const group = new THREE.Group();
  group.name = "cad-model";
  return {
    THREE, edgeAngle, edgeMode, group, parts: [], faces: [],
    baseColor: color, defaultRGB: (() => { const c = new THREE.Color(color); return [c.r, c.g, c.b]; })(), hasColors: false, // v100: colores del visor
    material: new THREE.MeshStandardMaterial({
      color, metalness: 0.15, roughness: 0.6, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, // empuja la malla hacia atrás: las aristas se ven limpias por delante
    }),
    edgeMaterial: new THREE.LineBasicMaterial({ color: edgeColor }),
    // v98 · materiales «invisibles»: una malla fusionada con piezas ocultas se dibuja por grupos (visibles / ocultos), ver setCadMeshesHidden
    hiddenMaterial: new THREE.MeshBasicMaterial({ visible: false }),
    hiddenLineMaterial: new THREE.LineBasicMaterial({ visible: false }),
    // v101 · piezas transparentes («fantasma»): se dibujan con estos materiales (translúcidos, sin escribir profundidad) y los rayos las atraviesan
    ghostMaterial: new THREE.MeshStandardMaterial({
      color, metalness: 0.15, roughness: 0.6, side: THREE.DoubleSide, transparent: true, opacity: GHOST_OPACITY, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    }),
    ghostLineMaterial: new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.28, depthWrite: false }),
    nextSource: 0,
  };
}

/** Posición (en `sources`) de la malla de origen que contiene el triángulo `tri` (las mallas fusionadas van seguidas, por orden). */
function sourceSlot(sources, tri) {
  let lo = 0, hi = sources.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sources[mid].tri0 <= tri) lo = mid; else hi = mid - 1;
  }
  return lo;
}
const sourceOfTriangle = (sources, tri) => sources[sourceSlot(sources, tri)].mesh;

/** El índice de malla (del resultado de occt-import-js) al que pertenece un triángulo de una pieza del modelo. */
export function cadMeshOfTriangle(part, tri) {
  return sourceOfTriangle(part.sources, tri);
}

/**
 * ¿El impacto de un rayo (`intersection` de THREE.Raycaster) cae en una pieza que no cuenta? Oculta O transparente (v101: los rayos atraviesan las piezas
 * fantasma, para medir y elegir lo que hay detrás). Raycaster no mira `visible`, así que hay que preguntarlo.
 */
export function isCadHitHidden(model, intersection) {
  if (!model || !intersection || !intersection.object) return false;
  if (!(model.hidden && model.hidden.size) && !(model.ghost && model.ghost.size)) return false;
  const part = model.parts[intersection.object.userData.partIndex];
  if (!part || !Number.isInteger(intersection.faceIndex)) return false;
  return isCadMeshHidden(model, cadMeshOfTriangle(part, intersection.faceIndex));
}

/** ¿Está oculta o transparente la malla de origen `meshIndex`? (para descartar caras de piezas que no cuentan al buscar bordes, etc.) */
export function isCadMeshHidden(model, meshIndex) {
  return !!(model && ((model.hidden && model.hidden.has(meshIndex)) || (model.ghost && model.ghost.has(meshIndex))));
}

/** Los índices de malla ya dibujados (las de la vista simplificada que no se han construido no cuentan). */
export function builtCadMeshes(model) {
  const out = new Set();
  model.parts.forEach((p) => p.sources.forEach((s) => out.add(s.mesh)));
  return out;
}

/**
 * v98/v101 · Estado de cada malla de origen: normal, OCULTA (`hidden`) o TRANSPARENTE (`ghost`; oculto manda). Una pieza que es una sola malla se
 * cambia con `mesh.visible` y su material. Una malla FUSIONADA (modelos pesados) se dibuja por grupos del mismo buffer: tramos con el material normal,
 * el invisible o el translúcido, así los índices de triángulo no cambian (los clics, las caras y las medidas siguen valiendo) y las llamadas de dibujo
 * solo crecen con los tramos alternos. Si hay tapas de sección (setCadSectionCaps) siguen el mismo estado.
 */
export function setCadMeshStates(model, { hidden = model.hidden, ghost = model.ghost } = {}) {
  const ctx = model._ctx;
  const H = new Set(hidden || []);
  const G = new Set([...(ghost || [])].filter((m) => !H.has(m)));
  model.hidden = H;
  model.ghost = G;
  const stateOf = (m) => (H.has(m) ? 1 : G.has(m) ? 2 : 0);
  const matsOf = (st) => (st === 2 ? [ctx.ghostMaterial, ctx.ghostLineMaterial] : [ctx.material, ctx.edgeMaterial]);
  model.parts.forEach((part) => {
    const srcs = part.sources;
    const states = srcs.map((src) => stateOf(src.mesh));
    part.geometry.clearGroups();
    part.edges.geometry.clearGroups();
    const first = states[0];
    if (states.every((st) => st === first)) {
      part.mesh.visible = first !== 1;
      const [mat, line] = matsOf(first);
      part.mesh.material = mat;
      part.edges.material = line;
      setPartCaps(part, ctx, first === 0 ? "normal" : "off");
      return;
    }
    part.mesh.visible = true;
    part.mesh.material = [ctx.material, ctx.hiddenMaterial, ctx.ghostMaterial];
    part.edges.material = [ctx.edgeMaterial, ctx.hiddenLineMaterial, ctx.ghostLineMaterial];
    let a = 0;
    while (a < srcs.length) {
      const state = states[a];
      let b = a;
      while (b + 1 < srcs.length && states[b + 1] === state) b++;
      const f = srcs[a], l = srcs[b];
      part.geometry.addGroup(f.tri0 * 3, (l.tri0 + l.triN - f.tri0) * 3, state);
      const edgeCount = l.edge0 + l.edgeN - f.edge0;
      if (edgeCount > 0) part.edges.geometry.addGroup(f.edge0, edgeCount, state);
      a = b + 1;
    }
    setPartCaps(part, ctx, "groups");
  });
}

/** Compatibilidad (v98): ocultar un conjunto de mallas sin tocar las transparentes. */
export function setCadMeshesHidden(model, hiddenSet) {
  setCadMeshStates(model, { hidden: hiddenSet, ghost: model.ghost });
}

/** Opacidad de las piezas transparentes (0–1). */
export function setCadGhostOpacity(model, opacity) {
  const o = Math.min(1, Math.max(0.02, Number.isFinite(opacity) ? opacity : GHOST_OPACITY));
  model._ctx.ghostMaterial.opacity = o;
  model._ctx.ghostLineMaterial.opacity = Math.min(1, o * 1.6);
}

/** Pone el material translúcido al día con el principal (colores por vértice, alámbrico…). Se llama tras cambiar el modo de color o el alámbrico. */
export function syncCadGhost(model) {
  const ctx = model._ctx;
  const g = ctx.ghostMaterial, m = ctx.material;
  if (g.vertexColors !== m.vertexColors || g.wireframe !== m.wireframe) { g.vertexColors = m.vertexColors; g.wireframe = m.wireframe; g.needsUpdate = true; }
  g.color.copy(m.color);
}

// ---- v101 · tapas de la sección (stencil), explosionado y resaltado de piezas ----------------------------------------------------------

/** Los dos materiales «de plantilla» (stencil) de la tapa: las caras traseras suman 1 y las delanteras restan 1 donde hay material; no dibujan nada. */
function capMaterials(ctx) {
  if (!ctx.capMats) {
    const { THREE } = ctx;
    const common = { colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc };
    ctx.capMats = {
      back: new THREE.MeshBasicMaterial({ ...common, side: THREE.BackSide, stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp }),
      front: new THREE.MeshBasicMaterial({ ...common, side: THREE.FrontSide, stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp }),
    };
  }
  return ctx.capMats;
}

/** Las tapas de una pieza siguen su estado (normal → se ven; oculta o transparente → no; mallas fusionadas con estados mezclados → los mismos grupos). */
function setPartCaps(part, ctx, mode) {
  if (!part.capBack) return;
  const mats = capMaterials(ctx);
  const on = !!ctx.capsOn && mode !== "off";
  part.capBack.visible = part.capFront.visible = on;
  part.capBack.material = mode === "groups" ? [mats.back, ctx.hiddenMaterial, ctx.hiddenMaterial] : mats.back;
  part.capFront.material = mode === "groups" ? [mats.front, ctx.hiddenMaterial, ctx.hiddenMaterial] : mats.front;
}

/**
 * Activa o quita las tapas de la sección: por cada pieza dos mallas hijas (mismo buffer, solo escriben en el stencil, `renderOrder` 1) que cuentan cuántas veces
 * atraviesa un rayo el material tras el corte. El cuadro del plano (cad-viewer-modal.js, `renderOrder` 2) se pinta SOLO donde la cuenta no es 0 = dentro del sólido,
 * y limpia el stencil al terminar. Necesita un renderer con `stencil: true`. No cambia triángulos ni índices.
 */
export function setCadSectionCaps(model, enabled) {
  const ctx = model._ctx;
  const { THREE } = ctx;
  ctx.capsOn = !!enabled;
  const mats = capMaterials(ctx);
  model.parts.forEach((part) => {
    if (enabled && !part.capBack) {
      part.capBack = new THREE.Mesh(part.geometry, mats.back);
      part.capFront = new THREE.Mesh(part.geometry, mats.front);
      [part.capBack, part.capFront].forEach((m) => { m.renderOrder = 1; m.frustumCulled = false; m.userData.isCap = true; part.mesh.add(m); });
    }
  });
  model.capsOn = ctx.capsOn;
  setCadMeshStates(model);
}

/** El centro (caja envolvente) de cada malla de origen, en su sitio (antes de explosionar). `Map(malla → [x, y, z])`. */
export function cadSourceCenters(model) {
  const out = new Map();
  model.parts.forEach((part) => {
    const base = part.basePos || part.geometry.getAttribute("position").array;
    part.sources.forEach((src) => {
      if (!src.center) {
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let v = src.v0; v < src.v0 + src.vN; v++) {
          const x = base[3 * v], y = base[3 * v + 1], z = base[3 * v + 2];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
        src.center = src.vN ? [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] : null;
      }
      if (src.center) out.set(src.mesh, src.center);
    });
  });
  return out;
}

/**
 * v101 · Explosiona el modelo: desplaza los vértices (y las aristas) de cada malla de origen por `offsets` (`Map(malla → [dx, dy, dz])`, ver cad-explode.js);
 * `null` o vacío lo deja todo en su sitio. Se parte siempre de las posiciones originales (`part.basePos`, copia hecha la primera vez), así que ir y volver no acumula
 * error. Los triángulos y los índices no cambian; las cajas envolventes de Three.js se recalculan al usarse y las piezas desplazadas no se descartan por visibilidad.
 */
export function setCadExplode(model, offsets) {
  let any = false;
  model.parts.forEach((part) => {
    const pos = part.geometry.getAttribute("position");
    const epos = part.edges.geometry.getAttribute("position");
    const moves = part.sources.some((src) => offsets && offsets.get(src.mesh));
    if (!moves && !part.explodedNow) return;
    if (!part.basePos) { part.basePos = Float32Array.from(pos.array); part.baseEdge = Float32Array.from(epos.array); }
    part.sources.forEach((src) => {
      const o = (offsets && offsets.get(src.mesh)) || [0, 0, 0];
      for (let v = src.v0; v < src.v0 + src.vN; v++) for (let k = 0; k < 3; k++) pos.array[3 * v + k] = part.basePos[3 * v + k] + o[k];
      for (let v = src.edge0; v < src.edge0 + src.edgeN; v++) for (let k = 0; k < 3; k++) epos.array[3 * v + k] = part.baseEdge[3 * v + k] + o[k];
    });
    pos.needsUpdate = true; epos.needsUpdate = true;
    part.geometry.boundingSphere = null; part.geometry.boundingBox = null;
    part.edges.geometry.boundingSphere = null; part.edges.geometry.boundingBox = null;
    part.explodedNow = moves;
    part.mesh.frustumCulled = !moves;
    part.edges.frustumCulled = !moves;
    if (moves) any = true;
  });
  model.exploded = any || model.parts.some((p) => p.explodedNow);
}

/**
 * v102 · Volumen, superficie y centro de gravedad de un conjunto de mallas de origen, calculados sobre las posiciones EN SU SITIO (si el modelo está explosionado se
 * usan las originales) y guardados en la fuente. Devuelve `{ volume, area, center, used, unreliable: [mallas], perMesh: Map(malla → { volume, area, center, size, reliable }) }`.
 */
export function cadMassOf(model, meshSet) {
  const perMesh = new Map();
  const list = [];
  const unreliable = [];
  model.parts.forEach((part) => {
    const pos = part.basePos || part.geometry.getAttribute("position").array;
    const idx = part.geometry.index.array;
    part.sources.forEach((src) => {
      if (!meshSet.has(src.mesh)) return;
      if (!src.mass) {
        const props = meshProperties(pos, idx, src.tri0, src.triN);
        let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
        for (let v = src.v0; v < src.v0 + src.vN; v++) {
          const x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
        const size = src.vN ? [x1 - x0, y1 - y0, z1 - z0] : [0, 0, 0];
        const flipped = props.volume < 0; // malla orientada hacia dentro: el volumen sale negativo; se toma el valor absoluto
        const volume = Math.abs(props.volume);
        src.mass = { volume, area: props.area, center: props.center, size, reliable: isReliable({ volume }, size), flipped };
      }
      perMesh.set(src.mesh, src.mass);
      if (src.mass.reliable) list.push(src.mass); else unreliable.push(src.mesh);
    });
  });
  const total = combineProperties(list);
  return { volume: total.volume, area: total.area, center: total.center, used: total.used, unreliable, perMesh };
}

/** La caja envolvente (mundo, con las posiciones de ahora) de un conjunto de mallas de origen: `{ min, max, size }` o `null`. */
export function cadMeshesBounds(model, meshSet) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  model.parts.forEach((part) => {
    const pos = part.geometry.getAttribute("position").array;
    part.sources.forEach((src) => {
      if (!meshSet.has(src.mesh)) return;
      for (let v = src.v0; v < src.v0 + src.vN; v++) {
        const x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    });
  });
  if (!Number.isFinite(x0)) return null;
  return { min: [x0, y0, z0], max: [x1, y1, z1], size: [x1 - x0, y1 - y0, z1 - z0] };
}

/** Una malla translúcida con los triángulos de unas mallas de origen (una pieza o un conjunto), para resaltarla encima. `null` si no hay nada. */
export function createCadPartHighlight(THREE, model, meshSet, color) {
  const pos = [], idx = [];
  model.parts.forEach((part) => {
    const p = part.geometry.getAttribute("position").array;
    const ix = part.geometry.index.array;
    part.sources.forEach((src) => {
      if (!meshSet.has(src.mesh) || !src.vN) return;
      const base = pos.length / 3 - src.v0;
      for (let v = src.v0; v < src.v0 + src.vN; v++) pos.push(p[3 * v], p[3 * v + 1], p[3 * v + 2]);
      for (let t = src.tri0 * 3; t < (src.tri0 + src.triN) * 3; t++) idx.push(ix[t] + base);
    });
  });
  if (!idx.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(idx);
  const material = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 3;
  mesh.userData.isHighlight = true;
  return mesh;
}

/**
 * v100 · Colorea el modelo: `"gray"` (el gris de siempre), `"real"` (los colores del STEP: el de cada cara si la tiene, si no el de su pieza, si no el gris) o
 * `"parts"` (cada pieza —malla de origen— de un color distinto, ver partColorLinear). Se hace con colores por vértice (`color` en cada geometría; el material
 * es uno solo, compartido, con `vertexColors` según el modo), así que no cambia ni un triángulo ni los índices: las caras, las medidas, la sección y lo oculto
 * siguen igual. Cambiar de modo repinta los buffers (una pasada por los triángulos). Los colores de occt-import-js ya vienen en lineal, que es lo que espera Three.js.
 */
export function applyCadColorMode(model, mode) {
  const ctx = model._ctx;
  const m = mode === "real" || mode === "parts" ? mode : "gray";
  model.colorMode = m;
  if (m === "gray") {
    ctx.material.vertexColors = false;
    ctx.material.color.set(ctx.baseColor);
    ctx.material.needsUpdate = true;
    syncCadGhost(model);
    return;
  }
  model.parts.forEach((part) => {
    const geometry = part.geometry;
    const index = geometry.index.array;
    const vCount = geometry.getAttribute("position").count;
    let attr = geometry.getAttribute("color");
    if (!attr || attr.count !== vCount) { attr = new ctx.THREE.BufferAttribute(new Float32Array(vCount * 3), 3); geometry.setAttribute("color", attr); }
    const out = attr.array;
    part.sources.forEach((src) => {
      const own = m === "parts" ? partColorLinear(src.mesh) : src.color || ctx.defaultRGB;
      for (let t = src.tri0; t < src.tri0 + src.triN; t++) {
        let c = own;
        if (m === "real") { const fid = part.triToFace[t]; const face = fid !== NO_FACE ? ctx.faces[fid] : null; if (face && face.color) c = face.color; }
        for (let k = 0; k < 3; k++) { const v = index[3 * t + k] * 3; out[v] = c[0]; out[v + 1] = c[1]; out[v + 2] = c[2]; }
      }
    });
    attr.needsUpdate = true;
  });
  ctx.material.vertexColors = true;
  ctx.material.color.set(0xffffff); // el color de cada vértice manda (se multiplica por el del material)
  ctx.material.needsUpdate = true;
  syncCadGhost(model);
}


/**
 * Añade una malla de occt-import-js (o una fusión de varias) como una pieza del modelo. Devuelve cuántos triángulos tiene (0 si no se añadió).
 * v98: `srcs` = `[{ mesh: índice de la malla en el resultado de occt-import-js, tris }]` de las mallas que forman esta (en orden): sirve para
 * ocultar piezas sueltas aunque estén fusionadas (ver setCadMeshesHidden). Sin `srcs` es una sola malla con el siguiente índice.
 */
function addPart(ctx, m, srcs = null) {
  const { THREE } = ctx;
  const pos = m && m.attributes && m.attributes.position && m.attributes.position.array;
  const idx = m && m.index && m.index.array;
  if (!pos || !pos.length || !idx || idx.length < 3) return 0;
  const partIndex = ctx.parts.length;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const nrm = m.attributes.normal && m.attributes.normal.array;
  const hasNormals = !!nrm && nrm.length === pos.length;
  if (hasNormals) geometry.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  const index = idx instanceof Uint32Array ? idx : Uint32Array.from(idx);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  if (!hasNormals) geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const triCount = Math.floor(index.length / 3);
  const sources = [];
  let tri0 = 0;
  const vCount0 = Math.floor(pos.length / 3);
  let v0 = 0;
  (srcs && srcs.length ? srcs : [{ mesh: ctx.nextSource++, tris: triCount }]).forEach((s, i, all) => {
    const vN = Number.isFinite(s.verts) ? s.verts : all.length === 1 ? vCount0 : 0; // los vértices de cada malla fusionada van seguidos (v101: para explosionar y resaltar)
    sources.push({ mesh: s.mesh, tri0, triN: s.tris, edge0: 0, edgeN: 0, v0, vN, color: colorOrNull(s.color) });
    tri0 += s.tris; v0 += vN;
  });
  if (sources.some((src) => src.color)) ctx.hasColors = true;
  const triToFace = new Uint32Array(triCount).fill(NO_FACE);
  const partFaces = [];
  splitIntoFaces(m, geometry.getAttribute("position").array, index, triCount).forEach((f) => {
    const id = ctx.faces.length;
    f.triangles.forEach((t) => { triToFace[t] = id; });
    const face = { id, partIndex, triangles: Uint32Array.from(f.triangles), source: f.source, meshIndex: sourceOfTriangle(sources, f.triangles[0]), color: f.color || null };
    if (face.color) ctx.hasColors = true;
    ctx.faces.push(face);
    partFaces.push(face);
  });
  const mesh = new THREE.Mesh(geometry, ctx.material);
  mesh.userData.partIndex = partIndex;
  const allBrep = partFaces.length > 0 && partFaces.every((f) => f.source === "brep");
  let edgeGeometry;
  const posArray = geometry.getAttribute("position").array;
  if (sources.length === 1) {
    if (ctx.edgeMode === "boundary" && allBrep) {
      edgeGeometry = new THREE.BufferGeometry();
      edgeGeometry.setAttribute("position", new THREE.BufferAttribute(boundaryEdgePositions(posArray, index, partFaces), 3));
    } else {
      edgeGeometry = new THREE.EdgesGeometry(geometry, ctx.edgeAngle);
    }
    sources[0].edgeN = edgeGeometry.getAttribute("position").count;
  } else {
    // Varias mallas fusionadas: las aristas se calculan malla a malla y se guarda qué trozo es de cuál (para poder ocultarlas).
    const byMesh = sources.map(() => []);
    if (allBrep) partFaces.forEach((f) => byMesh[sourceSlot(sources, f.triangles[0])].push(f));
    const chunks = sources.map((src, k) => {
      if (allBrep && ctx.edgeMode === "boundary") return boundaryEdgePositions(posArray, index, byMesh[k]);
      const sub = new THREE.BufferGeometry();
      sub.setAttribute("position", geometry.getAttribute("position"));
      sub.setIndex(new THREE.BufferAttribute(index.subarray(src.tri0 * 3, (src.tri0 + src.triN) * 3), 1));
      const eg = new THREE.EdgesGeometry(sub, ctx.edgeAngle);
      const out = Float32Array.from(eg.getAttribute("position").array);
      eg.dispose(); sub.dispose();
      return out;
    });
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let off = 0;
    chunks.forEach((c, k) => { all.set(c, off); sources[k].edge0 = off / 3; sources[k].edgeN = c.length / 3; off += c.length; });
    edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", new THREE.BufferAttribute(all, 3));
  }
  const edges = new THREE.LineSegments(edgeGeometry, ctx.edgeMaterial);
  edges.userData.isCadEdges = true;
  mesh.add(edges);
  ctx.group.add(mesh);
  ctx.parts.push({ mesh, edges, geometry, triToFace, sources });
  return triCount;
}

function finishModel(ctx) {
  const { THREE, group, parts, faces } = ctx;
  if (!parts.length) throw new Error("El archivo STEP no contiene geometría 3D que se pueda dibujar.");
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const min = [box.min.x, box.min.y, box.min.z];
  const max = [box.max.x, box.max.y, box.max.z];
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const radius = Math.sqrt(size[0] ** 2 + size[1] ** 2 + size[2] ** 2) / 2 || 1;
  return { group, parts, faces, bounds: { min, max, size, center, radius }, material: ctx.material, hidden: new Set(), ghost: new Set(), exploded: false, colorMode: "gray", hasColors: ctx.hasColors, _ctx: ctx };
}

/**
 * Las mallas de un plan convertidas en lo que se construye: cada grupo es una malla (o la fusión de varias).
 * Rinde `{ mesh, srcs }`; `srcs` dice de qué mallas del STEP viene (v98), con el mismo filtro que mergeOcctMeshes.
 */
function* plannedParts(occtResult, groups) {
  const meshes = (occtResult && occtResult.meshes) || [];
  const trisOf = (m) => (m && m.index && m.index.array ? Math.floor(m.index.array.length / 3) : 0);
  const vertsOf = (m) => (m && m.attributes && m.attributes.position && m.attributes.position.array ? Math.floor(m.attributes.position.array.length / 3) : 0);
  for (const g of groups) {
    if (g.length === 1) { yield { mesh: meshes[g[0]], srcs: [{ mesh: g[0], tris: trisOf(meshes[g[0]]), verts: vertsOf(meshes[g[0]]), color: meshes[g[0]] && meshes[g[0]].color }] }; continue; }
    const usable = g.filter((i) => { const m = meshes[i]; return m && m.attributes && m.attributes.position && m.attributes.position.array && m.index && m.index.array; });
    yield { mesh: mergeOcctMeshes(g.map((i) => meshes[i])), srcs: usable.map((i) => ({ mesh: i, tris: trisOf(meshes[i]), verts: vertsOf(meshes[i]), color: meshes[i].color })) };
  }
}

/** Sin plan: una pieza por cada malla del STEP, con su índice como malla de origen. */
function* plainParts(occtResult) {
  const meshes = (occtResult && occtResult.meshes) || [];
  for (let i = 0; i < meshes.length; i++) yield { mesh: meshes[i], srcs: [{ mesh: i, tris: meshes[i] && meshes[i].index && meshes[i].index.array ? Math.floor(meshes[i].index.array.length / 3) : 0, verts: meshes[i] && meshes[i].attributes && meshes[i].attributes.position && meshes[i].attributes.position.array ? Math.floor(meshes[i].attributes.position.array.length / 3) : 0, color: meshes[i] && meshes[i].color }] };
}

/**
 * Construye el modelo. Devuelve `{ group, parts, faces, bounds }`:
 *   group   THREE.Group con una malla (y sus aristas) por cada pieza;
 *   parts   `[{ mesh, edges, geometry, triToFace }]` — `triToFace[t]` es el faceId del triángulo t;
 *   faces   `[{ id, partIndex, triangles: Uint32Array, source }]`;
 *   bounds  `{ min, max, size, center, radius }` en mm (arrays `[x, y, z]`).
 * Sin `plan` es una pieza por cada malla del STEP (lo de siempre). Con `plan` (planCadBuild) se construyen sus grupos.
 */
export function buildCadModel(THREE, occtResult, { edgeAngle = 25, color = 0xb7c1cc, edgeColor = 0x1e2a36, plan = null } = {}) {
  const ctx = createBuildContext(THREE, { edgeAngle, color, edgeColor, edgeMode: plan ? plan.edgeMode : "angle" });
  for (const part of plan ? plannedParts(occtResult, plan.groups) : plainParts(occtResult)) addPart(ctx, part.mesh, part.srcs);
  return finishModel(ctx);
}

/**
 * Igual que buildCadModel pero por tandas, cediendo el hilo al navegador entre piezas para poder enseñar el avance y cancelar.
 *   progress(hecho, total)   se llama tras cada pieza;   isCancelled()   si devuelve true se corta (se lanza un AbortError).
 */
export async function buildCadModelAsync(THREE, occtResult, { edgeAngle = 25, color = 0xb7c1cc, edgeColor = 0x1e2a36, plan = null } = {}, { onProgress, isCancelled, sliceMs = 40 } = {}) {
  const ctx = createBuildContext(THREE, { edgeAngle, color, edgeColor, edgeMode: plan ? plan.edgeMode : "angle" });
  const meshes = (occtResult && occtResult.meshes) || [];
  const total = plan ? plan.groups.length : meshes.length;
  const source = plan ? plannedParts(occtResult, plan.groups) : plainParts(occtResult);
  let done = 0;
  let sliceStart = Date.now();
  for (const part of source) {
    if (isCancelled && isCancelled()) { const e = new Error("Cancelado"); e.name = "AbortError"; throw e; }
    addPart(ctx, part.mesh, part.srcs);
    done++;
    if (Date.now() - sliceStart >= sliceMs) {
      if (onProgress) onProgress(done, total);
      await nextTick();
      sliceStart = Date.now();
    }
  }
  if (onProgress) onProgress(total, total);
  return finishModel(ctx);
}

/**
 * Añade al modelo ya construido las mallas `groups` (p. ej. las que la vista simplificada dejó fuera) y recalcula los límites.
 * Los `faceId` de lo ya construido no cambian. Devuelve cuántas piezas se añadieron.
 */
export async function extendCadModel(THREE, model, occtResult, groups, { onProgress, isCancelled, sliceMs = 40 } = {}) {
  const ctx = model._ctx;
  if (!ctx) throw new Error("El modelo no se puede ampliar.");
  const before = ctx.parts.length;
  let done = 0;
  let sliceStart = Date.now();
  for (const part of plannedParts(occtResult, groups)) {
    if (isCancelled && isCancelled()) { const e = new Error("Cancelado"); e.name = "AbortError"; throw e; }
    addPart(ctx, part.mesh, part.srcs);
    done++;
    if (Date.now() - sliceStart >= sliceMs) {
      if (onProgress) onProgress(done, groups.length);
      await nextTick();
      sliceStart = Date.now();
    }
  }
  if (onProgress) onProgress(groups.length, groups.length);
  if (ctx.capsOn) setCadSectionCaps(model, true); // las piezas nuevas también llevan tapa
  setCadMeshStates(model); // las piezas nuevas respetan lo que ya estaba oculto o transparente
  model.hasColors = ctx.hasColors;
  if (model.colorMode !== "gray") applyCadColorMode(model, model.colorMode); // …y el modo de color elegido
  ctx.group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(ctx.group);
  model.bounds = {
    min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z],
    size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z],
    center: [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2],
    radius: Math.sqrt((box.max.x - box.min.x) ** 2 + (box.max.y - box.min.y) ** 2 + (box.max.z - box.min.z) ** 2) / 2 || 1,
  };
  return ctx.parts.length - before;
}

const worldPoint = (e, x, y, z) => [
  e[0] * x + e[4] * y + e[8] * z + e[12],
  e[1] * x + e[5] * y + e[9] * z + e[13],
  e[2] * x + e[6] * y + e[10] * z + e[14],
];

function triangleVertexIndices(part, t) {
  const index = part.geometry.getIndex().array;
  return [index[3 * t], index[3 * t + 1], index[3 * t + 2]];
}

/** Los tres vértices de un triángulo de una pieza en coordenadas de mundo. */
function worldTriangle(part, t) {
  const pos = part.geometry.getAttribute("position").array;
  part.mesh.updateWorldMatrix(true, false);
  const e = part.mesh.matrixWorld.elements;
  return triangleVertexIndices(part, t).map((i) => worldPoint(e, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]));
}

/** Las coordenadas de mundo (9 números por triángulo) de una cara. */
export function faceWorldPositions(model, faceId) {
  const face = model.faces[faceId];
  if (!face) throw new RangeError(`Cara ${faceId} inexistente.`);
  const part = model.parts[face.partIndex];
  const out = new Float64Array(face.triangles.length * 9);
  face.triangles.forEach((t, i) => {
    worldTriangle(part, t).forEach((v, k) => { out[i * 9 + k * 3] = v[0]; out[i * 9 + k * 3 + 1] = v[1]; out[i * 9 + k * 3 + 2] = v[2]; });
  });
  return out;
}

/** La cara descrita para medirla (vértices únicos, normal media, centroide…), ver buildFaceDescriptor. */
export function describeModelFace(model, faceId) {
  return buildFaceDescriptor(faceWorldPositions(model, faceId), { faceId });
}

/** El faceId de lo que ha tocado un rayo (`intersection` de THREE.Raycaster sobre una de las mallas del modelo), o -1. */
export function faceIdFromIntersection(model, intersection) {
  const part = intersection && intersection.object && model.parts[intersection.object.userData.partIndex];
  if (!part || !Number.isInteger(intersection.faceIndex)) return -1;
  const id = part.triToFace[intersection.faceIndex];
  return id === NO_FACE || id === undefined ? -1 : id;
}

/**
 * El punto de medida de un impacto con «snap»: el vértice o el punto de arista más cercano del triángulo impactado si
 * está a `radius` mm o menos (ver snapPointToTriangle); si no, el punto exacto del impacto. `{ point: [x, y, z], kind }`.
 */
export function snapIntersection(model, intersection, radius) {
  const part = model.parts[intersection.object.userData.partIndex];
  const hit = [intersection.point.x, intersection.point.y, intersection.point.z];
  if (!part || !Number.isInteger(intersection.faceIndex)) return { point: hit, kind: "surface" };
  return snapPointToTriangle(hit, worldTriangle(part, intersection.faceIndex), radius);
}

/** Una malla translúcida con los triángulos de una cara, para resaltarla encima de la pieza. */
export function createFaceHighlight(THREE, model, faceId, color) {
  const positions = faceWorldPositions(model, faceId);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(Float32Array.from(positions), 3));
  const material = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.6, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 5;
  mesh.userData.faceId = faceId;
  return mesh;
}

/** Libera la geometría y los materiales de todo lo que cuelga de `root` (WebGL no los suelta solo). Tolera repeticiones. */
export function disposeObject3D(root) {
  if (!root) return;
  const seen = new Set();
  const free = (res) => {
    if (res && typeof res.dispose === "function" && !seen.has(res)) { seen.add(res); res.dispose(); }
  };
  const visit = (obj) => {
    free(obj.geometry);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach(free);
    (obj.children || []).slice().forEach(visit);
  };
  visit(root);
  if (root.parent && typeof root.parent.remove === "function") root.parent.remove(root);
}

/** Cuántos mm representa un píxel de pantalla a esa distancia de la cámara (para que el snap tenga un radio «de ratón»). */
export function worldUnitsPerPixel(fovDeg, distance, viewportHeightPx) {
  const h = Math.max(1, viewportHeightPx || 1);
  return (2 * Math.tan((fovDeg * Math.PI) / 360) * Math.max(distance, 1e-6)) / h;
}
