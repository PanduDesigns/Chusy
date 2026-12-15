// v103 (2/2) · Mallas 3D precalculadas: el motor de Drive (listado paginado, búsqueda, subida, descarga) y el visor abriendo una pieza desde su malla
// (sin bajar el STEP ni leerlo), con vuelta al STEP si algo falla y la marca anti-cierre de la v102.
import fs from "node:fs";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 5);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.confirm = () => true;
window.confirm = () => true;
const readBin = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };

const { createDriveStorage, DriveError } = await import("../js/drive-storage.js");
const meshFile = await import("../js/cad-mesh-file.js");
const bakeMod = await import("../js/cad-mesh-bake.js");

// ------------------------------------------------------------ 1) Drive
const GATEWAY = "https://script.google.com/macros/s/AKfycbTEST/exec";
const json = (o, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, text: async () => JSON.stringify(o) });
const db = { files: [], seq: 0, requests: [], uploads: [] };
const evalQuery = (q) => {
  const pairs = [...q.matchAll(/appProperties has \{ key='([^']+)' and value='((?:[^'\\]|\\.)*)' \}/g)].map((m) => [m[1], m[2].replace(/\\(.)/g, "$1")]);
  const parent = (q.match(/'([^']+)' in parents/) || [])[1];
  const mustNotBeTrashed = /trashed\s*=\s*false/.test(q);
  return (f) => pairs.every(([k, v]) => f.appProperties && f.appProperties[k] === v) && (!parent || (f.parents || []).includes(parent)) && (!mustNotBeTrashed || !f.trashed);
};
const fakeFetch = async (url, init = {}) => {
  if (url === GATEWAY) return json({ ok: true, token: "tok", carpetaId: "ROOT", expiraEnSegundos: 3000 });
  const u = new URL(url);
  db.requests.push(`${init.method || "GET"} ${u.pathname}?${u.searchParams.toString()}`);
  if ((init.method || "GET") === "POST" && u.pathname.endsWith("/files")) { // crear carpeta
    const body = JSON.parse(init.body);
    const f = { id: `FOLDER${++db.seq}`, ...body };
    db.files.push(f);
    return json({ id: f.id });
  }
  if (u.searchParams.get("alt") === "media") {
    const f = db.files.find((x) => x.id === decodeURIComponent(u.pathname.split("/").pop()));
    return f && f.content ? { ok: true, status: 200, headers: { get: () => String(f.content.length) }, blob: async () => new Blob([f.content]) } : json({}, 404);
  }
  if (u.pathname.endsWith("/files")) { // lista, con páginas de `pageSize`
    const match = evalQuery(decodeURIComponent(u.searchParams.get("q") || ""));
    let all = db.files.filter(match);
    if (u.searchParams.get("orderBy") === "createdTime desc") all = [...all].sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)));
    const size = Number(u.searchParams.get("pageSize")) || 100;
    const from = Number(u.searchParams.get("pageToken") || 0);
    const page = all.slice(from, from + size);
    return json({ files: page, ...(from + size < all.length ? { nextPageToken: String(from + size) } : {}) });
  }
  return json({}, 404);
};
class FakeXhr {
  constructor() { this.status = 0; this.responseText = ""; this.upload = {}; this.headers = {}; }
  open(m, url) { this.method = m; this.url = url; }
  setRequestHeader(k, v) { this.headers[k] = v; }
  getResponseHeader() { return null; }
  abort() {}
  send(body) {
    Promise.resolve(body.text()).then((text) => {
      const meta = JSON.parse(text.match(/\r\n\r\n(\{.*?\})\r\n--/s)[1]);
      const f = { id: `UP${++db.seq}`, ...meta, createdTime: new Date().toISOString() };
      db.files.push(f); db.uploads.push({ meta, bytes: text.length });
      this.status = 200; this.responseText = JSON.stringify({ id: f.id, name: meta.name, mimeType: meta.mimeType });
      this.onload();
    });
  }
}
const drive = createDriveStorage({ getConfig: () => ({ enabled: true, gatewayUrl: GATEWAY }), getIdToken: async () => "id", fetchFn: fakeFetch, xhrFactory: () => new FakeXhr(), sleep: async () => {} });

