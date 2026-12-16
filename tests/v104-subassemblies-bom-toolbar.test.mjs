// v104 · Subconjuntos navegables (clic y piezas que los componen, en el 3D y en la lista de materiales), botones del visor por categorías
// y descripción de piezas/ensamblajes que viaja dentro del STEP. Con un STEP de verdad (occt-import-js) y el visor entero en jsdom.
import fs from "node:fs";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";
import { makeNestedStep } from "./support/make-nested-step.mjs";

setupDom();
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 5);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const readBin = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
globalThis.confirm = () => true;
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });

const info = await import("../js/cad-step-info.js");
const asm = await import("../js/cad-assembly.js");
const bom = await import("../js/cad-bom.js");
const keys = await import("../js/cad-shortcuts.js");
const cache = await import("../js/cad-cache.js");
const meshFile = await import("../js/cad-mesh-file.js");
const sweep = await import("../js/cad-mesh-sweep.js");
const bakeMod = await import("../js/cad-mesh-bake.js");

let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`)"); }

// ================================================================ lo que viaja en el STEP (lógica pura)
{
  eq("decodeStepString: tildes y ñ de Inventor (\\X2\\) y el apóstrofo duplicado", [info.decodeStepString("Perfil \\X2\\00F1\\X0\\ \\X2\\00E1\\X0\\"), info.decodeStepString("It''s")], ["Perfil ñ á", "It's"]);
  const txt = `ISO-10303-21;\nDATA;
#10 = PRODUCT('ENS-001','Conjunto','Conjunto de prueba; con punto y coma',(#11));
#12 = PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',#10,.NOT_KNOWN.);
#13 = PRODUCT_DEFINITION('design','',#12,#14);
#20 = PRODUCT('P-7','Brida','Brida DN100 PN16',(#11));
#21 = PRODUCT_DEFINITION_FORMATION('','',#20);
#22 = PRODUCT_DEFINITION('design','',#21,#14);
#30 = PRODUCT('Tapa','Tapa','Tapa',(#11));
#31 = PRODUCT_DEFINITION_FORMATION('','design',#30);
#32 = PRODUCT_DEFINITION('design','',#31,#14);
#40 = NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','Brida:1','',#13,
  #22,$);
