// v105 · La tablet no lee a ciegas un STEP pesado sin malla precalculada, un ordenador que lo abre le deja la malla, y el barrido de la v104
// no se salta por el «reciente» de la v103. Con un STEP de verdad (occt-import-js) y el visor entero en jsdom.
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

  const events = [];
  window.addEventListener("chusy:step-uploaded", (e) => events.push(e.detail));
  const nb = makeNestedStep();
  const plain = () => new File([readBin("tests/fixtures/ensamblaje.step")], "ens.step");
  const stepBytes = () => readBin("tests/fixtures/ensamblaje.step");
  const mkStorage = (calls, { mesh = null } = {}) => ({
    downloadBlob: async () => { calls.push("step"); return new Blob([stepBytes()]); },
    findMesh: async () => { calls.push("findMesh"); return mesh; },
    downloadMesh: async () => { calls.push("mesh"); return new ArrayBuffer(0); },
  });
  const att = (mb, id = "DRV-1") => ({ id: "att1", driveId: id, name: "ens.step", size: Math.round(mb * 1048576), taskId: "T1", projectId: "P1" });
  const warn = () => $(".cad-viewer-need--error");
  const btnTxt = () => $$(".cad-viewer-need__actions button", warn()).map((b) => b.textContent);

  // --- TABLET, STEP pesado de Drive SIN malla: no se lee a ciegas
  clearBody();
  let calls = [];
  let h = await open({ attachment: att(6), storage: mkStorage(calls), deps: dep({ constrained: true, readingStorage: memStore() }) });
  check("tablet + STEP de 6 MB sin malla: no se baja ni se lee el STEP (se busca la malla y se avisa)", calls.join() === "findMesh" && !!warn() && !canvas(), calls);
  check("…el aviso explica qué hacer y ofrece «Leerla igualmente»", /aún no tiene la malla precalculada/.test(warn().textContent) && /ordenador/.test(warn().textContent) && btnTxt().some((t) => /Leerla igualmente/.test(t)), btnTxt());
  click($$(".cad-viewer-need__actions button", warn()).find((b) => /Leerla igualmente/.test(b.textContent))); await tick(80);
  check("«Leerla igualmente» baja y lee el STEP como antes", calls.includes("step") && !!canvas() && !warn(), calls);
  h.close && h.close();
  clearBody();

  // --- TABLET, STEP ligero sin malla: como siempre; y con «calidad alta» / archivos locales no se bloquea
  calls = [];
  h = await open({ attachment: att(1), storage: mkStorage(calls), deps: dep({ constrained: true, readingStorage: memStore() }) });
  check("tablet + STEP ligero (1 MB) sin malla: se lee directamente", calls.includes("step") && !!canvas() && !warn(), calls);
  h.close && h.close();
  clearBody();
  h = await open({ file: plain(), deps: dep({ constrained: true, readingStorage: memStore() }) });
  check("tablet + archivo local: sin Drive no hay malla que esperar, se abre", !!canvas() && !warn());
  h.close && h.close();
  clearBody();

  // --- ORDENADOR: al leer un STEP de Drive sin malla, se anuncia para que el servicio de mallas la calcule y la suba
  events.length = 0; calls = [];
  h = await open({ attachment: att(6, "DRV-9"), storage: mkStorage(calls), deps: dep({ constrained: false, readingStorage: memStore() }) });
  check("ordenador + STEP de Drive sin malla: se abre y se anuncia (driveId, nombre y el archivo) para dejarle la malla", !!canvas() && events.length === 1 && events[0].driveId === "DRV-9" && events[0].name === "ens.step" && events[0].file.size === stepBytes().length && events[0].size === stepBytes().length, events.map((e) => [e.driveId, e.name, e.size]));
  h.close && h.close();
  clearBody();
  events.length = 0; calls = [];
  h = await open({ file: plain(), deps: dep({ constrained: false, readingStorage: memStore() }) });
  check("ordenador + archivo local: no se anuncia nada", !!canvas() && events.length === 0);
  h.close && h.close();
  clearBody();
  events.length = 0; calls = [];
  const nbBuf = nb;
  const bakedP = await bakeMod.bakeStepBuffer(nbBuf.buffer.slice(nbBuf.byteOffset, nbBuf.byteOffset + nbBuf.length), { name: "m.step", size: nbBuf.length, id: "DRV-2", deps: { parse: { workerFactory: null, loadEngine: async () => ({ occt }) } } });
  h = await open({ attachment: att(6, "DRV-2"), storage: { ...mkStorage(calls, { mesh: { id: "M1", size: bakedP.bytes.length } }), downloadMesh: async () => bakedP.bytes.buffer.slice(bakedP.bytes.byteOffset, bakedP.bytes.byteOffset + bakedP.bytes.byteLength) }, deps: dep({ constrained: false, readingStorage: memStore() }) });
  check("ordenador + STEP que SÍ tiene malla: se abre con la malla y no se anuncia nada", !!canvas() && !calls.includes("step") && events.length === 0, [calls, events.length]);
  h.close && h.close();
  clearBody();
  // --- una malla de la v103 (sin `info`) abierta desde un ordenador se completa; en la tablet, no; con `info`, no hace falta
  const oldMeshBytes = await meshFile.packMeshFile({ meshes: (await meshFile.unpackMeshFile(bakedP.bytes)).meshes, root: (await meshFile.unpackMeshFile(bakedP.bytes)).root, tess: "fast", srcName: "m.step", srcSize: nbBuf.length, srcId: "DRV-3" });
  const storOld = (c) => ({ ...mkStorage(c, { mesh: { id: "M3", size: oldMeshBytes.length } }), downloadMesh: async () => oldMeshBytes.buffer.slice(oldMeshBytes.byteOffset, oldMeshBytes.byteOffset + oldMeshBytes.byteLength) });
  events.length = 0; calls = [];
  h = await open({ attachment: att(6, "DRV-3"), storage: storOld(calls), deps: dep({ constrained: false, readingStorage: memStore() }) });
  check("ordenador + malla SIN descripciones (v103): se abre al instante y se pide completarla (sin archivo: el servicio baja el STEP)", !!canvas() && !calls.includes("step") && events.length === 1 && events[0].driveId === "DRV-3" && events[0].fetch === true && events[0].file === null && events[0].size === 6 * 1048576, events.map((e) => [e.driveId, e.fetch, e.size]));
  h.close && h.close();
  clearBody();
  events.length = 0; calls = [];
  h = await open({ attachment: att(6, "DRV-3"), storage: storOld(calls), deps: dep({ constrained: true, readingStorage: memStore() }) });
  check("tablet + malla sin descripciones: se abre y NO se pide nada (el STEP no se baja en una tablet)", !!canvas() && events.length === 0 && !calls.includes("step"), [calls, events.length]);
  h.close && h.close();
  clearBody();
}