for (let i = 0; i < 2500; i++) db.files.push({ id: `F${i}`, name: `f${i}.step`, appProperties: { chusy: "1", role: "file" } });
db.files.push({ id: "T1", name: "gone.step", trashed: true, appProperties: { chusy: "1", role: "file" } }, { id: "X1", name: "ajeno.pdf", appProperties: {} });
const listed = await drive.listChusyFiles();
eq("listChusyFiles: pagina hasta el final y no trae ni papelera ni lo que no es de Chusy", [listed.files.length, listed.complete], [2500, true]);
check("…en 3 peticiones de 1000", db.requests.filter((r) => r.startsWith("GET /drive/v3/files?") && /pageSize=1000/.test(r)).length === 3, db.requests.slice(-4));
check("…pidiendo solo lo de Chusy que no está en la papelera de Drive", db.requests.some((r) => /chusy/.test(decodeURIComponent(r)) && /trashed/.test(decodeURIComponent(r))));

db.files.push(
  { id: "M-old", name: "p.chusymesh", createdTime: "2026-01-01T00:00:00Z", appProperties: { chusy: "1", role: "mesh", src: "SRC1", mv: "0" } },
  { id: "M-new", name: "p.chusymesh", createdTime: "2026-06-01T00:00:00Z", appProperties: { chusy: "1", role: "mesh", src: "SRC1", mv: "1" }, content: new Uint8Array([9, 8, 7]) },
  { id: "M-otro", name: "q.chusymesh", createdTime: "2026-06-01T00:00:00Z", appProperties: { chusy: "1", role: "mesh", src: "SRC2", mv: "0" } },
);
eq("findMeshes: las de ese STEP, la más reciente primero", (await drive.findMeshes("SRC1")).map((f) => f.id), ["M-new", "M-old"]);
eq("findMesh: la del formato actual", (await drive.findMesh("SRC1")).id, "M-new");
eq("findMesh: si solo hay de formato viejo, no hay", await drive.findMesh("SRC2"), null);
eq("findMesh: sin malla / sin id", [await drive.findMesh("NADA"), await drive.findMeshes("")], [null, []]);
eq("una comilla en el id no rompe la búsqueda", await drive.findMesh("a'b"), null);
const dl = await drive.downloadMesh({ id: "M-new", size: 3 });
eq("downloadMesh devuelve los bytes", [...new Uint8Array(dl)], [9, 8, 7]);

const blob = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: "application/octet-stream" });
const up = await drive.uploadMesh(blob, { srcId: "SRC9", srcName: "Cabina 1.STEP", srcSize: 12345, uid: "U1" });
const sent = db.uploads[db.uploads.length - 1].meta;
eq("uploadMesh: nombre, tipo y anotaciones de Drive", [sent.name, sent.appProperties.role, sent.appProperties.src, sent.appProperties.srcSize, sent.appProperties.mv, sent.appProperties.by, sent.appProperties.chusy], ["Cabina 1.STEP.chusymesh", "mesh", "SRC9", "12345", "1", "U1", "1"]);
const meshFolder = db.files.find((f) => f.name === "Mallas 3D");
check("…y va a la carpeta «Mallas 3D» (creada dentro de la de Chusy), no a la de ningún proyecto", !!meshFolder && meshFolder.parents[0] === "ROOT" && sent.parents[0] === meshFolder.id, [meshFolder, sent.parents]);
check("…devuelve el id del archivo", !!up.driveId);
eq("tras subirla, findMesh la encuentra", (await drive.findMesh("SRC9")).id, up.driveId);
await drive.uploadMesh(blob, { srcId: "SRC10", srcName: "otra.step" });
eq("la carpeta «Mallas 3D» se reutiliza", db.files.filter((f) => f.name === "Mallas 3D").length, 1);
let thrown = null; try { drive.uploadMesh(blob, {}); } catch (e) { thrown = e; }
check("sin STEP de origen no se sube", thrown instanceof DriveError, thrown);

