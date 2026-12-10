// v100 · Visor 3D: colores del STEP y selector «Gris / Colores del STEP / Cada pieza de un color».
//  1) cad-colors.js (puro): modo que se aplica según el modelo, paleta por pieza.
//  2) cad-model.js con STEP coloreados de verdad (occt-import-js): colores por pieza y por cara, modo gris, piezas fusionadas y piezas que llegan después.
//  3) El Worker y la caché conservan el color; el visor con jsdom: selector, preferencia recordada, opciones apagadas con su motivo.
//  4) Entrega: ?v=100, package.json, Novedades, README y node scripts/check-integrity.mjs.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";
import { colorizeStep, stepIds } from "./support/colorize-step.mjs";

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

const colors = await import("../js/cad-colors.js");
const mdl = await import("../js/cad-model.js");
const near = (a, b, e = 1e-3) => Math.abs(a - b) < e;
const sameRgb = (a, b) => a.length === 3 && b.length === 3 && a.every((v, i) => near(v, b[i]));

// ---------------------------------------------------------------- 1) lógica pura
{
  const R = colors.resolveColorMode;
  eq("nunca elegido y el STEP trae colores → «Colores del STEP»", R(null, { hasColors: true, pieces: 5 }).mode, "real");
  eq("nunca elegido y el STEP no trae colores → gris", R(null, { hasColors: false, pieces: 5 }).mode, "gray");
  eq("elegido «cada pieza» con varias piezas → cada pieza", R("parts", { hasColors: false, pieces: 5 }).mode, "parts");
  eq("elegido «cada pieza» pero solo hay una → gris (opción apagada)", [R("parts", { hasColors: true, pieces: 1 }).mode, R("parts", { hasColors: true, pieces: 1 }).available.parts], ["gray", false]);
  eq("elegido «colores del STEP» pero este STEP no trae → gris (opción apagada)", [R("real", { hasColors: false, pieces: 3 }).mode, R("real", { hasColors: false, pieces: 3 }).available.real], ["gray", false]);
  eq("elegir gris siempre se respeta, y valores raros se ignoran", [R("gray", { hasColors: true, pieces: 9 }).mode, R("rojo", { hasColors: true, pieces: 9 }).mode], ["gray", "real"]);
  eq("las tres opciones y sus textos", [colors.CAD_COLOR_MODES, colors.CAD_COLOR_LABELS.gray, colors.CAD_COLOR_LABELS.real, colors.CAD_COLOR_LABELS.parts], [["gray", "real", "parts"], "Gris", "Colores del STEP", "Cada pieza de un color"]);
  const pal = Array.from({ length: 40 }, (_, i) => colors.partColorLinear(i));
  check("paleta: componentes en 0–1, las 40 primeras piezas son todas distintas y las seguidas se distinguen bien", pal.every((c) => c.length === 3 && c.every((v) => v >= 0 && v <= 1)) && new Set(pal.map((c) => c.map((v) => v.toFixed(3)).join())).size === 40 && pal.slice(1).every((c, i) => Math.hypot(c[0] - pal[i][0], c[1] - pal[i][1], c[2] - pal[i][2]) > 0.08));
  check("paleta estable (la pieza 7 siempre del mismo color) y tolera valores raros", sameRgb(colors.partColorLinear(7), colors.partColorLinear(7)) && colors.partColorLinear(-3).length === 3 && colors.partColorLinear("x").length === 3);
}