check("README, novedades y versión de la v105", (() => { const rd = read("README.md"); return /\(v105\)|v105/.test(rd) && /v104 → v105 \(Chusy-105\.zip\)/.test(rd) && parseInt(JSON.parse(read("package.json")).version, 10) >= 105 && read("js/whats-new.js").includes("id: 105,"); })());
check("tests/run-all.mjs menciona la v105", /v105/.test(read("tests/run-all.mjs")));

// ================================================================ el barrido de la v104 no se salta por el «reciente» de la v103
{
  const svcMod = await import("../js/cad-mesh-service.js");
  const NOW = Date.parse("2026-12-16T10:00:00Z");
  const mem = () => { const d = {}; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } }; };
  const stepF = { id: "a", name: "a.step", size: String(3 * 1048576), mimeType: "application/octet-stream", appProperties: { chusy: "1", role: "file" }, createdTime: "2026-01-01T00:00:00Z" };
  const oldMesh = { id: "m1", name: "a.chusymesh", size: "10", mimeType: "application/octet-stream", appProperties: { chusy: "1", role: "mesh", src: "a", srcSize: "1", mv: "1" }, createdTime: "2026-02-01T00:00:00Z" };
  const mk = () => { const d = { files: [stepF, oldMesh], up: [] }; d.storage = { isEnabled: () => true, listChusyFiles: async () => ({ files: [...d.files], complete: true }), findMeshes: async (id) => d.files.filter((f) => f.appProperties.role === "mesh" && f.appProperties.src === id), downloadBlob: async () => new Blob([new Uint8Array(8)]), uploadMesh: async (b, o) => { d.up.push(o.srcId); d.files.push({ ...oldMesh, id: "m2", appProperties: { ...oldMesh.appProperties, inf: "1" }, createdTime: new Date(NOW).toISOString() }); return { driveId: "m2" }; }, trashFiles: async (ids) => ({ ok: ids.length, failed: 0 }) }; return d; };
  const okBake = async () => ({ bytes: new Uint8Array([1, 2, 3]), tess: "fast" });
  // un barrido de la v103 terminó hace 1 hora (sin `w`): la v104 NO debe darse por al día
  let st = mem(); st.setItem(svcMod.MESH_LAST_KEY, JSON.stringify({ t: NOW - 3600e3, pending: 0 }));
  let d = mk();
  let s = svcMod.createMeshService({ storage: d.storage, bake: okBake, store: st, now: () => NOW, sleep: async () => {}, getUid: () => "U" });
  const r = await s.sweep({ manual: false });
  check("un barrido de la v103 (sin revisión) no impide el de la v104: recalcula la malla sin descripciones", !r.skipped && r.baked === 1 && d.up.join() === "a", r);
  check("…y el nuevo registro lleva la revisión (w)", JSON.parse(st.getItem(svcMod.MESH_LAST_KEY)).w === svcMod.MESH_SWEEP_REV);
  eq("después sí es «reciente»", (await s.sweep({ manual: false })).skipped, "reciente");

  // una tarea SIN archivo (fetch): el servicio baja el STEP de Drive, recalcula la malla vieja y la sube
  let d2 = mk(); const downloaded = [];
  d2.storage.downloadBlob = async (a) => { downloaded.push(a.driveId); return new Blob([new Uint8Array(8)]); };
  let s2 = svcMod.createMeshService({ storage: d2.storage, bake: okBake, store: mem(), now: () => NOW, sleep: async () => {}, getUid: () => "U" });
  check("scheduleUpload acepta una tarea sin archivo (fetch) con tamaño, y la rechaza sin tamaño", s2.scheduleUpload({ driveId: "a", name: "a.step", size: 3 * 1048576, fetch: true }) === true && s2.scheduleUpload({ driveId: "a", name: "a.step", fetch: true }) === false && s2.scheduleUpload({ driveId: "a", name: "a.step" }) === false);
  for (let i = 0; i < 40 && !d2.up.length; i++) await new Promise((r) => setTimeout(r, 10));
  check("la tarea baja el STEP, recalcula la malla anterior (sin `inf`) y la sube", downloaded.join() === "a" && d2.up.join() === "a", [downloaded, d2.up]);
  const d3 = mk(); d3.files.push({ ...oldMesh, id: "m9", appProperties: { ...oldMesh.appProperties, inf: "1" }, createdTime: "2026-03-01T00:00:00Z" });
  const dl3 = []; d3.storage.downloadBlob = async (a) => { dl3.push(a.driveId); return new Blob([new Uint8Array(8)]); };
  const s3 = svcMod.createMeshService({ storage: d3.storage, bake: okBake, store: mem(), now: () => NOW, sleep: async () => {}, getUid: () => "U" });
  s3.scheduleUpload({ driveId: "a", name: "a.step", size: 3 * 1048576, fetch: true });
  await new Promise((r) => setTimeout(r, 120));
  check("si ya hay una malla con `inf`, no se baja ni se recalcula nada", dl3.length === 0 && d3.up.length === 0, [dl3, d3.up]);
}

done("v105 · Tablet sin malla, mallas desde el ordenador y barrido con descripciones");