// ------------------------------------------------------------ 2) el visor
let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas del visor con STEP reales omitidas)"); }
if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
  const guard = await import("../js/cad-crash-guard.js");
  const renderers = [];
  class FakeRenderer {
    constructor() { this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }); this.clippingPlanes = []; this.autoClear = true; this.debug = {}; this.target = null; renderers.push(this); }
    setPixelRatio() {} setSize() {} getRenderTarget() { return this.target; } setRenderTarget(t) { this.target = t; } getClearColor(c) { return c.set(0xe9edf1); } getClearAlpha() { return 1; } setClearColor() {} clear() {}
    getDrawingBufferSize(v) { return v.set(1000, 800); } render() {} dispose() {} forceContextLoss() {}
  }
  class StubControls { constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); this.enabled = true; } addEventListener() {} removeEventListener() {} update() { this.object.lookAt(this.target); return false; } dispose() {} }
  const engine = { THREE: { ...THREE, WebGLRenderer: FakeRenderer }, OrbitControls: StubControls, occt };
  let engineLoads = 0;
  const loadEngine = async () => { engineLoads++; return engine; };
  const ui = (n) => $(`[data-cad="${n}"]`);
  const canvas = () => $("canvas.cad-viewer-canvas");
  const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
  const open = async (opts) => { const h = viewer.openCadViewerModal(opts); await h.ready; await tick(150); return h; };
  const memStore = () => { const d = {}; return { d, setItem: (k, v) => { d[k] = String(v); }, getItem: (k) => (k in d ? d[k] : null), removeItem: (k) => { delete d[k]; } }; };

  const stepBytes = readBin("tests/fixtures/ensamblaje.step");
  const ab = stepBytes.buffer.slice(stepBytes.byteOffset, stepBytes.byteOffset + stepBytes.byteLength);
  const baked = await bakeMod.bakeStepBuffer(ab, { name: "ensamblaje.step", size: stepBytes.length, id: "DRIVE-1", deps: { parse: { workerFactory: null, loadEngine: async () => ({ occt }) } } });
  const dec0 = await meshFile.unpackMeshFile(baked.bytes);
  baked.bytes = await meshFile.packMeshFile({ meshes: dec0.meshes, root: dec0.root, tess: "fast", srcName: "ensamblaje.step", srcSize: 9 * 1048576, srcId: "DRIVE-1" });
  const bigSize = 9 * 1048576; // lo que pesa en Drive el STEP «de verdad»: la tablet lo mallaría en «fast»
  const attachment = { id: "att1", driveId: "DRIVE-1", name: "ensamblaje.step", size: bigSize, taskId: "T1", projectId: "P1" };
  const mkStorage = (over = {}) => {
    const s = { calls: [], downloads: 0 };
    s.findMesh = async (id) => { s.calls.push(`find:${id}`); return { id: "MESH-1", size: baked.bytes.length }; };
    s.downloadMesh = async (m, o) => { s.calls.push(`mesh:${m.id}`); if (o && o.onProgress) o.onProgress({ loaded: baked.bytes.length, total: baked.bytes.length }); return baked.bytes.buffer.slice(baked.bytes.byteOffset, baked.bytes.byteOffset + baked.bytes.byteLength); };
    s.downloadBlob = async () => { s.downloads++; return new Blob([stepBytes]); };
    return Object.assign(s, over);
  };
  const dep = (extra = {}) => ({ loadEngine, cacheStore: null, ...extra });
  const parseSpy = () => { let n = 0; return { get n() { return n; }, deps: { workerFactory: null, loadEngine: async (o) => { n++; return { occt: new Proxy(occt, { get: (t, k) => (k === "ReadStepFile" ? (...a) => { n++; return t.ReadStepFile(...a); } : t[k]) }) }; } } }; };
  Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });

  // a) tablet con malla precalculada: se abre sin bajar el STEP ni leerlo con OpenCascade
  let st = mkStorage();
  let rs = memStore();
  let spy = parseSpy();
  let h = await open({ attachment, storage: st, deps: dep({ constrained: true, readingStorage: rs, parseDeps: spy.deps }) });
  check("tablet + malla en Drive: el 3D sale", !!canvas() && !/sin memoria|No se pudo/.test(document.body.textContent), document.body.textContent.slice(0, 200));
  eq("…se pidió la malla de ESE STEP y NO se descargó el STEP", [st.calls, st.downloads], [["find:DRIVE-1", "mesh:MESH-1"], 0]);
  eq("…y no se leyó nada con OpenCascade", spy.n, 0);
  check("…la marca anti-cierre se quita al terminar", guard.interruptedReading(rs, guard.readingId(attachment.name, attachment.size)) === null);
  check("…con el aviso de que la malla es simplificada", /Malla simplificada/.test((ui("notice") || {}).textContent || ""), (ui("notice") || {}).textContent);
  h.close();

  // b) el mismo STEP en un ordenador: también usa la malla, y «Calidad alta» sigue leyendo el STEP entero
  st = mkStorage(); spy = parseSpy();
  h = await open({ attachment, storage: st, deps: dep({ constrained: false, readingStorage: memStore(), parseDeps: spy.deps }) });
  eq("ordenador: abre desde la malla sin descargar el STEP", [st.downloads, spy.n], [0, 0]);
  const hq = $$("button").find((b) => /Calidad alta/.test(b.textContent));
  check("…con el aviso de que es una malla simplificada y el botón «Calidad alta»", /Malla simplificada/.test((ui("notice") || {}).textContent || "") && !!hq, (ui("notice") || {}).textContent);
  if (hq) { click(hq); await tick(300); }
  check("«Calidad alta» baja el STEP y lo lee de verdad (ignora la malla precalculada)", st.downloads === 1 && spy.n > 0, [st.downloads, spy.n]);
  h.close();

  // c) sin malla en Drive: se lee el STEP como siempre
  st = mkStorage({ findMesh: async () => null }); spy = parseSpy();
  h = await open({ attachment: { ...attachment, size: stepBytes.length }, storage: st, deps: dep({ constrained: true, readingStorage: memStore(), parseDeps: spy.deps }) });
  eq("sin malla: baja y lee el STEP", [st.downloads, spy.n > 0, !!canvas()], [1, true, true]);
  h.close();

  // d) la malla falla (Drive, archivo dañado, otro formato): vuelta al STEP, sin error para el usuario
  const warn = console.warn; console.warn = () => {};
  for (const [label, over] of [
    ["la búsqueda falla", { findMesh: async () => { throw new DriveError("network", "sin red"); } }],
    ["la descarga falla", { downloadMesh: async () => { throw new Error("corte"); } }],
    ["el archivo está dañado", { downloadMesh: async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]).buffer }],
  ]) {
    st = mkStorage(over); spy = parseSpy(); rs = memStore();
    h = await open({ attachment: { ...attachment, size: stepBytes.length }, storage: st, deps: dep({ constrained: true, readingStorage: rs, parseDeps: spy.deps }) });
    check(`${label}: se lee el STEP y la pieza se abre`, st.downloads === 1 && spy.n > 0 && !!canvas() && !/sin memoria|No se pudo/.test(document.body.textContent), [st.downloads, spy.n, document.body.textContent.slice(0, 200)]);
    check(`${label}: no queda una marca falsa de «cierre por memoria»`, guard.interruptedReading(rs, guard.readingId(attachment.name, stepBytes.length)) === null);
    h.close();
  }
  console.warn = warn;

  // e) archivo local (sin Drive) o sin servicio de mallas: no se busca nada
  st = mkStorage(); spy = parseSpy();
  h = await open({ file: new File([stepBytes], "local.step"), storage: st, deps: dep({ constrained: true, readingStorage: memStore(), parseDeps: spy.deps }) });
  eq("un archivo local no consulta Drive", [st.calls, spy.n > 0], [[], true]);
  h.close();
  h = await open({ attachment: { ...attachment, size: stepBytes.length }, storage: { downloadBlob: async () => new Blob([stepBytes]) }, deps: dep({ constrained: true, readingStorage: memStore() }) });
  check("con un almacenamiento sin mallas (el anterior a la v103) tampoco falla", !!canvas() && !/sin memoria|No se pudo/.test(document.body.textContent));
  h.close();

  // f) la lectura del STEP murió antes (marca del STEP en «ultra»): ya no hay malla más fina que probar, pero la precalculada sí sirve
  rs = memStore();
  guard.markReading(rs, guard.readingId(attachment.name, attachment.size), "ultra");
  st = mkStorage(); spy = parseSpy();
  h = await open({ attachment, storage: st, deps: dep({ constrained: true, readingStorage: rs, parseDeps: spy.deps }) });
  eq("tras un cierre en «ultra» del STEP, la malla precalculada lo resuelve", [!!canvas(), /sin memoria/.test(document.body.textContent), spy.n], [true, false, 0]);
  check("…y no sale el aviso de «malla más simplificada» de la v102 (no es verdad: es otra malla)", !/La lectura anterior/.test((ui("notice") || {}).textContent || ""));
  h.close();
  rs = memStore();
  guard.markReading(rs, guard.readingId(attachment.name, attachment.size), "ultra");
  st = mkStorage({ findMesh: async () => null });
  h = await open({ attachment, storage: st, deps: dep({ constrained: true, readingStorage: rs }) });
  check("tras un cierre en «ultra» y SIN malla precalculada, sigue el aviso de la v102 (abrir desde un ordenador) y no se vuelve a leer", !canvas() && /sin memoria/.test(document.body.textContent) && /ordenador/.test(document.body.textContent) && st.downloads === 0, document.body.textContent.slice(0, 200));
  h.close();

  // g) si lo que mató la página fue la propia malla: se avisa y no se repite en bucle
  rs = memStore();
  guard.markReading(rs, guard.readingId(attachment.name, attachment.size), "mesh");
  st = mkStorage(); spy = parseSpy();
  h = await open({ attachment, storage: st, deps: dep({ constrained: true, readingStorage: rs, parseDeps: spy.deps }) });
  check("tras un cierre abriendo la malla: no se reintenta (ni la malla ni el STEP) y se avisa", !canvas() && /sin memoria/.test(document.body.textContent) && st.calls.length === 0 && st.downloads === 0 && spy.n === 0, [st.calls, st.downloads, document.body.textContent.slice(0, 200)]);
  check("…y la marca se limpia (se puede volver a intentar)", guard.interruptedReading(rs, guard.readingId(attachment.name, attachment.size)) === null);
  h.close();

  // h) la caché del navegador: la segunda vez no hace falta ni la malla de Drive
  const meta = new Map(), data = new Map();
  const cache = meta;
  const cacheStore = { getMeta: async (k) => meta.get(k) || null, getData: async (k) => data.get(k) || null, put: async (m, d) => { meta.set(m.key, m); data.set(m.key, d); }, touch: async (k, ts) => { const m = meta.get(k); if (m) m.lastUsed = ts; }, remove: async (k) => { meta.delete(k); data.delete(k); }, listMeta: async () => [...meta.values()], clear: async () => { meta.clear(); data.clear(); } };
  st = mkStorage();
  h = await open({ attachment, storage: st, deps: dep({ constrained: true, readingStorage: memStore(), cacheStore }) });
  h.close(); await tick(50);
  const first = st.calls.length;
  h = await open({ attachment, storage: st, deps: dep({ constrained: true, readingStorage: memStore(), cacheStore }) });
  eq("1.ª vez: pide la malla; 2.ª vez (misma tablet): sale de la caché del navegador", [first, st.calls.length, cache.size > 0], [2, 2, true]);
  h.close();
}
// ------------------------------------------------------------ 3) la entrega
{
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const linkVersions = [...read("index.html").matchAll(/href="css\/[^"]+\.css\?v=(\d+)"/g)].map((m) => Number(m[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 103; la entrega actual la fija el último test de versión)", [new Set(linkVersions).size, linkVersions.length, linkVersions[0] >= 103], [1, 15, true]);
  check("package.json y package-lock.json: versión ≥ 103 y la misma", parseInt(JSON.parse(read("package.json")).version, 10) >= 103 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version);
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 103);
  const t = JSON.stringify(r || {}).toLowerCase();
  check("Novedades: la 103 existe y habla de tablets, malla, Drive, administrador y «calidad alta»", !!r && RELEASES.indexOf(r) >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && ["tablet", "malla", "drive", "administrador", "calidad alta"].every((w) => t.includes(w)), t.slice(0, 120));
  const readme = read("README.md");
  check("README: sección 3.37, historial v102 → v103, módulos y límites", /### 3\.37 [^\n]*\(v103\)/.test(readme) && /v102 → v103 \(Chusy-103\.zip\)/.test(readme) && ["cad-mesh-file.js", "cad-mesh-sweep.js", "cad-mesh-service.js", "Mallas 3D", "No se ha probado en un navegador"].every((w) => readme.includes(w)));
  check("css: estilos del indicador y de la sección del panel", /\.mesh-chip/.test(read("css/14-drive-ids.css")) && /\.ds-mesh/.test(read("css/14-drive-ids.css")));
  check("ningún cambio de reglas de Firestore ni de Apps Script (todo va por Drive)", !/mesh/i.test(read("firestore.rules")) && !/mesh/i.test(read("assets/drive/ChusyDrive.gs")));
}
done("v103 · Mallas 3D precalculadas: motor de Drive y visor");