let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`; ejecuta npm install)"); }

if (THREE && occt) {
  const text = (f) => fs.readFileSync(new URL(`./fixtures/${f}.step`, import.meta.url), "utf8");
  const parse = (t) => occt.ReadStepFile(new Uint8Array(Buffer.from(t)), null);
  const colorOf = (model, partIdx, vertex) => { const a = model.parts[partIdx].geometry.getAttribute("color").array; return [a[3 * vertex], a[3 * vertex + 1], a[3 * vertex + 2]]; };
  const gray = (() => { const c = new THREE.Color(0xb7c1cc); return [c.r, c.g, c.b]; })();

  // ------------------------------------------------------------ 2) modelo con colores de verdad
  const ens = text("ensamblaje");
  const solids = stepIds(ens, "MANIFOLD_SOLID_BREP");
  const ensColored = parse(colorizeStep(ens, [{ id: solids[0], rgb: [1, 0, 0] }, { id: solids[1], rgb: [0, 0.5, 1] }]));
  check("el STEP coloreado llega de occt-import-js con color en las dos piezas (el resto sin color)", ensColored.meshes[0].color && ensColored.meshes[1].color && !ensColored.meshes[2].color);
  const m = mdl.buildCadModel(THREE, ensColored);
  check("sin tocar nada: gris de siempre (sin colores por vértice), pero el modelo sabe que trae colores", m.colorMode === "gray" && m.material.vertexColors === false && m.hasColors === true && !m.parts[0].geometry.getAttribute("color"));
  const plainModel = mdl.buildCadModel(THREE, parse(ens));
  check("un STEP sin colores: hasColors es false", plainModel.hasColors === false);

  mdl.applyCadColorMode(m, "real");
  const idx0 = m.parts[0].geometry.index.array[0], idx1 = m.parts[1].geometry.index.array[0], idx2 = m.parts[2].geometry.index.array[0];
  check("«Colores del STEP»: la pieza roja sale roja y la azul azul (en lineal: 0,5 sRGB = 0,214), y la que no trae color sale en el gris de siempre", sameRgb(colorOf(m, 0, idx0), [1, 0, 0]) && sameRgb(colorOf(m, 1, idx1), [0, ensColored.meshes[1].color[1], 1]) && near(ensColored.meshes[1].color[1], 0.214, 0.01) && sameRgb(colorOf(m, 2, idx2), gray), [colorOf(m, 0, idx0), colorOf(m, 1, idx1), colorOf(m, 2, idx2)]);
  check("el material pasa a colores por vértice (sin teñir: blanco)", m.material.vertexColors === true && m.material.color.getHex() === 0xffffff && m.colorMode === "real");
  check("los colores no mueven ni un triángulo: los índices son los mismos", m.parts.every((p) => p.geometry.index.count === p.sources.reduce((n, s) => n + s.triN, 0) * 3));
  mdl.applyCadColorMode(m, "parts");
  const pcols = m.parts.map((p, i) => colorOf(m, i, p.geometry.index.array[0]));
  check("«Cada pieza de un color»: las 62 piezas con su color de la paleta, todos distintos, ignorando los del STEP", pcols.every((c, i) => sameRgb(c, colors.partColorLinear(m.parts[i].sources[0].mesh))) && new Set(pcols.map((c) => c.map((v) => v.toFixed(3)).join())).size === 62);
  mdl.applyCadColorMode(m, "gray");
  check("volver a gris: sin colores por vértice y el gris de siempre en el material", m.material.vertexColors === false && m.material.color.getHex() === 0xb7c1cc && m.colorMode === "gray");
  mdl.applyCadColorMode(m, "real");
  check("…y volver a «Colores del STEP» repinta sin problema", sameRgb(colorOf(m, 0, idx0), [1, 0, 0]));
  const same = mdl.buildCadModel(THREE, parse(ens));
  mdl.applyCadColorMode(same, "real");
  check("«Colores del STEP» en un STEP sin color: todo el gris de siempre", same.parts.every((p, i) => sameRgb(colorOf(same, i, p.geometry.index.array[0]), gray)));

  // por cara
  const caja = text("caja-20x30x40");
  const faces = stepIds(caja, "ADVANCED_FACE");
  const cajaR = parse(colorizeStep(caja, [{ id: faces[0], rgb: [0, 1, 0] }, { id: faces[2], rgb: [1, 1, 0] }]));
  const cm = mdl.buildCadModel(THREE, cajaR);
  mdl.applyCadColorMode(cm, "real");
  const part = cm.parts[0];
  const tri = (t) => part.geometry.index.array[3 * t];
  const brep = cajaR.meshes[0].brep_faces;
  check("color POR CARA: la cara verde y la amarilla con su color y las demás en gris; los dos triángulos de una cara con el mismo color", brep.length === 6 && sameRgb(colorOf(cm, 0, tri(brep[0].first)), [0, 1, 0]) && sameRgb(colorOf(cm, 0, tri(brep[0].last)), [0, 1, 0]) && sameRgb(colorOf(cm, 0, tri(brep[2].first)), [1, 1, 0]) && sameRgb(colorOf(cm, 0, tri(brep[1].first)), gray) && cm.hasColors === true);
  check("las caras guardan su color (para quien lo necesite)", cm.faces.filter((f) => f.color).length === 2);

  // modelo pesado: mallas fusionadas
  const heavyOpts = { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 1e9 };
  const summaries = mdl.summarizeMeshes(ensColored);
  const heavy = mdl.buildCadModel(THREE, ensColored, { plan: mdl.planCadBuild(summaries, heavyOpts) });
  mdl.applyCadColorMode(heavy, "real");
  const merged = heavy.parts.filter((p) => p.sources.length > 1);
  const pi = (src) => heavy.parts.findIndex((p) => p.sources.includes(src));
  const sourceColor = (meshIdx) => { const p = heavy.parts.find((x) => x.sources.some((s) => s.mesh === meshIdx)); const s = p.sources.find((x) => x.mesh === meshIdx); return colorOf(heavy, heavy.parts.indexOf(p), p.geometry.index.array[3 * s.tri0]); };
  check("modelo pesado (mallas fusionadas): cada pieza conserva su color dentro del trozo (roja, azul y el resto gris)", merged.length > 0 && sameRgb(sourceColor(0), [1, 0, 0]) && sameRgb(sourceColor(1), [0, ensColored.meshes[1].color[1], 1]) && sameRgb(sourceColor(2), gray) && pi(heavy.parts[0].sources[0]) === 0);
  mdl.applyCadColorMode(heavy, "parts");
  check("…y en «cada pieza», los colores distintos siguen siendo por pieza aunque estén fusionadas", sameRgb(sourceColor(0), colors.partColorLinear(0)) && sameRgb(sourceColor(1), colors.partColorLinear(1)) && !sameRgb(sourceColor(0), sourceColor(1)));
  // ocultar y colorear a la vez
  mdl.setCadMeshesHidden(heavy, new Set([1]));
  check("ocultar piezas y colorear conviven (el color del resto no cambia)", sameRgb(sourceColor(0), colors.partColorLinear(0)) && heavy.hidden.has(1));

  // piezas que llegan después (vista simplificada → «Mostrar todas»)
  const simp = mdl.planCadBuild(summaries, { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 500, triangleBudget: 800, keepFraction: 0.5 });
  const sm = mdl.buildCadModel(THREE, ensColored, { plan: simp });
  mdl.applyCadColorMode(sm, "parts");
  await mdl.extendCadModel(THREE, sm, ensColored, mdl.planGroupsFor(summaries, simp.hidden, simp.options));
  const lateOk = sm.parts.every((p) => p.geometry.getAttribute("color") && p.geometry.getAttribute("color").count === p.geometry.getAttribute("position").count);
  const late = sm.parts.find((p) => p.sources.some((s) => s.mesh === simp.hidden[0]));
  check("las piezas que llegan después con «Mostrar todas las piezas» salen con el modo de color elegido (todas con su buffer de color)", lateOk && !!late && sm.colorMode === "parts" && sm.material.vertexColors === true);

  // ------------------------------------------------------------ 3) Worker y caché conservan el color
  const src = read("js/workers/step-worker.js");
  const posted = [];
  const fakeSelf = { postMessage: (msg) => posted.push(msg), occtimportjs: () => Promise.resolve(occt) };
  new Function("self", "importScripts", `${src}\nreturn self;`)(fakeSelf, () => {});
  const coloredText = colorizeStep(ens, [{ id: solids[0], rgb: [1, 0, 0] }]);
  const bytes = Buffer.from(coloredText);
  await fakeSelf.onmessage({ data: { type: "parse", buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), params: null, providers: [{ name: "t", base: "x/" }] } });
  const res = posted.find((x) => x.type === "result");
  check("el Worker de lectura conserva el color de la pieza", !!res && Array.isArray(res.meshes[0].color) && res.meshes[0].color[0] === 1 && res.meshes[2].color === null);
  const cache = await import("../js/cad-cache.js");
  const parse2 = await import("../js/cad-parse.js");
  const meta = new Map(), data = new Map();
  const store = { getMeta: async (k) => meta.get(k) || null, getData: async (k) => data.get(k) || null, put: async (mm, d) => { meta.set(mm.key, mm); data.set(mm.key, d); }, touch: async () => {}, remove: async (k) => { meta.delete(k); data.delete(k); }, listMeta: async () => [...meta.values()], clear: async () => {} };
  await cache.writeCadCache("k", parse2.workerMeshesToOcctResult(res.meshes, res.root), store);
  const back = await cache.readCadCache("k", store);
  check("…y la caché también (el STEP coloreado se reabre con sus colores)", back && back.meshes[0].color && back.meshes[0].color[0] === 1 && back.meshes[2].color === null);

  // ------------------------------------------------------------ visor completo
  const viewer = await import("../js/components/cad-viewer-modal.js");
  let lastScene = null;
  class FakeRenderer {
    constructor() { this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }); this.clippingPlanes = []; }
    setPixelRatio() {} setSize() {} render(scene) { lastScene = scene; } dispose() {} forceContextLoss() {}
  }
  class StubControls { constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); } addEventListener() {} removeEventListener() {} update() { this.object.lookAt(this.target); return false; } dispose() {} }
  const engine = { THREE: { ...THREE, WebGLRenderer: FakeRenderer }, OrbitControls: StubControls, occt };
  const loadEngine = async () => engine;
  const fileOf = (name, t) => new File([Buffer.from(t)], `${name}.step`);
  const ui = (n) => $(`[data-cad="${n}"]`);
  const clearBody = () => $$(".cad-viewer-overlay").forEach((n) => n.remove());
  const material = () => lastScene.children.find((c) => c.name === "cad-model").children[0].material;
  const open = async (name, t, buildOptions) => { const h = viewer.openCadViewerModal({ file: fileOf(name, t), deps: { loadEngine, cacheStore: null, ...(buildOptions ? { buildOptions } : {}) } }); await h.ready; await tick(80); return h; };
  const opt = (v) => $(`[data-cad="color-mode"] option[value="${v}"]`);
  const KEY = "chusy_cad_viewer_color_mode";

  localStorage.removeItem(KEY);
  let h = await open("ens-color", coloredText);
  check("el visor tiene el selector «Color» con las tres opciones", !!ui("color-mode") && $$("option", ui("color-mode")).map((o) => o.value).join() === "gray,real,parts");
  check("STEP con colores y sin elección previa: arranca en «Colores del STEP» (con colores por vértice)", ui("color-mode").value === "real" && material().vertexColors === true && !opt("real").disabled && !opt("parts").disabled);
  ui("color-mode").value = "gray"; ui("color-mode").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("elegir «Gris»: vuelve el gris de siempre y se recuerda la elección", material().vertexColors === false && localStorage.getItem(KEY) === "gray");
  ui("color-mode").value = "parts"; ui("color-mode").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("elegir «Cada pieza de un color»: colores por vértice y se recuerda", material().vertexColors === true && localStorage.getItem(KEY) === "parts" && lastScene.children.find((c) => c.name === "cad-model").children[2].geometry.getAttribute("color"));
  h.close(); clearBody();

  h = await open("ens-color-2", coloredText);
  check("al abrir otra pieza se mantiene lo elegido la última vez (cada pieza)", ui("color-mode").value === "parts");
  h.close(); clearBody();

  localStorage.removeItem(KEY);
  h = await open("ens-sin-color", ens);
  check("STEP SIN colores: arranca en gris y «Colores del STEP» sale apagada con el motivo", ui("color-mode").value === "gray" && material().vertexColors === false && opt("real").disabled && /este STEP no trae color/.test(opt("real").textContent) && !opt("parts").disabled);
  h.close(); clearBody();

  localStorage.setItem(KEY, "real");
  h = await open("ens-sin-color-2", ens);
  check("si lo recordado es «Colores del STEP» pero este STEP no trae, se ve gris sin borrar la preferencia", ui("color-mode").value === "gray" && localStorage.getItem(KEY) === "real");
  h.close(); clearBody();

  localStorage.setItem(KEY, "parts");
  h = await open("placa", text("placa-100x50x3"));
  check("una pieza suelta: «Cada pieza de un color» sale apagada («solo hay una pieza») y se ve gris", opt("parts").disabled && /solo hay una pieza/.test(opt("parts").textContent) && ui("color-mode").value === "gray" && material().vertexColors === false);
  h.close(); clearBody();

  localStorage.removeItem(KEY);
  h = await open("caja-cara", colorizeStep(caja, [{ id: faces[0], rgb: [0, 1, 0] }]));
  check("una pieza suelta con una cara coloreada: «Colores del STEP» por defecto (el color de la cara se ve)", ui("color-mode").value === "real" && material().vertexColors === true);
  h.close(); clearBody();

  localStorage.removeItem(KEY);
  h = await open("pesado", coloredText, { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 500, triangleBudget: 800, keepFraction: 0.5 });
  ui("color-mode").value = "parts"; ui("color-mode").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  click($(".cad-viewer-notice__btn")); await tick(200);
  check("vista simplificada + «Mostrar todas las piezas»: el color elegido llega a las piezas nuevas", ui("color-mode").value === "parts" && lastScene.children.find((c) => c.name === "cad-model").children.every((mesh) => mesh.geometry.getAttribute("color")));
  h.close(); clearBody();
  localStorage.removeItem(KEY);
}

// ---------------------------------------------------------------- 4) entrega
{
  const idx = read("index.html");
  const linkVersions = [...idx.matchAll(/css\/[\w-]+\.css\?v=(\d+)/g)].map((x) => Number(x[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 100; la entrega actual la fija el último test de versión)", [new Set(linkVersions).size, linkVersions.length, linkVersions[0] >= 100], [1, 15, true]);
  check("package.json y package-lock.json: versión ≥ 100 y la misma", parseInt(JSON.parse(read("package.json")).version, 10) >= 100 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version);
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 100);
  check("Novedades: la 100 existe y habla de los colores y el selector", !!r && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && /color/i.test(JSON.stringify(r)) && /selector/i.test(JSON.stringify(r)) && r.items.every((t) => t.length > 20));
  const vm = read("js/components/cad-viewer-modal.js");
  check("el visor aplica el color antes del primer dibujo y tras «Mostrar todas las piezas»", /applyColor\(\); \/\/ v100: antes del primer dibujo/.test(vm) && /applyColor\(\); \/\/ \(las piezas que llegan ahora/.test(vm));
  const readme = read("README.md");
  check("README: sección 3.33, historial v99 → v100 y el módulo nuevo", /### 3\.33 [^\n]*\(v100\)/.test(readme) && /v99 → v100 \(Chusy-100\.zip\)/.test(readme) && /cad-colors\.js/.test(readme) && /applyCadColorMode/.test(readme));
  check("sin firestore.rules nuevas: la v100 no las toca", !/v100/.test(read("firestore.rules")));
  check("tests/run-all.mjs menciona la v100", /v100/.test(read("tests/run-all.mjs")));
  const integ = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs: integridad correcta", integ.status === 0 && /OK: integridad correcta/.test(integ.stdout), integ.stdout + integ.stderr);
}

done("v100 · Visor 3D: colores del STEP y selector de color");
