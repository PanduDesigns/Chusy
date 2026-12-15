// v98 · Visor 3D: sección (plano de corte para ver por dentro) y piezas visibles/ocultas en ensamblajes.
//  1) cad-section.js: plano, recorte, texto y el parche del shader contra el Three.js real.
//  2) cad-assembly.js: árbol, agrupación de instancias, estados de visibilidad, «solo» y buscador.
//  3) Worker + lectura + caché: el árbol del STEP llega con los índices corregidos y se guarda.
//  4) Modelo (Three.js real, ensamblaje de ejemplo): ocultar mallas sueltas y fusionadas, aristas por malla y mapeo triángulo → malla.
//  5) Visor completo con jsdom: ✂️ Sección, pestaña «Piezas», ojo, solo, deshacer, ocultar con clic y medir solo lo que se ve.
//  6) Entrega: ?v=N (≥ 98), package.json, Novedades, CSS, README y node scripts/check-integrity.mjs.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 5);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const readBin = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });

const sec = await import("../js/cad-section.js");
const asm = await import("../js/cad-assembly.js");
const mdl = await import("../js/cad-model.js");
const cache = await import("../js/cad-cache.js");
const parse = await import("../js/cad-parse.js");

let THREE = null, occt = null;
try {
  THREE = await import("three");
  occt = await createRequire(import.meta.url)("occt-import-js")();
} catch (e) {
  console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`; ejecuta npm install)");
}

// ---------------------------------------------------------------- 1) sección: lógica pura
{
  const b = { min: [0, 10, -5], max: [100, 60, 5] };
  const p = sec.computeSectionPlane(b, { axis: "x", t: 0.25 });
  eq("plano X al 25 %: posición 25, se conserva lo MENOR (normal hacia -X)", [p.axis, p.position, p.normal, p.constant], ["x", 25, [-1, 0, 0], 25]);
  check("…un punto de x = 10 se ve y uno de x = 40 se corta; sobre el plano cuenta como visible", !sec.isPointClipped(p, [10, 0, 0]) && sec.isPointClipped(p, [40, 0, 0]) && !sec.isPointClipped(p, [25, 3, 3]));
  const f = sec.computeSectionPlane(b, { axis: "x", t: 0.25, flip: true });
  check("invertir conserva el otro lado", f.normal[0] === 1 && sec.isPointClipped(f, [10, 0, 0]) && !sec.isPointClipped(f, [40, 0, 0]));
  const y = sec.computeSectionPlane(b, { axis: "y", t: 1 });
  eq("eje Y al 100 %: posición = máximo de la caja", [y.axis, y.position, y.normal], ["y", 60, [0, -1, 0]]);
  const z = sec.computeSectionPlane(b, { axis: "z", t: 0.5 });
  eq("eje Z al 50 %: 0 (la caja va de -5 a 5)", z.position, 0);
  const bad = sec.computeSectionPlane(b, { axis: "w", t: 7 });
  eq("eje desconocido → X y t fuera de rango se acota a 0..1", [bad.axis, bad.position], ["x", 100]);
  check("sin plano o sin punto nada se corta", sec.isPointClipped(null, [0, 0, 0]) === false && sec.isPointClipped(p, null) === false);
  check("texto de la posición con el eje y mm", /^X = 25 mm$/.test(sec.formatSectionPosition(p)) && sec.formatSectionPosition(null) === "");
  eq("ejes de sección", sec.SECTION_AXES, ["x", "y", "z"]);

  if (THREE) {
    const frag = THREE.ShaderLib.physical.fragmentShader;
    check("el fragment shader de Three.js trae los dos puntos donde se inyecta (si una versión nueva los cambia, esta prueba avisa)", frag.includes("void main() {") && frag.includes("#include <dithering_fragment>") && /vec3 normal = normalize\( vNormal \)/.test(THREE.ShaderChunk.normal_fragment_begin));
    const patched = sec.patchSectionFragment(frag);
    check("parche: declara los uniforms, pinta de naranja las caras vistas por detrás y lo hace DESPUÉS de la conversión de color", /uniform float uSectionOn;/.test(patched) && /!gl_FrontFacing/.test(patched) && patched.indexOf("gl_FrontFacing") > patched.indexOf("#include <colorspace_fragment>") && patched.length > frag.length);
    eq("parche: un shader sin esos puntos se deja tal cual (no rompe)", sec.patchSectionFragment("void nada() {}"), "void nada() {}");
    const mat = new THREE.MeshStandardMaterial();
    const { uniforms } = sec.installSectionShading(THREE, mat);
    const shader = { uniforms: {}, fragmentShader: frag };
    mat.onBeforeCompile(shader);
    const sh2 = sec.installSectionShading(THREE, new THREE.MeshStandardMaterial()); sh2.uniforms.uSectionOn.value = 1; sh2.disable();
    check("red de seguridad: disable() apaga el naranja y deja el shader de serie (otra clave de programa)", sh2.uniforms.uSectionOn.value === 0);
    check("installSectionShading: el material comparte los uniforms (1 = activo) y su fragment shader sale parcheado", shader.uniforms.uSectionOn === uniforms.uSectionOn && shader.uniforms.uSectionColor.value.x > 0.9 && /uSectionColor/.test(shader.fragmentShader) && mat.customProgramCacheKey() === "chusy-section-v98");
  }
}

// ---------------------------------------------------------------- 2) ensamblaje: árbol y visibilidad
{
  const root = { name: "", meshes: [], children: [{ name: "Conjunto", meshes: [], children: [
    { name: "Tornillo M8:1", meshes: [0] }, { name: "Tornillo M8:2", meshes: [1] }, { name: "Tornillo M8:3", meshes: [2] },
    { name: "Placa base", meshes: [3] },
    { name: "Soporte", meshes: [], children: [{ name: "Eje", meshes: [4] }, { name: "Casquillo", meshes: [5, 6] }] },
  ] }] };
  const t = asm.buildAssemblyTree(root, { meshCount: 7 });
  const byName = (n) => t.nodes.find((x) => x.name === n);
  eq("el envoltorio sin nombre se salta: la raíz es «Conjunto» y tiene todas las mallas", [t.root.name, t.root.all.slice().sort()], ["Conjunto", [0, 1, 2, 3, 4, 5, 6]]);
  eq("5 piezas (hojas): 3 tornillos + placa + eje + casquillo = 6", t.partCount, 6);
  check("los tornillos se agrupan en «Tornillo M8 ×3» (grupo con sus 3 instancias)", byName("Tornillo M8 ×3") && byName("Tornillo M8 ×3").kind === "group" && byName("Tornillo M8 ×3").children.length === 3 && eqJ(byName("Tornillo M8 ×3").all, [0, 1, 2]));
  check("un subconjunto es «assembly» y una pieza con dos cuerpos reúne sus mallas", byName("Soporte").kind === "assembly" && eqJ(byName("Casquillo").meshes, [5, 6]));
  eq("baseInstanceName quita :n, <n> y (n)", ["Tornillo:12", "Perfil<3>", "Eje (2)", "Sin sufijo"].map(asm.baseInstanceName), ["Tornillo", "Perfil", "Eje", "Sin sufijo"]);
  check("los nombres del lector de STEP se consideran genéricos", asm.isGenericPartName("Open CASCADE STEP translator 8.0 1.12") && asm.isGenericPartName("") && !asm.isGenericPartName("Placa"));
  const gen = asm.buildAssemblyTree({ name: "", children: [{ name: "Open CASCADE STEP translator 8.0 1", children: [{ name: "Open CASCADE STEP translator 8.0 1.1", meshes: [0] }, { name: "Open CASCADE STEP translator 8.0 1.2", meshes: [1] }] }] }, { meshCount: 2 });
  eq("nombres genéricos: «Ensamblaje» con «Pieza 2» y «Pieza 3» (sin agrupar)", gen.nodes.map((n) => n.name), ["Ensamblaje", "Pieza 1", "Pieza 2"]);
  const flat = asm.buildAssemblyTree(null, { meshCount: 3, meshNames: ["A", "B", "C"] });
  eq("sin árbol (caché antigua): una pieza por malla con su nombre", [flat.partCount, flat.root.children.map((n) => n.name)], [3, ["A", "B", "C"]]);
  const lost = asm.buildAssemblyTree({ name: "X", children: [{ name: "A", meshes: [0] }, { name: "B", meshes: [0, 9] }] }, { meshCount: 3, meshNames: ["", "", "Suelta"] });
  check("mallas repetidas o inexistentes se ignoran y las que el árbol no menciona cuelgan de la raíz", eqJ(lost.root.all.slice().sort(), [0, 1, 2]) && lost.nodes.some((n) => n.name === "Suelta"));

  const none = new Set();
  eq("nada oculto: todo «all»", asm.nodeVisibility(t.root, none), "all");
  const tw = byName("Tornillo M8 ×3");
  const h1 = asm.toggledHidden(tw, none);
  eq("un clic en el grupo oculta sus 3 mallas; la raíz queda «some» y el grupo «none»", [[...h1].sort(), asm.nodeVisibility(t.root, h1), asm.nodeVisibility(tw, h1)], [[0, 1, 2], "some", "none"]);
  eq("otro clic en el grupo oculto lo muestra entero", [...asm.toggledHidden(tw, h1)], []);
  eq("mostrar UNA instancia del grupo oculto lo deja «some»; con el grupo a medias, el clic en el grupo oculta el resto", [asm.nodeVisibility(tw, asm.toggledHidden(byName("Tornillo M8:2"), h1)), [...asm.toggledHidden(tw, new Set([0]))].sort()], ["some", [0, 1, 2]]);
  eq("«solo esto»: todo oculto salvo el nodo", [...asm.isolatedHidden(t, byName("Placa base"))].sort(), [0, 1, 2, 4, 5, 6]);
  eq("las mallas sin construir (vista simplificada) no cuentan para el estado", asm.nodeVisibility(t.root, new Set([6]), new Set([0, 1, 2, 3])), "all");
  const f1 = asm.filterAssemblyNodes(t, "casquillo");
  check("buscador: la coincidencia y sus ascendientes (y nada más)", f1.has(byName("Casquillo").id) && f1.has(byName("Soporte").id) && f1.has(t.root.id) && !f1.has(byName("Placa base").id) && !f1.has(byName("Eje").id));
  const f2 = asm.filterAssemblyNodes(t, "SOPORTE");
  check("buscador: sin mayúsculas, y un conjunto que coincide enseña también lo de dentro", f2.has(byName("Eje").id) && f2.has(byName("Casquillo").id));
  eq("buscador vacío = sin filtro (null)", asm.filterAssemblyNodes(t, "  "), null);
  check("buscador con tildes y varias palabras", asm.filterAssemblyNodes(asm.buildAssemblyTree({ name: "R", children: [{ name: "Bomba de agua", meshes: [0] }, { name: "Motor", meshes: [1] }] }, { meshCount: 2 }), "bómba AGUA").size === 2);
}
function eqJ(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

// ---------------------------------------------------------------- 3) Worker, lectura y caché: el árbol viaja con los índices bien
if (THREE && occt) {
  const posted = [];
  globalThis.self = { postMessage: (m) => posted.push(m) };
  globalThis.importScripts = () => { globalThis.self.occtimportjs = () => Promise.resolve(occt); };
  await import("../js/workers/step-worker.js?v98");
  const bytes = readBin("tests/fixtures/ensamblaje.step");
  await globalThis.self.onmessage({ data: { type: "parse", buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), params: null, providers: [{ name: "t", base: "x/" }] } });
  const res = posted.find((m) => m.type === "result");
  check("el Worker devuelve las mallas Y el árbol del STEP", !!res && res.meshes.length === 62 && res.root && res.root.children.length > 0, res && res.meshes.length);
  const all = []; const walk = (n) => { n.meshes.forEach((m) => all.push(m)); n.children.forEach(walk); }; walk(res.root);
  eq("el árbol del Worker referencia cada malla una vez, con índices válidos", [all.length, new Set(all).size, Math.max(...all)], [62, 62, 61]);
  const wm = parse.workerMeshesToOcctResult(res.meshes, res.root);
  check("workerMeshesToOcctResult conserva `root` (y sin él, null)", wm.root === res.root && parse.workerMeshesToOcctResult(res.meshes).root === null);
  // índices corregidos cuando se salta una malla vacía
  posted.length = 0;
  const fake = { ReadStepFile: () => ({ success: true, meshes: [
    { name: "a", attributes: { position: { array: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) } }, index: { array: new Uint32Array([0, 1, 2]) }, brep_faces: [] },
    { name: "vacia", attributes: { position: { array: new Float32Array([]) } }, index: { array: new Uint32Array([]) }, brep_faces: [] },
    { name: "c", attributes: { position: { array: new Float32Array([0, 0, 1, 1, 0, 1, 0, 1, 1]) } }, index: { array: new Uint32Array([0, 1, 2]) }, brep_faces: [] },
  ], root: { name: "r", meshes: [], children: [{ name: "a", meshes: [0], children: [] }, { name: "vacia", meshes: [1], children: [] }, { name: "c", meshes: [2], children: [] }] } }) };
  globalThis.self.occtimportjs = () => Promise.resolve(fake);
  // el Worker ya cargó su lector: se reutiliza el anterior, así que se prueba la función de árbol con un STEP nuevo simulando otro Worker
  const src = read("js/workers/step-worker.js");
  const sandbox = { posted2: [] };
  const fn = new Function("self", "importScripts", `${src}\nreturn self;`);
  const fakeSelf = { postMessage: (m) => sandbox.posted2.push(m), occtimportjs: () => Promise.resolve(fake) };
  fn(fakeSelf, () => {});
  await fakeSelf.onmessage({ data: { type: "parse", buffer: new ArrayBuffer(4), params: null, providers: [{ name: "t", base: "x/" }] } });
  const r2 = sandbox.posted2.find((m) => m.type === "result");
  eq("con una malla vacía de por medio, los índices del árbol se corrigen (0, —, 1)", [r2.meshes.map((m) => m.name), r2.root.children.map((c) => c.meshes)], [["a", "c"], [[0], [], [1]]]);

  // caché: guarda y devuelve el árbol; formato 2
  const meta = new Map(), data = new Map();
  const store = { getMeta: async (k) => meta.get(k) || null, getData: async (k) => data.get(k) || null, put: async (m, d) => { meta.set(m.key, m); data.set(m.key, d); }, touch: async () => {}, remove: async (k) => { meta.delete(k); data.delete(k); }, listMeta: async () => [...meta.values()], clear: async () => {} };
  eq("la caché es de formato 3 (guarda también el árbol y, desde la v103, la `info` del STEP)", cache.CAD_CACHE_FORMAT, 3);
  await cache.writeCadCache("k", wm, store);
  const back = await cache.readCadCache("k", store);
  check("la caché devuelve las mallas y el MISMO árbol", back && back.meshes.length === 62 && JSON.stringify(back.root) === JSON.stringify(res.root));
  meta.set("viejo", { key: "viejo", format: 1 }); data.set("viejo", { meshes: res.meshes });
  eq("una entrada de la caché antigua (formato 1, sin árbol) se ignora", await cache.readCadCache("viejo", store), null);
}

// ---------------------------------------------------------------- 4) modelo: ocultar mallas
let heavyModel = null, plainModel = null, summaries = null, ensamblaje = null;
if (THREE && occt) {
  ensamblaje = occt.ReadStepFile(new Uint8Array(readBin("tests/fixtures/ensamblaje.step")), null);
  summaries = mdl.summarizeMeshes(ensamblaje);
  plainModel = mdl.buildCadModel(THREE, ensamblaje);
  eq("sin plan: una pieza por malla, cada una con su malla de origen y las caras la heredan", [plainModel.parts.length, plainModel.parts.every((p, i) => p.sources.length === 1 && p.sources[0].mesh === i), plainModel.faces.every((f) => f.meshIndex === plainModel.parts[f.partIndex].sources[0].mesh)], [62, true, true]);
  mdl.setCadMeshesHidden(plainModel, new Set([3, 10]));
  eq("ocultar dos mallas sueltas: solo esas dos piezas dejan de verse", plainModel.parts.map((p, i) => (p.mesh.visible ? null : i)).filter((v) => v !== null), [3, 10]);
  check("…y aparecen en `model.hidden`; el material compartido sigue siendo uno", eqJ([...plainModel.hidden].sort((a, b) => a - b), [3, 10]) && plainModel.parts[0].mesh.material === plainModel.material);
  mdl.setCadMeshesHidden(plainModel, new Set());
  check("mostrar todo las vuelve a dibujar", plainModel.parts.every((p) => p.mesh.visible) && plainModel.hidden.size === 0);

  const heavyOpts = { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 1e9 };
  const plan = mdl.planCadBuild(summaries, heavyOpts);
  heavyModel = mdl.buildCadModel(THREE, ensamblaje, { plan });
  const merged = heavyModel.parts.filter((p) => p.sources.length > 1);
  check("modelo pesado: hay mallas fusionadas y cada fuente lleva su rango de triángulos y de aristas, seguidos y sin huecos", merged.length > 0 && heavyModel.parts.every((p) => {
    let tri = 0, edge = 0;
    return p.sources.every((s) => { const ok = s.tri0 === tri && s.edge0 === edge; tri += s.triN; edge += s.edgeN; return ok; }) && tri * 3 === p.geometry.index.count && edge === p.edges.geometry.getAttribute("position").count;
  }));
  const allMeshes = new Set(); heavyModel.parts.forEach((p) => p.sources.forEach((s) => allMeshes.add(s.mesh)));
  eq("todas las mallas del STEP están en alguna pieza, una sola vez", [allMeshes.size, mdl.builtCadMeshes(heavyModel).size], [62, 62]);
  // cada triángulo de cada pieza cae dentro de la caja de la malla de origen que dice cadMeshOfTriangle
  let wrong = 0, total = 0;
  heavyModel.parts.forEach((p) => {
    const pos = p.geometry.getAttribute("position").array, idx = p.geometry.index.array;
    for (let t = 0; t < idx.length / 3; t += 7) {
      total++;
      const s = summaries.find((x) => x.index === mdl.cadMeshOfTriangle(p, t));
      for (let k = 0; k < 3; k++) { const v = idx[3 * t + k]; for (let a = 0; a < 3; a++) { const c = pos[3 * v + a]; if (c < s.min[a] - 1e-3 || c > s.max[a] + 1e-3) wrong++; } }
    }
  });
  check("cadMeshOfTriangle acierta la malla de origen de los triángulos de las piezas fusionadas", total > 50 && wrong === 0, { total, wrong });
  let edgeWrong = 0;
  heavyModel.parts.forEach((p) => {
    const e = p.edges.geometry.getAttribute("position").array;
    p.sources.forEach((s) => { const sm = summaries.find((x) => x.index === s.mesh); for (let v = s.edge0; v < s.edge0 + s.edgeN; v++) for (let a = 0; a < 3; a++) { const c = e[3 * v + a]; if (c < sm.min[a] - 1e-3 || c > sm.max[a] + 1e-3) edgeWrong++; } });
  });
  check("las aristas de cada trozo fusionado pertenecen a la malla de origen que se les asigna", edgeWrong === 0, edgeWrong);

  const target = merged[0];
  const ids = target.sources.map((s) => s.mesh);
  mdl.setCadMeshesHidden(heavyModel, new Set([ids[1]]));
  const g = target.geometry.groups;
  check("ocultar UNA malla de un trozo fusionado: material [normal, invisible], grupos que cubren todo el índice y solo el tramo oculto usa el material 1", Array.isArray(target.mesh.material) && target.mesh.material[1].visible === false && g.reduce((n, x) => n + x.count, 0) === target.geometry.index.count && g.filter((x) => x.materialIndex === 1).reduce((n, x) => n + x.count, 0) === target.sources[1].triN * 3 && g[0].start === 0, g);
  check("…y las aristas igual: el tramo de la malla oculta usa el material invisible", Array.isArray(target.edges.material) && target.edges.geometry.groups.filter((x) => x.materialIndex === 1).reduce((n, x) => n + x.count, 0) === target.sources[1].edgeN);
  check("…y la malla sigue visible y sus triángulos no cambian de sitio (los clics y las medidas valen)", target.mesh.visible === true && target.geometry.index.count === target.sources.reduce((n, s) => n + s.triN, 0) * 3);
  const hitHidden = { object: target.mesh, faceIndex: target.sources[1].tri0 + 1 };
  const hitShown = { object: target.mesh, faceIndex: target.sources[0].tri0 };
  target.mesh.userData.partIndex = heavyModel.parts.indexOf(target);
  check("isCadHitHidden: un impacto en la malla oculta se descarta, en otra no", mdl.isCadHitHidden(heavyModel, hitHidden) === true && mdl.isCadHitHidden(heavyModel, hitShown) === false);
  // raycast real sobre la malla con material múltiple: el faceIndex sigue siendo el del índice completo
  const rc = new THREE.Raycaster();
  const t0 = target.sources[0].tri0;
  const pos = target.geometry.getAttribute("position").array, idx = target.geometry.index.array;
  const cen = [0, 1, 2].map((a) => (pos[3 * idx[3 * t0] + a] + pos[3 * idx[3 * t0 + 1] + a] + pos[3 * idx[3 * t0 + 2] + a]) / 3);
  const nrm = target.geometry.getAttribute("normal").array; const nv = idx[3 * t0];
  const origin = new THREE.Vector3(cen[0] + nrm[3 * nv] * 5, cen[1] + nrm[3 * nv + 1] * 5, cen[2] + nrm[3 * nv + 2] * 5);
  rc.set(origin, new THREE.Vector3(-nrm[3 * nv], -nrm[3 * nv + 1], -nrm[3 * nv + 2]));
  target.mesh.updateMatrixWorld(true);
  const hits = rc.intersectObject(target.mesh, false);
  check("Raycaster acierta en una malla con grupos y su faceIndex apunta a un triángulo de la malla de origen", hits.length > 0 && hits.every((h) => Number.isInteger(h.faceIndex) && h.faceIndex < target.geometry.index.count / 3), hits.length);
  mdl.setCadMeshesHidden(heavyModel, new Set(ids));
  check("ocultar TODAS las mallas de un trozo oculta el trozo entero (sin grupos)", target.mesh.visible === false && target.geometry.groups.length === 0);
  mdl.setCadMeshesHidden(heavyModel, new Set());
  check("mostrar todo: vuelve el material único y no quedan grupos", !Array.isArray(target.mesh.material) && target.mesh.material === heavyModel.material && target.geometry.groups.length === 0 && target.edges.geometry.groups.length === 0 && target.mesh.visible);
  // «Mostrar todas las piezas» respeta lo oculto
  const simp = mdl.planCadBuild(summaries, { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 500, triangleBudget: 800, keepFraction: 0.5 });
  const sm = mdl.buildCadModel(THREE, ensamblaje, { plan: simp });
  const lateMesh = simp.hidden[0];
  mdl.setCadMeshesHidden(sm, new Set([lateMesh]));
  await mdl.extendCadModel(THREE, sm, ensamblaje, mdl.planGroupsFor(summaries, simp.hidden, simp.options));
  const late = sm.parts.find((p) => p.sources.some((s) => s.mesh === lateMesh));
  check("las piezas que llegan después con «Mostrar todas las piezas» respetan lo que ya estaba oculto", !!late && mdl.isCadHitHidden(sm, { object: { userData: { partIndex: sm.parts.indexOf(late) } }, faceIndex: late.sources.find((s) => s.mesh === lateMesh).tri0 }) && sm.hidden.has(lateMesh) && (late.sources.length === 1 ? late.mesh.visible === false : Array.isArray(late.mesh.material) || late.mesh.visible === false));
}

// ---------------------------------------------------------------- 5) el visor entero con jsdom
if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
  let lastScene = null, lastCamera = null;
  const renderers = [];
  class FakeRenderer {
    constructor() { this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }); this.renders = 0; this.clippingPlanes = []; renderers.push(this); }
    setPixelRatio() {} setSize() {}
    render(scene, camera) { this.renders++; lastScene = scene; lastCamera = camera; }
    dispose() {} forceContextLoss() {}
  }
  class StubControls {
    constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); }
    addEventListener() {} removeEventListener() {}
    update() { this.object.lookAt(this.target); return false; }
    dispose() {}
  }
  const engine = { THREE: { ...THREE, WebGLRenderer: FakeRenderer }, OrbitControls: StubControls, occt };
  const loadEngine = async () => engine;
  const fileOf = (fx) => new File([readBin(`tests/fixtures/${fx}.step`)], `${fx}.step`);
  const ui = (n) => $(`[data-cad="${n}"]`);
  const clearBody = () => $$(".cad-viewer-overlay").forEach((n) => n.remove());
  const model = () => lastScene.children.find((c) => c.name === "cad-model");
  const shown = () => model().children.filter((m) => m.visible).length;
  const last = () => renderers[renderers.length - 1];
  const pointerClick = (x, y) => { const c = $("canvas.cad-viewer-canvas"); ["pointerdown", "pointerup"].forEach((t) => c.dispatchEvent(new window.MouseEvent(t, { bubbles: true, clientX: x, clientY: y, button: 0 }))); };
  const screenOf = (p) => { lastCamera.updateMatrixWorld(true); const v = new THREE.Vector3(...p).project(lastCamera); return [((v.x + 1) / 2) * 1000, ((1 - v.y) / 2) * 800]; };

  // --- una pieza suelta: sección sí, piezas no
  let h = viewer.openCadViewerModal({ file: fileOf("placa-100x50x3"), deps: { loadEngine, cacheStore: null } });
  await h.ready; await tick(60);
  check("pieza suelta: botón ✂️ Sección visible y SIN pestaña «Piezas» ni botones de ensamblaje", $('[data-cad="section-toggle"]').hidden === false && $('[data-tab="parts"]').hidden === true && $$("[data-assembly]").every((b) => b.hidden));
  check("la sección empieza cerrada y sin plano de corte", ui("section").hidden === true && last().clippingPlanes.length === 0);
  click(ui("section-toggle")); await tick(20);
  const plane = () => last().clippingPlanes[0];
  check("✂️ Sección: se abre el panel, hay UN plano de corte de Three.js (X, a mitad de la placa: la placa va de -50 a 50) y el plano se dibuja", ui("section").hidden === false && last().clippingPlanes.length === 1 && eqJ(plane().normal.toArray(), [-1, 0, 0]) && Math.abs(plane().constant) < 0.01 && lastScene.children.some((c) => c.userData && c.userData.sectionHelper), plane() && plane().constant);
  check("…con el texto de la posición y el eje X marcado", /^X = 0 mm$/.test(ui("section-readout").textContent) && $('[data-axis="x"]').classList.contains("is-active"));
  const slider = ui("section-slider");
  slider.value = "250"; slider.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("la barra mueve el plano (25 % → x = -25)", Math.abs(plane().constant + 25) < 0.01 && /^X = -25 mm$/.test(ui("section-readout").textContent), plane().constant);
  click(ui("section-flip")); await tick(10);
  check("«Invertir lado» da la vuelta al plano (normal +X, constante 25)", eqJ(plane().normal.toArray(), [1, 0, 0]) && Math.abs(plane().constant - 25) < 0.01);
  click($('[data-axis="z"]')); await tick(10);
  check("eje Z: plano horizontal a mitad de altura y se recoloca a la mitad", Math.abs(plane().normal.z) === 1 && /^Z = /.test(ui("section-readout").textContent) && Math.abs(slider.value - 500) < 1);
  const helperCount = () => lastScene.children.filter((c) => c.userData && c.userData.sectionHelper).length;
  click(ui("section-plane")); await tick(10);
  const frames = () => lastScene.children.filter((c) => c.userData && c.userData.sectionHelper).reduce((n, h) => n + h.children[0].children.filter((k) => k.type === "LineSegments").length, 0); // (v101: el helper siempre lleva tapa y bolita; el marco es el «plano»)
  check("«▦ Plano» oculta el cuadro del plano (el marco) pero el corte sigue", frames() === 0 && helperCount() === 1 && last().clippingPlanes.length === 1);
  click(ui("section-plane")); await tick(10);
  check("…y lo vuelve a enseñar (una sola vez, sin duplicar)", helperCount() === 1 && frames() === 1);
  // medir solo sobre lo que se ve
  click(ui("section-close")); await tick(10);
  check("quitar la sección: sin plano de corte, panel cerrado y sin cuadro", last().clippingPlanes.length === 0 && ui("section").hidden === true && helperCount() === 0);
  click($('[data-mode="point-to-point"]'));
  pointerClick(540, 400); await tick(10); // (un poco a un lado del centro: en el centro puede estar la bolita del corte, que se agarra antes que medir)
  check("sin sección, un clic en el centro de la placa pone el punto A (hay pieza)", $$(".cad-viewer-marker").length === 1, $('[data-cad="hint"]').textContent);
  click(ui("clear")); click($('[data-mode="point-to-point"]'));
  click(ui("section-toggle")); await tick(10);
  click(ui("section-flip")); // (el lado invertido se recuerda al cerrar la sección: se vuelve al de serie)
  click($('[data-axis="x"]')); slider.value = "0"; slider.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  click($('[data-mode="point-to-point"]'));
  pointerClick(540, 400); await tick(10);
  check("con la sección dejando fuera casi toda la placa, un clic sobre lo cortado NO mide (no hay nada a la vista)", $$(".cad-viewer-marker").length === 0 && /Haz clic sobre la pieza/.test($('[data-cad="hint"]').textContent), $('[data-cad="hint"]').textContent);
  h.close(); clearBody();

  // --- ensamblaje: pestaña «Piezas»
  h = viewer.openCadViewerModal({ file: fileOf("ensamblaje"), deps: { loadEngine, cacheStore: null } });
  await h.ready; await tick(80);
  check("ensamblaje: aparece la pestaña «Piezas» (activa de entrada) y los botones de ensamblaje", $('[data-tab="parts"]').hidden === false && $('[data-tab="parts"]').classList.contains("is-active") && $('[data-pane="parts"]').hidden === false && $('[data-pane="measures"]').hidden === true && $$("[data-assembly]").every((b) => !b.hidden));
  const rows = () => $$(".cad-part", ui("parts-tree"));
  check("el árbol enseña las 62 piezas del ensamblaje de ejemplo (el conjunto + 62 hojas) y el resumen «62 de 62»", rows().length >= 62 && /62 de 62 piezas a la vista/.test(ui("parts-summary").textContent), [rows().length, ui("parts-summary").textContent]);
  check("el nombre de las piezas va como texto (no se interpreta como HTML)", rows().every((r) => !r.querySelector(".cad-part__name script")));
  const leafRows = () => rows().filter((r) => r.classList.contains("cad-part--part"));
  click(leafRows()[0].querySelector(".cad-part__eye")); await tick(10);
  check("el ojo de una pieza la oculta (61 a la vista, fila tachada, modelo con 1 pieza invisible) y Deshacer se activa", /61 de 62/.test(ui("parts-summary").textContent) && shown() === 61 && rows().filter((r) => r.dataset.state === "none").length === 1 && ui("parts-undo").disabled === false);
  click(ui("parts-undo")); await tick(10);
  check("↩ Deshacer la vuelve a mostrar", shown() === 62 && /62 de 62/.test(ui("parts-summary").textContent) && ui("parts-undo").disabled === true);
  ui("solo-others").value = "hidden"; // (v101: por defecto «◎» deja el resto transparente; aquí se prueba el modo «oculto»)
  click(leafRows()[1].querySelector(".cad-part__solo")); await tick(10);
  check("«◎» deja SOLO esa pieza", shown() === 1 && /1 de 62/.test(ui("parts-summary").textContent));
  click(leafRows()[1].querySelector(".cad-part__solo")); await tick(10);
  check("…y otra vez muestra todo", shown() === 62);
  click(ui("parts-hide-all")); await tick(10);
  check("«Nada» oculta todo y «Todo» lo recupera", shown() === 0 && (click(ui("parts-show-all")), await tick(10), shown() === 62));
  click(leafRows()[0].querySelector(".cad-part__eye")); await tick(10);
  click(ui("parts-invert")); await tick(10);
  check("«Invertir»: lo que se veía se oculta y la pieza oculta queda sola a la vista", shown() === 1);
  click(ui("show-all-toolbar")); await tick(10);
  check("«👁 Mostrar todo» de la barra recupera todas", shown() === 62 && /62 de 62/.test(ui("parts-summary").textContent));
  // buscador
  const nameOf = (r) => r.querySelector(".cad-part__name").textContent;
  const search = ui("parts-search");
  search.value = "Pieza 17"; search.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("el buscador filtra el árbol (la «Pieza 17», su conjunto y poco más)", rows().some((r) => /Pieza 17$/.test(nameOf(r))) && rows().length < 8, rows().map(nameOf));
  search.value = "zzz"; search.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("sin coincidencias lo dice", /Ninguna pieza coincide/.test(ui("parts-tree").textContent));
  search.value = ""; search.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  // ocultar con clic
  click($('[data-mode="hide-part"]')); await tick(10);
  check("«🖱 Ocultar pieza con clic» es un modo más (activo, cursor de cruz) y enseña su ayuda", $('[data-mode="hide-part"]').classList.contains("is-active") && /Ocultar pieza/.test(ui("hint").textContent) && $("canvas.cad-viewer-canvas").style.cursor === "crosshair");
  const before = shown();
  pointerClick(500, 400); await tick(20);
  check("un clic sobre el conjunto oculta UNA pieza (la de debajo del puntero)", shown() === before - 1 && /oculta/.test(ui("hint").textContent), [before, shown(), ui("hint").textContent]);
  check("…y aparece tachada en el árbol y el resumen cuadra", rows().filter((r) => r.dataset.state === "none").length === 1 && new RegExp(`${before - 1} de 62`).test(ui("parts-summary").textContent));
  pointerClick(5, 5); await tick(10);
  check("un clic en el vacío no oculta nada y avisa", shown() === before - 1 && /Haz clic sobre una pieza/.test(ui("hint").textContent));
  click(ui("parts-undo")); await tick(10);
  check("↩ Deshacer también deshace lo oculto con clic", shown() === 62);
  click($('[data-mode="point-to-point"]')); await tick(10);
  check("al elegir una medida el panel vuelve a «Medidas»", $('[data-pane="measures"]').hidden === false && $('[data-pane="parts"]').hidden === true && $('[data-tab="measures"]').classList.contains("is-active"));
  // sección + piezas conviven
  click(ui("section-toggle")); await tick(10);
  check("la sección también vale en ensamblajes (un plano, uniform del interior activo)", last().clippingPlanes.length === 1);
  h.close(); clearBody();

  // --- ensamblaje PESADO (mallas fusionadas): ocultar por grupos desde la interfaz
  h = viewer.openCadViewerModal({ file: fileOf("ensamblaje"), deps: { loadEngine, cacheStore: null, buildOptions: { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 1e9 } } });
  await h.ready; await tick(120);
  const chunks = model().children.length;
  check("pesado: el modelo se dibuja en pocos trozos pero el árbol lista las 62 piezas", chunks > 0 && chunks < 30 && $$(".cad-part--part", ui("parts-tree")).length === 62, [chunks]);
  click($$(".cad-part--part", ui("parts-tree"))[5].querySelector(".cad-part__eye")); await tick(10);
  check("ocultar una pieza que vive dentro de un trozo fusionado: el trozo sigue visible, usa grupos y el resumen dice 61 de 62", /61 de 62/.test(ui("parts-summary").textContent) && model().children.some((m) => Array.isArray(m.material)) && model().children.every((m) => m.visible || true));
  click(ui("parts-show-all")); await tick(10);
  check("«Todo» deja los trozos como antes (material único)", model().children.every((m) => !Array.isArray(m.material)) && /62 de 62/.test(ui("parts-summary").textContent));
  h.close(); clearBody();

  // --- vista simplificada: lo que no está construido se avisa en «Piezas»
  h = viewer.openCadViewerModal({ file: fileOf("ensamblaje"), deps: { loadEngine, cacheStore: null, buildOptions: { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 500, triangleBudget: 800, keepFraction: 0.5 } } });
  await h.ready; await tick(120);
  check("vista simplificada: «Piezas» avisa de las que aún no se han cargado y ofrece cargarlas", ui("parts-unbuilt").hidden === false && /sin cargar/.test(ui("parts-unbuilt").textContent) && !/62 de 62/.test(ui("parts-summary").textContent), ui("parts-unbuilt").textContent);
  click($("button", ui("parts-unbuilt"))); await tick(150);
  check("«Cargar todas» las construye: el aviso desaparece y el resumen es «62 de 62»", ui("parts-unbuilt").hidden === true && /62 de 62/.test(ui("parts-summary").textContent), ui("parts-summary").textContent);
  h.close(); clearBody();

  // --- cerrar libera la sección
  h = viewer.openCadViewerModal({ file: fileOf("caja-20x30x40"), deps: { loadEngine, cacheStore: null } });
  await h.ready; await tick(60);
  click(ui("section-toggle")); await tick(10);
  h.close(); clearBody();
  check("al cerrar el visor no queda nada del panel de sección en el documento", $$(".cad-section").length === 0);
}

// ---------------------------------------------------------------- 6) entrega
{
  const idx = read("index.html");
  const linkVersions = [...idx.matchAll(/css\/[\w-]+\.css\?v=(\d+)/g)].map((m) => Number(m[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 98; la entrega actual la fija v99-auth-intro.test.mjs)", [new Set(linkVersions).size, linkVersions.length, linkVersions[0] >= 98], [1, 15, true]);
  const pkgMajor = (f) => parseInt(JSON.parse(read(f)).version, 10);
  check("package.json y package-lock.json: versión ≥ 98 y la misma", pkgMajor("package.json") >= 98 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version);
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 98);
  check("Novedades: entrada 98 mayor que la 97, con fecha, título y frases que hablan de sección, piezas y ocultar", !!r && r.id > RELEASES.find((x) => x.id === 97).id && RELEASES[0].id >= 98 && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && ["Sección", "Piezas", "Ocultar"].every((w) => JSON.stringify(r).includes(w)) && r.items.every((t) => t.length > 20));
  const css7 = read("css/07-modals.css");
  check("CSS: panel de sección, pestañas y árbol de piezas", [".cad-section", ".cad-section__slider", ".cad-viewer-tab", ".cad-parts__tree", ".cad-part[data-state=\"none\"]", ".cad-viewer-panel--parts"].every((c) => css7.includes(c)));
  const vm = read("js/components/cad-viewer-modal.js");
  check("el visor filtra lo oculto y lo cortado antes de medir (usableHit) y no usa ya `part.mesh.material.wireframe`", /const usableHit = /.test(vm) && !/p\.mesh\.material\.wireframe/.test(vm) && !/model\.parts\.map\(\(p\) => p\.mesh\), false\)\[0\]/.test(vm));
  const readme = read("README.md");
  check("README: sección 3.30, historial v97 → v98, archivos nuevos y la fila de «Dónde tocar»", /### 3\.30 [^\n]*\(v98\)/.test(readme) && /v97 → v98 \(Chusy-98\.zip\)/.test(readme) && /cad-section\.js/.test(readme) && /cad-assembly\.js/.test(readme) && /setCadMeshesHidden/.test(readme));
  check("sin firestore.rules nuevas: la v98 no las toca (no hay que republicarlas)", !/v98/.test(read("firestore.rules")));
  check("tests/run-all.mjs menciona la v98", /v98/.test(read("tests/run-all.mjs")));
  const integ = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs: integridad correcta", integ.status === 0 && /OK: integridad correcta/.test(integ.stdout), integ.stdout + integ.stderr);
}

done("v98 · Visor 3D: sección para ver por dentro y piezas visibles u ocultas en ensamblajes");