#41 = NEXT_ASSEMBLY_USAGE_OCCURRENCE('2','Tapa:1','',#13,#32,$);
ENDSEC;`;
  const inf = info.parseStepInfoText(txt);
  eq("la información de producto: nombre, referencia y descripción (con «;» dentro del texto)", inf.products, [["Conjunto", "ENS-001", "Conjunto de prueba; con punto y coma"], ["Brida", "P-7", "Brida DN100 PN16"], ["Tapa", "", ""]]);
  eq("la estructura: quién cuelga de quién (con el nombre de instancia), aunque la entidad ocupe dos líneas", inf.uses, [[0, 1, "Brida:1"], [0, 2, "Tapa:1"]]);
  const idx = info.buildInfoIndex(inf);
  eq("describeName: por nombre, por referencia y con sufijo de instancia («Brida:3»); una descripción igual al nombre no cuenta", [info.describeName(idx, "Brida"), info.describeName(idx, "P-7"), info.describeName(idx, "Brida:3"), info.describeName(idx, "Tapa"), info.describeName(idx, "No existe")], ["Brida DN100 PN16", "Brida DN100 PN16", "Brida DN100 PN16", "", ""]);
  eq("sin STEP legible no hay información (null), no un fallo", [info.parseStepInfoText("hola"), info.buildInfoIndex(null)], [null, null]);
}

// ================================================================ STEP con subensamblajes anidados (occt-import-js de verdad)
const nested = makeNestedStep();
if (THREE && occt) {
  const buf = nested.buffer.slice(nested.byteOffset, nested.byteOffset + nested.length);
  const whole = await info.scanStepInfo(buf);
  const chunked = await info.scanStepInfo(buf, { chunkBytes: 40000, yieldFn: async () => {} });
  check("el archivo se lee por trozos sin perder entidades en los cortes (igual que de una vez)", whole && JSON.stringify(whole) === JSON.stringify(chunked) && whole.products.length === 65, [whole && whole.products.length, chunked && chunked.products.length]);
  const ac = new AbortController(); ac.abort();
  let aborted = false; try { await info.scanStepInfo(buf, { signal: ac.signal }); } catch (e) { aborted = e.name === "AbortError"; }
  check("cancelar la lectura la corta (AbortError)", aborted);

  const r = occt.ReadStepFile(new Uint8Array(buf), null);
  const names = r.meshes.map((m) => m.name);
  const sub = r.root.children[0].children.find((c) => c.name === "SUB-Bastidor");
  check("el lector APLANA el subconjunto: un nodo con las 10 mallas y sin hijos (el origen del problema)", sub && sub.children.length === 0 && sub.meshes.length === 10, sub && [sub.children.length, sub.meshes.length]);

  const flat = asm.buildAssemblyTree(r.root, { meshCount: r.meshes.length, meshNames: names });
  const bastidorFlat = flat.nodes.find((n) => n.name === "SUB-Bastidor");
  check("sin la estructura del STEP: el subconjunto ya no es UNA pieza, sino un subconjunto con sus 10 piezas", bastidorFlat.kind === "assembly" && bastidorFlat.children.length === 10 && bastidorFlat.children.every((c) => c.kind === "part" && c.meshes.length === 1), bastidorFlat.children.length);

  const tree = asm.buildAssemblyTree(r.root, { meshCount: r.meshes.length, meshNames: names, info: whole });
  const bastidor = tree.nodes.find((n) => n.name === "SUB-Bastidor"), soporte = tree.nodes.find((n) => n.name === "SUB-Soporte");
  check("con la estructura del STEP: se recupera el sub-subconjunto (Bastidor → Soporte con 4 piezas)", bastidor.kind === "assembly" && soporte && soporte.kind === "assembly" && soporte.parent === bastidor && soporte.children.length === 4 && bastidor.children.length === 7, [bastidor.children.length, soporte && soporte.children.length]);
  check("…y ninguna pieza se pierde: tantas piezas como mallas", tree.partCount === r.meshes.length && tree.root.all.length === r.meshes.length, [tree.partCount, r.meshes.length]);
  eq("las descripciones del STEP llegan a cada nodo (conjunto, subconjuntos y piezas)", [tree.nodes.find((n) => n.name === "Conjunto-Principal").description, bastidor.description, soporte.description, tree.nodes.find((n) => n.name === "Perfil-01").description], ["Máquina de prueba", "Bastidor soldado", "Soporte atornillado", "Perfil tubular 40x40x2 (Perfil-01)"]);
  check("el buscador también encuentra por descripción («soldado» → el subconjunto)", asm.findAssemblyNodes(tree, "soldado", 10).map((n) => n.name).includes("SUB-Bastidor") && asm.filterAssemblyNodes(tree, "atornillado").has(soporte.id));
  const s1 = tree.nodes.find((n) => n.name === "Soporte-01");
  eq("nodeAncestors: de fuera adentro, sin el ensamblaje raíz", asm.nodeAncestors(s1).map((n) => n.name), ["SUB-Bastidor", "SUB-Soporte"]);
  eq("enclosingAssembly: el subconjunto más interno; una pieza suelta del raíz no tiene", [asm.enclosingAssembly(s1).name, asm.enclosingAssembly(tree.nodes.find((n) => n.name === "Pieza-11"))], ["SUB-Soporte", null]);
  eq("nodeCounts: lo que lleva un subconjunto", [asm.nodeCounts(bastidor), asm.nodeCounts(soporte)], [{ parts: 10, assemblies: 1 }, { parts: 4, assemblies: 0 }]);
  check("una pieza con varios cuerpos SIN nombres propios sigue siendo UNA pieza (no se abre)", (() => { const t = asm.buildAssemblyTree({ name: "", children: [{ name: "Pieza", meshes: [], children: [{ name: "Cuerpos", meshes: [0, 1] }, { name: "Otra", meshes: [2] }] }] }, { meshCount: 3, meshNames: ["", "", "X"] }); return t.nodes.find((n) => n.name === "Cuerpos").kind === "part"; })());
  const xx = info.expandFlattened(info.buildInfoIndex(whole), "SUB-Bastidor", names.slice(52, 62).reverse());
  check("expandFlattened reparte por NOMBRE (aunque las mallas vengan en otro orden) y sin nombre conocido devuelve null", xx && xx.length === 7 && info.expandFlattened(info.buildInfoIndex(whole), "SUB-Bastidor", ["X", "Y", "Z"]) === null && info.expandFlattened(info.buildInfoIndex(whole), "Nada", names.slice(52, 62)) === null);

  // ---------------------------------------------------------- lista de materiales por niveles
  const getInfo = (node) => ({ size: [10 * node.all.length, 10, 10], volume: 1000 * node.all.length, reliable: true });
  const rows = bom.buildBomTree(tree, getInfo, { density: 7.85 });
  const bas = rows.find((x) => x.name === "SUB-Bastidor");
  check("despiece por niveles: el subconjunto es una fila con descripción y sus piezas debajo (6 perfiles + el sub-subconjunto)", bas && bas.kind === "assembly" && bas.description === "Bastidor soldado" && bas.children.length === 7 && bas.children[0].kind === "assembly" && bas.children[0].name === "SUB-Soporte" && bas.children[0].children.length === 4, bas && bas.children.map((x) => x.name));
  eq("numeración de posiciones por niveles (1, 1.1, 1.1.1…) y nivel de cada fila", [bas.pos, bas.children[0].pos, bas.children[0].children[0].pos, bas.level, bas.children[0].level, bas.children[0].children[0].level], [rows.indexOf(bas) + 1 + "", `${rows.indexOf(bas) + 1}.1`, `${rows.indexOf(bas) + 1}.1.1`, 0, 1, 2]);
  check("el peso de un subconjunto es la suma de lo que lleva (10 piezas de 1000 mm³ en acero = 0,0785 kg)", Math.abs(bas.unitKg - 0.0785) < 1e-9 && Math.abs(bas.children[0].unitKg - 0.0314) < 1e-9, [bas.unitKg, bas.children[0].unitKg]);
  const tot = bom.bomTreeTotals(rows);
  check("totales: todas las piezas del ensamblaje cuentan una vez (y los subconjuntos)", tot.pieces === r.meshes.length && tot.assemblies === 2, tot);
  const txt = bom.bomTreeToText(rows, { sep: ";", withWeight: true }).split("\r\n");
  check("CSV por niveles: cabecera con Pos., Nivel, Tipo y Descripción, y la fila del subconjunto", txt[0].startsWith("Pos.;Nivel;Tipo;Pieza;Descripción;Cantidad") && txt.some((l) => l.includes(";Subconjunto;SUB-Soporte;Soporte atornillado;1;")), txt.slice(0, 3));
  const hiddenRows = bom.buildBomTree(tree, getInfo, { onlyVisible: true, isHidden: (m) => soporte.all.includes(m), density: 7.85 });
  check("«solo las visibles»: si se ocultan las 4 piezas del sub-subconjunto, su fila desaparece", !JSON.stringify(hiddenRows.map(function walk(x) { return [x.name, x.children.map(walk)]; })).includes("SUB-Soporte"));
  const twin = asm.buildAssemblyTree({ name: "", children: [{ name: "Raiz", children: [{ name: "Grupo:1", children: [{ name: "A", meshes: [0] }, { name: "B", meshes: [1] }] }, { name: "Grupo:2", children: [{ name: "A", meshes: [2] }, { name: "B", meshes: [3] }] }] }] }, { meshCount: 4 });
  const twinRows = bom.buildBomTree(twin, getInfo, { density: 7.85 });
  check("dos subconjuntos iguales se suman (×2) y llevan UNA vez sus piezas; el total cuenta las 4", twinRows.length === 1 && twinRows[0].qty === 2 && twinRows[0].children.length === 2 && twinRows[0].children.every((c) => c.qty === 1) && bom.bomTreeTotals(twinRows).pieces === 4 && Math.abs(twinRows[0].totalKg - 2 * twinRows[0].unitKg) < 1e-12, twinRows[0]);
  const flatRows = bom.buildBomRows(tree, getInfo, { density: 7.85 });
  check("la lista plana sigue sumando todas las piezas y lleva la descripción", flatRows.reduce((n, x) => n + x.qty, 0) === r.meshes.length && flatRows.find((x) => x.name === "Perfil-01").description.startsWith("Perfil tubular"));

  // ---------------------------------------------------------- caché
  const mem = () => { const m = new Map(), d = new Map(); return { getMeta: async (k) => m.get(k), getData: async (k) => d.get(k), put: async (meta, data) => { m.set(meta.key, meta); d.set(meta.key, data); }, touch: async () => {}, remove: async (k) => { m.delete(k); d.delete(k); }, listMeta: async () => [...m.values()], clear: async () => { m.clear(); d.clear(); } }; };
  const store = mem();
  await cache.writeCadCache("k", { meshes: r.meshes.slice(0, 3).map((x) => ({ ...x, name: x.name })), root: r.root, info: whole }, store);
  const back = await cache.readCadCache("k", store);
  check("la caché (formato 3) guarda y devuelve también la información del STEP", cache.CAD_CACHE_FORMAT === 3 && back && back.info && back.info.products.length === 65, back && back.info);

  // ---------------------------------------------------------- con las mallas precalculadas (la tablet no lee el STEP)
  const m1 = { name: "A", color: null, position: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normal: null, index: new Uint32Array([0, 1, 2]), brep_faces: [] };
  const withInfo = meshFile.decodeMeshFile(meshFile.encodeMeshFile({ meshes: [m1, m1], root: { name: "R", children: [] }, info: whole }));
  const noInfo = meshFile.decodeMeshFile(meshFile.encodeMeshFile({ meshes: [m1, m1], root: null }));
  check("el archivo de malla lleva la información del STEP (opcional) y el formato NO cambia de versión", withInfo.info && withInfo.info.products.length === 65 && noInfo.info === null && meshFile.MESH_FILE_VERSION === 1 && withInfo.meta.version === 1);
  eq("una malla sin `info` (de antes de la v104) se abre igual, con `info` null en el resultado", [meshFile.meshFileToOcctResult(noInfo).info, meshFile.meshFileToOcctResult(withInfo).info.products.length], [null, 65]);
  const baked = await bakeMod.bakeStepBuffer(buf, { name: "maquina.step", size: buf.byteLength, id: "ID", deps: { parse: { workerFactory: null, loadEngine: async () => ({ occt }) } } });
  const unpacked = await meshFile.unpackMeshFile(baked.bytes);
  const viaMesh = asm.buildAssemblyTree(meshFile.meshFileToOcctResult(unpacked).root, { meshCount: unpacked.meshes.length, meshNames: unpacked.meshes.map((x) => x.name), info: unpacked.info });
  check("camino de la TABLET: bakeStepBuffer guarda la info y, al abrir solo la malla, se ven los subconjuntos anidados y las descripciones", baked.hasInfo && unpacked.info && viaMesh.nodes.find((n) => n.name === "SUB-Soporte") && viaMesh.nodes.find((n) => n.name === "SUB-Soporte").description === "Soporte atornillado" && viaMesh.nodes.find((n) => n.name === "SUB-Soporte").children.length === 4, baked.hasInfo);
  const stepF = (id, mb) => ({ id, name: `${id}.step`, size: String(mb * 1048576), mimeType: "application/octet-stream", appProperties: { chusy: "1", role: "file" }, createdTime: "2026-01-01T00:00:00Z" });
  const meshF = (id, src, inf, hoursAgo) => ({ id, name: `${src}.chusymesh`, size: "1000", appProperties: { chusy: "1", role: "mesh", src, srcSize: "1", mv: "1", ...(inf ? { inf: "1" } : {}) }, createdTime: new Date(Date.parse("2026-12-15T12:00:00Z") - hoursAgo * 3600e3).toISOString() });
  const NOW2 = Date.parse("2026-12-15T12:00:00Z");
  const old = [stepF("s1", 5), meshF("m-old", "s1", false, 500)];
  const p0 = sweep.planMeshSweep({ files: old, now: NOW2 }), p1 = sweep.planMeshSweep({ files: old, now: NOW2, wantInfo: true });
  check("mallas anteriores: valen (nada que calcular) salvo que el barrido pida `info`; entonces se recalculan y la vieja se queda mientras no haya nueva", p0.todo.length === 0 && p0.upToDate === 1 && p1.todo.map((x) => x.id).join() === "s1" && p1.upToDate === 0 && p1.trash.length === 0, [p0.todo.length, p1.todo.length, p1.trash.length]);
  const both = [stepF("s1", 5), meshF("m-old", "s1", false, 500), meshF("m-new", "s1", true, 5)];
  const p2 = sweep.planMeshSweep({ files: both, now: NOW2, wantInfo: true });
  check("con la malla nueva (con `inf`) el STEP queda al día y la limpieza retira solo la vieja", p2.todo.length === 0 && p2.upToDate === 1 && p2.trash.map((x) => x.id).join() === "m-old", p2.trash.map((x) => x.id));
  check("hasCurrentMesh: por defecto como antes; con wantInfo exige la marca", sweep.hasCurrentMesh(old) === true && sweep.hasCurrentMesh(old, 1, true) === false && sweep.hasCurrentMesh(both, 1, true) === true);
  check("las mallas que sube la app llevan appProperties.inf = \"1\" y el servicio de la app barre con wantInfo", /mv: String\(MESH_FILE_VERSION\), inf: "1"/.test(read("js/drive-storage.js")) && /wantInfo: true/.test(read("js/cad-mesh-service.js")));
}

eq("atajo «U»: elegir el subconjunto de la pieza elegida", keys.actionForKey({ key: "u" }), "up-selected");
check("la ayuda de atajos lo lista", keys.SHORTCUTS.some((s) => s.action === "up-selected" && s.group === "Piezas"));

// ================================================================ el visor entero
if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  const guard = await import("../js/cad-crash-guard.js");
  const mdl = await import("../js/cad-model.js");
  let lastScene = null, lastCamera = null;
  const renderers = [];
  class FakeRenderer {
    constructor() {
      this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
      this.clippingPlanes = []; this.autoClear = true; this.debug = {}; this.pixelRatios = []; this.log = []; this.target = null; renderers.push(this);
    }
    setPixelRatio(r) { this.pixelRatios.push(r); } setSize() {}
    getRenderTarget() { return this.target; } setRenderTarget(t) { this.target = t; }
    getClearColor(c) { return c.set(0xe9edf1); } getClearAlpha() { return 1; } setClearColor() {} clear() {}
    getDrawingBufferSize(v) { return v.set(1000, 800); }
    render(scene, camera) { this.log.push(scene.overrideMaterial ? "depth" : scene.isScene && scene.children.length === 1 && scene.children[0].isMesh && scene.children[0].material.isShaderMaterial ? "ao" : "normal"); if (!scene.overrideMaterial && scene.children.length > 1) { lastScene = scene; lastCamera = camera; } }
    dispose() {} forceContextLoss() {}
  }
  class StubControls {
    constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); this.enabled = true; }
    addEventListener() {} removeEventListener() {}
    update() { this.object.lookAt(this.target); return false; }
    dispose() {}
  }
  const engine = { THREE: { ...THREE, WebGLRenderer: FakeRenderer }, OrbitControls: StubControls, occt };
  const loadEngine = async () => engine;
  const stepText = (fx) => read(`tests/fixtures/${fx}.step`);
  const padded = (fx, mb) => { const t = stepText(fx); const i = t.lastIndexOf("ENDSEC;"); const line = "/* " + "x".repeat(90) + " */\n"; return t.slice(0, i) + line.repeat(Math.ceil((mb * 1024 * 1024) / line.length)) + t.slice(i); };
  const fileOf = (fx, text) => new File([text || readBin(`tests/fixtures/${fx}.step`)], `${fx}.step`);
  const ui = (n) => $(`[data-cad="${n}"]`);
  const clearBody = () => $$(".cad-viewer-overlay").forEach((n) => n.remove());
  const canvas = () => $("canvas.cad-viewer-canvas");
  const last = () => renderers[renderers.length - 1];
  const mkPtr = (type, x, y, o = {}) => { const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === "pointermove" ? 0 : 1 }); Object.defineProperty(ev, "pointerType", { value: o.type || "mouse" }); Object.defineProperty(ev, "pointerId", { value: o.id ?? 1 }); return ev; };
  const tap = (x, y) => { canvas().dispatchEvent(mkPtr("pointerdown", x, y)); canvas().dispatchEvent(mkPtr("pointerup", x, y)); };
  const key = (k, o = {}) => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
  const open = async (opts) => { const h = viewer.openCadViewerModal(opts); await h.ready; await tick(100); return h; };
  const dep = (extra = {}) => ({ loadEngine, cacheStore: null, ...extra });
  const mid = [500, 400];
  const memStore = () => { const d = {}; const ops = []; return { d, ops, setItem: (k, v) => { ops.push("set"); d[k] = String(v); }, getItem: (k) => (k in d ? d[k] : null), removeItem: (k) => { ops.push("remove"); delete d[k]; } }; };
  const copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });

  // ------------------------------------------------ el STEP anidado, abierto en el visor
  const nestedFile = () => new File([makeNestedStep()], "maquina.step");
  const text = (el) => (el ? el.textContent : "");
  const rowByName = (name) => $$(".cad-part", ui("parts-tree")).find((li) => $(".cad-part__name", li).firstChild.textContent === name);
  clearBody();
  let h = await open({ file: nestedFile(), deps: dep() });
  check("el 3D del STEP con subensamblajes se abre y es un ensamblaje", !!canvas() && ui("toolbar").hidden === false);

  // --- botones por categorías
  const tabs = $$("[data-tbtab]", ui("toolbar"));
  eq("la barra tiene 5 pestañas: Vista, Estilo, Medir, Conjunto (ensamblajes) y Herramientas", tabs.map((t) => [t.dataset.tbtab, t.hidden]), [["view", false], ["style", false], ["measure", false], ["assembly", false], ["tools", false]]);
  const shown = () => $$("[data-tbpane]", ui("toolbar")).filter((p) => !p.hidden).map((p) => p.dataset.tbpane);
  eq("al empezar solo se ve el panel de «Vista»", shown(), ["view"]);
  click($('[data-tbtab="style"]')); eq("pulsar «Estilo» enseña solo sus botones (aristas, alámbrico, rejilla, AO, color)", [shown(), !!$('[data-toggle="edges"]', $('[data-tbpane="style"]')), !!$('[data-cad="color-mode"]', $('[data-tbpane="style"]'))], [["style"], true, true]);
  check("la pestaña activa queda marcada (aria-selected) y las demás no", $('[data-tbtab="style"]').getAttribute("aria-selected") === "true" && $('[data-tbtab="view"]').getAttribute("aria-selected") === "false");
  click(ui("toolbar-fold")); eq("el botón ▴ pliega la barra: no se ve ningún panel (más sitio para el 3D)", shown(), []);
  click($('[data-tbtab="tools"]')); eq("pulsar una pestaña con la barra plegada la despliega", shown(), ["tools"]);
  key("m"); await tick(10); eq("el atajo M (medir) abre solo la pestaña «Medir» y deja el punto naranja en ella", [shown(), $('[data-tbtab="measure"]').classList.contains("has-active")], [["measure"], true]);
  key("Escape"); await tick(10);
  click($('[data-tbtab="assembly"]')); eq("la pestaña «Conjunto» trae buscar, lista de materiales, «un clic elige», ocultar con clic y mostrar todo", $$("[data-tbpane=\"assembly\"] > *").map((b) => b.dataset.cad || b.dataset.mode || "pick").sort(), ["bom", "find", "hide-part", "pick", "show-all-toolbar"].sort());
  check("«📋 Lista de materiales» (antes «Lista de piezas»)", /Lista de materiales/.test(text(ui("bom"))));

  // --- subconjuntos en la lista de piezas
  const bas = rowByName("SUB-Bastidor");
  check("la lista de piezas enseña el subconjunto con su descripción", !!bas && /Bastidor soldado/.test(text($(".cad-part__name", bas))), text(bas));
  check("…y se despliega: dentro, el sub-subconjunto «SUB-Soporte» y, dentro de éste, sus 4 piezas", !!rowByName("SUB-Soporte") && ["Soporte-01", "Soporte-02", "Soporte-03", "Soporte-04"].every((n) => !!rowByName(n)));
  click($(".cad-part__name", rowByName("Soporte-01"))); await tick(10);
  check("elegir una pieza de un subconjunto: la ficha enseña su descripción y «Dentro de: SUB-Bastidor › SUB-Soporte»", ui("selection").hidden === false && text(ui("selection-name")) === "Soporte-01" && /Soporte de chapa/.test(text(ui("selection-desc"))) && /Dentro de: SUB-Bastidor › SUB-Soporte/.test(text(ui("selection-path"))), text(ui("selection-path")));
  click(ui("sel-up")); await tick(10);
  check("«⬆ Subconjunto» elige SUB-Soporte: descripción y «Lleva 4 piezas»", text(ui("selection-name")) === "SUB-Soporte" && text(ui("selection-desc")) === "Soporte atornillado" && /Lleva 4 piezas/.test(text(ui("selection-count"))), [text(ui("selection-name")), text(ui("selection-count"))]);
  key("u"); await tick(10);
  check("la tecla U sube otro nivel: SUB-Bastidor (lleva 10 piezas y 1 subconjunto); sin más niveles el botón se esconde", text(ui("selection-name")) === "SUB-Bastidor" && /Lleva 10 piezas y 1 subconjunto/.test(text(ui("selection-count"))) && ui("sel-up").hidden === true, text(ui("selection-count")));
  const crumbs = () => $$(".cad-selection__crumb", ui("selection-path"));
  click($(".cad-part__name", rowByName("Perfil-02"))); await tick(10);
  check("las migas son botones: «SUB-Bastidor» elige ese subconjunto", crumbs().length === 1 && (click(crumbs()[0]), true) && text(ui("selection-name")) === "SUB-Bastidor");

  // --- clic en el 3D: pieza o subconjunto
  click(ui("sel-close")); await tick(10);
  const spots = [];
  for (let y = 120; y <= 700; y += 40) for (let x = 100; x <= 900; x += 40) spots.push([x, y]);
  const pickedAt = async (pt) => { tap(pt[0], pt[1]); await tick(5); return ui("selection").hidden ? null : text(ui("selection-name")); };
  let found = null;
  for (const pt of spots) { const n = await pickedAt(pt); if (n && /^(Perfil|Soporte)-/.test(n)) { found = { pt, n }; break; } if (n) click(ui("sel-close")); }
  check("un clic en el 3D elige una PIEZA de un subconjunto (la que se ve en ese punto)", !!found, found);
  if (found) {
    click(ui("sel-close")); await tick(5);
    const lvl = ui("pick-level"); lvl.value = "assembly"; lvl.dispatchEvent(new window.Event("change", { bubbles: true }));
    const n2 = await pickedAt(found.pt);
    const want = /^Soporte/.test(found.n) ? "SUB-Soporte" : "SUB-Bastidor";
    check("con «Un clic elige: el subconjunto», el mismo clic elige el subconjunto de esa pieza", n2 === want, [found.n, n2]);
    check("…y se acuerda para la próxima vez", (() => { try { return localStorage.getItem("chusy_cad_viewer_pick_level") === "assembly"; } catch { return true; } })());
    lvl.value = "part"; lvl.dispatchEvent(new window.Event("change", { bubbles: true }));
  }
  if (!ui("selection").hidden) click(ui("sel-close"));
  await tick(5);

  // --- lista de materiales por niveles y con descripción
  click(ui("bom")); await tick(20);
  const bomRows = () => $$("tr", ui("bom-body"));
  const cells = (tr) => $$("td", tr).map((c) => c.textContent);
  check("la lista abre «Por niveles»: 8 columnas (v106: sin Vol. cm³ ni kg total), con la descripción, y el subconjunto como fila", ui("bom-box").hidden === false && ui("bom-mode").value === "levels" && $$("thead th", ui("bom-box")).length === 8 && $$("thead th", ui("bom-box"))[2].textContent === "Descripción" && bomRows().some((tr) => /SUB-Bastidor/.test(cells(tr)[1]) && cells(tr)[2] === "Bastidor soldado"), bomRows().length);
  const basRow = () => bomRows().find((tr) => /SUB-Bastidor/.test(cells(tr)[1]));
  check("el subconjunto lleva ▾ y sus piezas debajo (sangradas, con numeración 1.1, 1.1.1…)", $(".cad-bom__caret", basRow()).textContent === "▾" && bomRows().some((tr) => /Soporte-02/.test(cells(tr)[1]) && /^\d+\.1\.\d+$/.test(cells(tr)[0])), bomRows().length);
  const before = bomRows().length;
  click($(".cad-bom__caret", basRow())); await tick(5);
  check("▸ pliega el subconjunto (la fila ya no enseña sus piezas) y ▾ lo vuelve a abrir", bomRows().length < before && $(".cad-bom__caret", basRow()).textContent === "▸" && (click($(".cad-bom__caret", basRow())), await tick(5), bomRows().length === before));
  click(basRow()); await tick(10);
  check("clic en la fila del subconjunto: se elige en el 3D con todas sus piezas (la ficha dice «SUB-Bastidor») y la fila se marca", text(ui("selection-name")) === "SUB-Bastidor" && ui("selection").hidden === false && basRow().classList.contains("is-selected") && /Lleva 10 piezas/.test(text(ui("selection-count"))));
  const piece = bomRows().find((tr) => /Perfil-03/.test(cells(tr)[1]));
  click(piece); await tick(10);
  check("clic en la fila de una pieza: se elige esa pieza, con su descripción en la ficha", text(ui("selection-name")) === "Perfil-03" && /Perfil tubular/.test(text(ui("selection-desc"))));
  check("el resumen cuenta líneas, subconjuntos y piezas", /\d+ líneas · 2 subconjuntos · \d+ piezas/.test(text(ui("bom-summary"))), text(ui("bom-summary")));
  click(ui("bom-copy")); await tick(10);
  check("«Copiar» en niveles: cabecera Pos./Nivel/Tipo… con la descripción", copied.length >= 1 && copied[copied.length - 1].startsWith("Pos.\tNivel\tTipo\tPieza\tDescripción") && copied[copied.length - 1].includes("Bastidor soldado"), copied[copied.length - 1] && copied[copied.length - 1].slice(0, 80));
  ui("bom-mode").value = "flat"; ui("bom-mode").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("la vista «Plana» suma todas las piezas (sin subconjuntos) y también lleva la descripción", bomRows().length > 40 && bomRows().every((tr) => !/SUB-/.test(cells(tr)[1])) && bomRows().some((tr) => cells(tr)[1] === "Perfil-01" && /Perfil tubular/.test(cells(tr)[2])));
  ui("bom-mode").value = "levels"; ui("bom-mode").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("el 3D sigue viéndose a la izquierda: la lista va pegada a la derecha (clase del panel)", !!$(".cad-bom", document) && /inset: 14px 14px 14px auto/.test(read("css/07-modals.css")));
  key("Escape"); await tick(5);

  // --- ocultar con clic respeta el nivel; el buscador encuentra por descripción
  key("/"); await tick(10);
  const fi = ui("finder-input"); fi.value = "soldado"; fi.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(20);
  check("el buscador de piezas encuentra el subconjunto escribiendo parte de su descripción", $$("[data-cad=\"finder-list\"] li").some((li) => /SUB-Bastidor/.test(li.textContent)), $$("[data-cad=\"finder-list\"] li").map((li) => li.textContent));
  key("Escape"); await tick(5);
  h.close && h.close();
  clearBody();

  // --- un ensamblaje plano de siempre no cambia
  h = await open({ file: new File([readBin("tests/fixtures/ensamblaje.step")], "ens.step"), deps: dep() });
  check("un ensamblaje plano (sin subconjuntos) sigue igual: 61 piezas, ninguna fila de subconjunto, y la pestaña «Conjunto» disponible", !!canvas() && $$(".cad-part--assembly", ui("parts-tree")).length <= 1 && $('[data-tbtab="assembly"]').hidden === false);
  h.close && h.close();
  clearBody();

  // --- tablet con la malla precalculada de Drive: sin leer el STEP, con subconjuntos y descripciones
  {
    const nb = makeNestedStep();
    const bakedN = await bakeMod.bakeStepBuffer(nb.buffer.slice(nb.byteOffset, nb.byteOffset + nb.length), { name: "maquina.step", size: nb.length, id: "DRIVE-9", deps: { parse: { workerFactory: null, loadEngine: async () => ({ occt }) } } });
    const calls = [];
    const stMesh = { downloadBlob: async () => { calls.push("step"); return new Blob([nb]); }, findMesh: async () => ({ id: "M1", size: bakedN.bytes.length }), downloadMesh: async () => bakedN.bytes.buffer.slice(bakedN.bytes.byteOffset, bakedN.bytes.byteOffset + bakedN.bytes.byteLength) };
    h = await open({ attachment: { id: "att9", driveId: "DRIVE-9", name: "maquina.step", size: nb.length, taskId: "T1", projectId: "P1" }, storage: stMesh, deps: dep({ constrained: true, readingStorage: memStore() }) });
    check("tablet con malla precalculada: se abre SIN bajar el STEP y trae los subconjuntos con su descripción (la info viaja en la malla)", !!canvas() && !calls.includes("step") && !!rowByName("SUB-Bastidor") && /Bastidor soldado/.test(text(rowByName("SUB-Bastidor"))) && (click($(".cad-part__name", rowByName("SUB-Bastidor"))), !!rowByName("SUB-Soporte")), calls);
    click(ui("bom")); await tick(20);
    check("…y la lista de materiales por niveles también lleva las descripciones", $$("tr", ui("bom-body")).some((tr) => /SUB-Bastidor/.test(tr.textContent) && /Bastidor soldado/.test(tr.textContent)));
    h.close && h.close();
    clearBody();
  }

  // --- una pieza suelta no enseña la pestaña «Conjunto»
  h = await open({ file: fileOf("placa-100x50x3"), deps: dep() });
  check("una pieza suelta: sin pestaña «Conjunto»; si estaba elegida, la barra vuelve a «Vista»", $('[data-tbtab="assembly"]').hidden === true && shown().length === 1);
  h.close && h.close();
  clearBody();

  check("README, novedades y versión de la v104", (() => { const rd = read("README.md"); return /\(v104\)/.test(rd) && /v103 → v104 \(Chusy-104\.zip\)/.test(rd) && /cad-step-info\.js/.test(rd) && parseInt(JSON.parse(read("package.json")).version, 10) >= 104 && read("js/whats-new.js").includes("id: 104,"); })());
  check("tests/run-all.mjs menciona la v104", /v104/.test(read("tests/run-all.mjs")));
}

done("v104 · Subconjuntos navegables, botones del visor por categorías y descripciones en la lista de materiales");
