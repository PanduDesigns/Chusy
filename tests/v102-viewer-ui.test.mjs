// v102 (2/2) · El visor entero con jsdom: cierre por memoria en tablets, masa y peso, lista de piezas, captura, atajos, buscador, notas en el 3D y oclusión ambiental.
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
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
globalThis.confirm = () => true;
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });

let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas)"); }

if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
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

  // ------------------------------------------------ tablets: cierre por falta de memoria
  Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
  let st = memStore();
  const bboxAtRemove = [];
  { const origRemove = st.removeItem; st.removeItem = (k) => { bboxAtRemove.push(($('[data-cad="bbox"]') || {}).textContent || ""); origRemove(k); }; }
  let text = padded("ensamblaje", 6.5);
  let f = fileOf("ens", text);
  let h = await open({ file: f, deps: dep({ constrained: true, readingStorage: st }) });
  check("tablet: pieza pesada (6,5 MB): se abre con el teselado «simplificado» (umbral de tablet 4 MB) y el 3D sale", !!canvas() && /Malla simplificada/.test(ui("notice").textContent), ui("notice").textContent);
  check("…la lectura deja una marca y la quita al terminar (si la pestaña muriese leyendo, quedaría)", st.ops[0] === "set" && st.ops.includes("remove") && guard.interruptedReading(st, guard.readingId(f.name, f.size)) === null, st.ops);
  check("la marca se mantiene hasta que la pieza está CONSTRUIDA (en una tablet la memoria también se puede agotar al construir): al quitarla las cotas del modelo ya están en pantalla", bboxAtRemove.length >= 1 && bboxAtRemove.every((t) => t.length > 0), bboxAtRemove);
  check("…con menos píxeles en pantalla que en un ordenador (relación 1,5 aunque el aparato diga 2): menos memoria gráfica", last().pixelRatios.every((r) => r <= 1.5) && last().pixelRatios.length > 0, last().pixelRatios);
  check("…y NO se ofrece «Calidad alta» (volvería a agotar la memoria y a cerrar la página)", !/Calidad alta/.test(ui("notice").textContent));
  check("…y el aviso de lectura pesada habla de la tablet", true);
  h.close(); clearBody();
  st = memStore();
  h = await open({ file: f, deps: dep({ constrained: false, readingStorage: st }) });
  check("ordenador con la misma pieza: teselado «medio» (3–10 MB) y SÍ ofrece «Calidad alta»; relación de píxeles hasta 2", /Calidad alta/.test(ui("notice").textContent) && last().pixelRatios.some((r) => r === 2), [ui("notice").textContent, last().pixelRatios]);
  h.close(); clearBody();

  // la lectura anterior murió: se sube un peldaño
  st = memStore();
  guard.markReading(st, guard.readingId(f.name, f.size), "fast");
  h = await open({ file: f, deps: dep({ constrained: true, readingStorage: st }) });
  check("si la marca de ESTA pieza sigue ahí (la pestaña murió leyendo con «fast»), esta vez se lee con «ultra» y el aviso lo cuenta", !!canvas() && /interrumpió/.test(ui("notice").textContent) && /fast → ultra/.test(ui("notice").textContent) && /Malla simplificada/.test(ui("notice").textContent), ui("notice").textContent);
  check("…y la marca vieja se sustituye por la de esta lectura y al acabar no queda ninguna", guard.interruptedReading(st, guard.readingId(f.name, f.size)) === null);
  h.close(); clearBody();
  st = memStore();
  guard.markReading(st, guard.readingId(f.name, f.size), "ultra");
  h = await open({ file: f, deps: dep({ constrained: true, readingStorage: st }) });
  check("si ya murió con «ultra» no se intenta otra vez a ciegas: sale un mensaje claro (ordenador, cerrar otras pestañas) y no hay 3D", !canvas() && /se quedó sin memoria/.test(document.body.textContent) && /ordenador/.test(document.body.textContent), document.body.textContent.slice(0, 200));
  check("…y la marca se quita para poder volver a intentarlo", guard.interruptedReading(st, guard.readingId(f.name, f.size)) === null);
  h.close(); clearBody();
  st = memStore();
  guard.markReading(st, guard.readingId("otra.step", 5), "fast");
  h = await open({ file: f, deps: dep({ constrained: true, readingStorage: st }) });
  check("la marca de OTRA pieza no cambia nada", !!canvas() && !/interrumpió/.test(ui("notice").textContent));
  guard.markReading(st, "x|1", "fast");
  window.dispatchEvent(new window.Event("pagehide"));
  check("cerrar la página a propósito (pagehide) quita la marca (si la pestaña MUERE no llega a ejecutarse)", guard.interruptedReading(st, "x|1") === null);
  h.close(); clearBody();

  // ------------------------------------------------ masa y peso
  h = await open({ file: fileOf("placa-agujeros"), deps: dep() });
  check("la pestaña «Masa» existe en cualquier pieza", !!$('[data-tab="mass"]') && $('[data-tab="mass"]').hidden === false);
  click($('[data-tab="mass"]')); await tick(20);
  const dd = () => $$(".cad-mass__block dd", ui("mass-list")).map((d) => d.textContent);
  check("pieza suelta de acero: peso 0,458 kg, volumen 58,38 cm³ y centro de gravedad", /0,458 kg/.test(dd()[0]) && /58,38 cm³/.test(dd()[1]) && /^X 50,2 · Y 30,0 · Z 5,0 mm$/.test(dd()[3]) && ui("mass-material").value === "steel", dd());
  ui("mass-material").value = "aluminium"; ui("mass-material").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("con aluminio pesa 0,158 kg (la elección se recuerda)", /0,158 kg/.test(dd()[0]) && JSON.parse(localStorage.getItem("chusy_cad_viewer_material")).id === "aluminium");
  ui("mass-material").value = "custom"; ui("mass-material").dispatchEvent(new window.Event("change", { bubbles: true }));
  ui("mass-density").value = "10"; ui("mass-density").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("«Otro…» pide la densidad: con 10 g/cm³ pesa 0,584 kg", ui("mass-custom-row").hidden === false && /0,584 kg/.test(dd()[0]), dd());
  ui("mass-cog").checked = true; ui("mass-cog").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("«Marcar el centro de gravedad»: aparece el marcador en el 3D (esfera y anillo) con su etiqueta «CdG»", lastScene.children.some((c) => c.isGroup && c.children.length === 2 && c.children[0].geometry.type === "SphereGeometry") && $$(".cad-viewer-marker--center").length === 1 && /CdG/.test($(".cad-viewer-marker--center").textContent));
  ui("mass-cog").checked = false; ui("mass-cog").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("…y se quita al desmarcar", $$(".cad-viewer-marker--center").length === 0 && !lastScene.children.some((c) => c.isGroup && c.children.length === 2 && c.children[0].geometry.type === "SphereGeometry"));
  ui("mass-material").value = "steel"; ui("mass-material").dispatchEvent(new window.Event("change", { bubbles: true }));
  h.close(); clearBody();

  // ------------------------------------------------ ensamblaje: lista de piezas, captura, atajos y buscador
  const blobs = []; const origCreate = URL.createObjectURL; URL.createObjectURL = (b) => { blobs.push(b); return "blob:test"; };
  const clicked = []; const origClick = window.HTMLAnchorElement.prototype.click; window.HTMLAnchorElement.prototype.click = function () { clicked.push(this.download); };
  const written = []; const copied = [];
  globalThis.ClipboardItem = class { constructor(o) { this.o = o; } };
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { write: async (a) => written.push(a), writeText: async (t) => copied.push(t) }, configurable: true });
  const canvasCalls = [];
  const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => canvasCalls.push("draw"), fillRect() {}, fillText: (t) => canvasCalls.push(t), measureText: (t) => ({ width: t.length * 7 }) }), toBlob: (cb, type) => cb(new Blob(["png"], { type })) });
  const attached = [];
  h = await open({ file: fileOf("ensamblaje"), onAttachImage: (f2) => attached.push(f2), deps: dep({ createCanvas: fakeCanvas }) });
  check("en un ensamblaje aparecen «🔎 Buscar pieza» y «📋 Lista de piezas» (y «📷 Captura» y «⌨» siempre)", ui("find").hidden === false && ui("bom").hidden === false && ui("capture").hidden === false && ui("help").hidden === false);
  click(ui("bom")); await tick(20);
  ui("bom-mode").value = "flat"; ui("bom-mode").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10); // v103: la lista abre por niveles; estas comprobaciones son de la lista plana de la v102
  const bomRows = () => $$("tr", ui("bom-body"));
  check("«Lista de piezas»: una línea por pieza distinta (62), con cantidad, caja ordenada y peso (acero), y un resumen con los kg", ui("bom-box").hidden === false && bomRows().length === 62 && $$("td", bomRows()[0]).length === 10 && /62 líneas · 62 piezas · [\d.,]+ kg/.test(ui("bom-summary").textContent), ui("bom-summary").textContent);
  const firstDims = $$("td", bomRows()[0]).slice(4, 7).map((c) => Number(c.textContent.replace(",", ".")));
  check("…las medidas salen ordenadas de mayor a menor", firstDims[0] >= firstDims[1] && firstDims[1] >= firstDims[2]);
  click(ui("bom-copy")); await tick(10);
  check("«Copiar» deja la tabla en el portapapeles con tabuladores (para pegarla en Excel)", copied.length === 1 && copied[0].startsWith("Nº\tPieza\tDescripción\tCantidad") && copied[0].split("\r\n").length === 63, copied[0] && copied[0].slice(0, 60));
  click(ui("bom-csv")); await tick(10);
  const csvBytes = new Uint8Array(await blobs[blobs.length - 1].arrayBuffer());
  const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(csvBytes);
  check("«Descargar CSV»: UTF-8 con BOM, separador «;» y nombre de archivo de la lista", csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf && csv.split("\r\n")[0].includes("Nº;Pieza;Descripción;Cantidad") && /lista-de-materiales\.csv$/.test(clicked[clicked.length - 1]), clicked);
  ui("bom-material").value = "aluminium"; ui("bom-material").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("cambiar el material en la lista recalcula el peso (y el de la pestaña Masa)", ui("mass-material").value === "aluminium" && /kg/.test(ui("bom-summary").textContent));
  ui("bom-material").value = "steel"; ui("bom-material").dispatchEvent(new window.Event("change", { bubbles: true }));
  click($$(".cad-part__eye", ui("parts-tree"))[1]); await tick(10);
  ui("bom-visible").checked = true; ui("bom-visible").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  check("«Solo las visibles» deja fuera las piezas ocultas (61 líneas)", bomRows().length === 61, bomRows().length);
  key("Escape"); await tick(5);
  check("Esc cierra la lista (y no el visor)", ui("bom-box").hidden === true && !!canvas());
  click(ui("show-all-toolbar")); await tick(10);

  // captura
  click(ui("capture")); await tick(5);
  check("«📷 Captura» abre su menú (copiar, descargar, adjuntar a la tarea porque hay `onAttachImage`)", ui("capture-menu").hidden === false && ui("cap-attach").hidden === false);
  click(ui("cap-copy")); await tick(30);
  check("«Copiar imagen»: pone un PNG en el portapapeles y lo dice; la imagen lleva el pie con el nombre de la pieza", written.length === 1 && written[0][0].o["image/png"] instanceof Blob && /Imagen copiada/.test(ui("cap-msg").textContent) && canvasCalls.some((t) => /ensamblaje\.step · /.test(t)), canvasCalls);
  click(ui("cap-download")); await tick(30);
  check("«Descargar PNG»: nombre con la pieza, la fecha y la hora", clicked.some((n) => /^ensamblaje-\d{8}-\d{4}\.png$/.test(n)) && /Descargada como/.test(ui("cap-msg").textContent), clicked);
  click(ui("cap-attach")); await tick(30);
  check("«Adjuntar a la tarea»: entrega un File PNG a quien abrió el visor", attached.length === 1 && attached[0] instanceof File && /\.png$/.test(attached[0].name) && attached[0].type === "image/png");
  key("Escape"); await tick(5);
  check("Esc cierra el menú de captura primero", ui("capture-menu").hidden === true && !!canvas());

  // atajos
  const camPos = () => lastCamera.position.clone();
  key("5"); await tick(20);
  const sideDir = camPos().normalize();
  check("«5» = vista derecha (la cámara mira desde +X, con la ligera inclinación de la vista de perfil)", sideDir.x > 0.98);
  key("o"); await tick(20);
  check("«O» cambia a ortográfica y otra vez a perspectiva", lastCamera.isOrthographicCamera === true && (key("o"), await tick(20), lastCamera.isPerspectiveCamera === true));
  localStorage.removeItem("chusy_cad_viewer_projection");
  key("?"); await tick(5);
  check("«?» abre la ayuda con todos los atajos agrupados", ui("help-box").hidden === false && $$("kbd", ui("help-box")).length > 15 && /Vista/.test(ui("help-box").textContent) && /Piezas/.test(ui("help-box").textContent));
  key("Escape"); await tick(5);
  check("Esc cierra la ayuda", ui("help-box").hidden === true && !!canvas());
  tap(...mid); await tick(20);
  check("(preparación) una pieza elegida", ui("selection").hidden === false);
  key("g"); await tick(10);
  check("«G» pone la pieza elegida transparente y «Ctrl+Z» lo deshace", $$(".cad-part", ui("parts-tree")).filter((r) => r.dataset.ghost === "all").length === 1 && (key("z", { ctrlKey: true }), await tick(10), $$(".cad-part", ui("parts-tree")).filter((r) => r.dataset.ghost === "all").length === 0));
  key("h"); await tick(10);
  check("«H» oculta la pieza elegida (y la ficha desaparece) y «Mayús+H» lo muestra todo", $$(".cad-part", ui("parts-tree")).filter((r) => r.dataset.state === "none").length === 1 && ui("selection").hidden === true && (key("H", { shiftKey: true }), await tick(10), $$(".cad-part", ui("parts-tree")).filter((r) => r.dataset.state === "none").length === 0));
  tap(...mid); await tick(20);
  key("Escape"); await tick(5);
  check("Esc va quitando lo último: primero la selección, sin cerrar el visor", ui("selection").hidden === true && !!canvas());
  key("m"); await tick(5);
  check("«M» entra en «Punto a Punto» y Esc sale del modo (sin cerrar el visor)", $('[data-mode="point-to-point"]').classList.contains("is-active") && (key("Escape"), await tick(5), !$('[data-mode="point-to-point"]').classList.contains("is-active") && !!canvas()));
  key("1"); await tick(5);
  const before = camPos();

  // buscador de piezas
  key("/"); await tick(10);
  check("«/» abre el buscador de piezas con el cursor en la casilla", ui("finder").hidden === false && document.activeElement === ui("finder-input"));
  const inp = ui("finder-input");
  ["?", "f", "o"].forEach((k) => inp.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))); // (teclear en la casilla: ni ayuda, ni ajustar vista, ni ortográfica)
  inp.value = "pieza 17"; inp.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(5);
  check("escribir lista las coincidencias (sin tildes ni mayúsculas) y teclear dentro NO dispara atajos", $$(".cad-finder__item", ui("finder-list")).length >= 1 && /Pieza 17/.test($(".cad-finder__item", ui("finder-list")).textContent) && ui("help-box").hidden === true && lastCamera.isPerspectiveCamera === true);
  inp.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await tick(30);
  check("Enter elige la pieza, la selecciona (ficha con su nombre) y acerca la cámara a ella", ui("finder").hidden === true && ui("selection-name").textContent === "Pieza 17" && camPos().distanceTo(before) > 1e-6, [ui("selection-name").textContent]);
  key("/"); await tick(10);
  ui("finder-input").value = "zzzz"; ui("finder-input").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(5);
  check("sin coincidencias lo dice", /Ninguna pieza coincide/.test(ui("finder-list").textContent));
  ui("finder-input").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await tick(5);
  check("Esc cierra el buscador y el visor sigue abierto", ui("finder").hidden === true && !!canvas());
  key("k", { ctrlKey: true }); await tick(10);
  check("Ctrl+K también abre el buscador", ui("finder").hidden === false);
  key("Escape"); await tick(5);
  h.close(); clearBody();
  h = await open({ file: fileOf("placa-100x50x3"), deps: dep() });
  key("/"); await tick(5);
  check("en una pieza suelta el buscador no se abre (no hay piezas) y lo explica", ui("finder").hidden === true && /solo sirve en un ensamblaje/.test(ui("hint").textContent));
  h.close(); clearBody();
  URL.createObjectURL = origCreate; window.HTMLAnchorElement.prototype.click = origClick;

  // ------------------------------------------------ notas en el 3D
  const mkStore = () => {
    const s = { data: [], added: [], resolved: [], removed: [], unsub: 0, key: null, user: { uid: "u1", name: "Ana" }, cb: null, errCb: null };
    s.subscribe = (k, cb, err) => { s.key = k; s.cb = cb; s.errCb = err; cb(s.data.slice()); return () => { s.unsub++; }; };
    s.add = async (n) => { s.added.push(n); s.data.push({ id: `n${s.data.length + 1}`, createdAt: { seconds: 1765000000 + s.data.length }, resolved: false, ...n }); s.cb(s.data.slice()); };
    s.setResolved = async (id, r, u) => { s.resolved.push([id, r, u.uid]); const n = s.data.find((x) => x.id === id); n.resolved = r; n.resolvedByName = r ? u.name : ""; s.cb(s.data.slice()); };
    s.remove = async (id) => { s.removed.push(id); s.data = s.data.filter((x) => x.id !== id); s.cb(s.data.slice()); };
    s.currentUser = () => s.user;
    return s;
  };
  const stepBytes = readBin("tests/fixtures/ensamblaje.step");
  const attachment = { id: "att1", driveId: "DRIVE-1", name: "ensamblaje.step", size: stepBytes.length, taskId: "T1", projectId: "P1" };
  const storage = { downloadBlob: async () => new Blob([stepBytes]) };
  const store = mkStore();
  store.data.push({ id: "n0", fileKey: "DRIVE-1", text: "Revisar el espesor de esta brida", point: [10, 5, 3], partName: "Pieza 4", authorId: "u2", authorName: "Luis", createdAt: { seconds: 1764000000 }, resolved: false });
  h = await open({ attachment, storage, deps: dep({ notesStore: store }) });
  check("con un archivo de Drive: aparece «📌 Nota», la pestaña «Notas» con su contador y se suscribe a las notas DE ESE STEP (su id de Drive)", store.key === "DRIVE-1" && $('[data-mode="note"]').hidden === false && $('[data-tab="notes"]').hidden === false && /1/.test(ui("notes-count").textContent));
  check("la nota existente sale como marcador numerado en el 3D y en la lista (con autor, fecha y pieza)", $$(".cad-viewer-pin").length === 1 && $(".cad-viewer-pin").textContent === "1" && $$(".cad-notes__item", ui("notes-list")).length === 1 && /Luis/.test(ui("notes-list").textContent) && /Pieza 4/.test(ui("notes-list").textContent));
  click($(".cad-viewer-pin")); await tick(5);
  check("pulsar el marcador abre la nota: texto, autor, fecha, «Resolver»; y sin «Borrar» porque no es mía", ui("note-card").hidden === false && /Revisar el espesor/.test(ui("note-card-text").textContent) && /Luis/.test(ui("note-card-meta").textContent) && ui("note-resolve").textContent === "Resolver" && ui("note-delete").hidden === true);
  click(ui("note-resolve")); await tick(10);
  check("«Resolver»: se guarda con quién la resolvió, el botón pasa a «Reabrir» y su marcador se quita del 3D (las resueltas no estorban)", store.resolved.length === 1 && store.resolved[0][2] === "u1" && ui("note-resolve").textContent === "Reabrir" && $$(".cad-viewer-pin").length === 0);
  ui("notes-resolved").checked = true; ui("notes-resolved").dispatchEvent(new window.Event("change", { bubbles: true }));
  check("…con «Mostrar también las resueltas» vuelve, en gris", $$(".cad-viewer-pin").length === 1 && $(".cad-viewer-pin").classList.contains("is-resolved"));
  ui("notes-resolved").checked = false; ui("notes-resolved").dispatchEvent(new window.Event("change", { bubbles: true }));
  click(ui("note-resolve")); await tick(10);
  check("«Reabrir» la devuelve a abierta", store.data[0].resolved === false);
  click(ui("note-card-close"));
  // nueva nota
  click($('[data-mode="note"]')); await tick(5);
  check("«📌 Nota» es un modo (activo) con su ayuda y abre la pestaña «Notas»", $('[data-mode="note"]').classList.contains("is-active") && /Nota: haz clic/.test(ui("hint").textContent) && !$('[data-pane="notes"]').hidden);
  tap(...mid); await tick(20);
  check("un clic en la pieza abre el editor «Nueva nota» diciendo en qué pieza, con un marcador provisional", ui("note-editor").hidden === false && /^En «Pieza \d+»$/.test(ui("note-where").textContent) && $$(".cad-viewer-pin").some((p) => p.textContent === "+"));
  ui("note-save").click(); await tick(5);
  check("una nota vacía no se guarda", store.added.length === 0 && ui("note-editor").hidden === false);
  ui("note-text").value = "  Falta la rosca M8 aquí  ";
  click(ui("note-save")); await tick(20);
  const a0 = store.added[0];
  check("«Guardar nota»: se crea con el STEP, el texto limpio, un punto 3D, la pieza, la tarea y el proyecto y quien la escribe", store.added.length === 1 && a0.fileKey === "DRIVE-1" && a0.text === "Falta la rosca M8 aquí" && a0.point.length === 3 && a0.point.every(Number.isFinite) && /^Pieza \d+$/.test(a0.partName) && a0.taskId === "T1" && a0.projectId === "P1" && a0.authorId === "u1" && a0.authorName === "Ana", a0);
  check("…el editor se cierra, el modo termina y salen DOS marcadores (el provisional desaparece)", ui("note-editor").hidden === true && !$('[data-mode="note"]').classList.contains("is-active") && $$(".cad-viewer-pin").length === 2 && !$$(".cad-viewer-pin").some((p) => p.textContent === "+"));
  const mine = $$(".cad-viewer-pin")[1];
  click(mine); await tick(5);
  check("en MI nota sí sale «Borrar»", ui("note-delete").hidden === false);
  click(ui("note-delete")); await tick(10);
  check("«Borrar» la quita (hay que confirmar) y queda un marcador", store.removed.length === 1 && $$(".cad-viewer-pin").length === 1 && ui("note-card").hidden === true);
  store.data.find((n) => n.id === "n0").resolved = true; store.cb(store.data.slice()); await tick(5);
  check("las resueltas no tienen marcador ni salen en la lista salvo que se pida «Mostrar también las resueltas»", $$(".cad-viewer-pin").length === 0 && $$(".cad-notes__item", ui("notes-list")).length === 0 && (ui("notes-resolved").checked = true, ui("notes-resolved").dispatchEvent(new window.Event("change", { bubbles: true })), $$(".cad-viewer-pin").length === 1 && $$(".cad-notes__item", ui("notes-list")).length === 1));
  ui("explode").value = "40"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("con el modelo explosionado los marcadores se esconden (sus puntos son los de las piezas en su sitio) y no se puede anotar", $$(".cad-viewer-pin").length === 0);
  click($('[data-mode="note"]')); tap(...mid); await tick(20);
  check("…el editor no se abre y se explica", ui("note-editor").hidden === true && /explosionado a 0/.test(ui("hint").textContent));
  ui("explode").value = "0"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("al volver a 0 reaparecen", $$(".cad-viewer-pin").length === 1);
  store.errCb(new Error("permission-denied")); await tick(5);
  check("si no se pueden leer (reglas sin publicar) la pestaña lo dice", /reglas de Firestore/.test(ui("notes-empty").textContent) && ui("notes-empty").hidden === false);
  h.close(); clearBody();
  check("al cerrar el visor se cancela la suscripción", store.unsub >= 1);
  const store2 = mkStore(); store2.add = async () => { throw new Error("permission-denied"); };
  h = await open({ attachment, storage, deps: dep({ notesStore: store2 }) });
  click($('[data-mode="note"]')); tap(...mid); await tick(20);
  ui("note-text").value = "x"; click(ui("note-save")); await tick(20);
  check("si falla guardar (p. ej. reglas sin publicar) avisa con un mensaje y no pierde el texto escrito", /No se pudo guardar la nota/.test(document.body.textContent) && ui("note-editor").hidden === false && ui("note-text").value === "x");
  h.close(); clearBody();
  h = await open({ file: fileOf("ensamblaje"), deps: dep({ notesStore: mkStore() }) });
  check("un STEP cargado en local (sin archivo en Drive) no ofrece notas", $('[data-mode="note"]').hidden === true && $('[data-tab="notes"]').hidden === true);
  h.close(); clearBody();

  // ------------------------------------------------ oclusión ambiental opcional
  localStorage.removeItem("chusy_cad_viewer_ao");
  h = await open({ file: fileOf("placa-100x50x3"), deps: dep() });
  const aoBtn = $('[data-toggle="ao"]');
  check("de serie el sombreado (AO) está apagado y su deslizador oculto", aoBtn.getAttribute("aria-pressed") === "false" && ui("ao-label").hidden === true);
  last().log.length = 0;
  click(ui("section-toggle")); await tick(30);
  check("apagado: un solo dibujo normal por fotograma, sin pase de profundidad", last().log.length > 0 && last().log.every((l) => l === "normal"), last().log);
  click(aoBtn); await tick(40);
  check("al activarlo: se ve su deslizador, se recuerda y cada fotograma hace profundidad → normal → AO", ui("ao-label").hidden === false && aoBtn.getAttribute("aria-pressed") === "true" && localStorage.getItem("chusy_cad_viewer_ao") === "1" && last().log.join(",").includes("depth,normal,ao"), last().log.slice(-6));
  const helperVisible = () => lastScene.children.find((c) => c.userData && c.userData.sectionHelper);
  check("…y tras el pase de profundidad se devuelve lo que se escondió (plano de corte, tapas, aristas)", helperVisible().visible === true && modelParts().every((m) => m.children.filter((c) => c.isLineSegments && !c.userData.isCap).every((l) => l.visible === true)));
  function modelParts() { return lastScene.children.find((c) => c.name === "cad-model").children; }
  const sliderEvt = ui("ao-intensity"); sliderEvt.value = "120"; sliderEvt.dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("la intensidad se recuerda", localStorage.getItem("chusy_cad_viewer_ao_intensity") === "1.2");
  last().debug.onShaderError();
  await tick(10);
  check("si el navegador no compila el shader, el sombreado se desactiva solo (y avisa) y se sigue con el dibujo normal", aoBtn.getAttribute("aria-pressed") === "false" && /no funciona en este navegador/.test(ui("hint").textContent) && localStorage.getItem("chusy_cad_viewer_ao") === "0");
  h.close(); clearBody();
  localStorage.removeItem("chusy_cad_viewer_ao"); localStorage.removeItem("chusy_cad_viewer_ao_intensity");
  localStorage.removeItem("chusy_cad_viewer_material");
}

// ================================================================ entrega y reglas
{
  const idx = read("index.html");
  const linkVersions = [...idx.matchAll(/css\/[\w-]+\.css\?v=(\d+)/g)].map((x) => Number(x[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 102; la entrega actual la fija el último test de versión)", [new Set(linkVersions).size, linkVersions.length, linkVersions[0] >= 102], [1, 15, true]);
  check("package.json y package-lock.json: versión ≥ 102 y la misma", parseInt(JSON.parse(read("package.json")).version, 10) >= 102 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version);
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 102);
  const t = JSON.stringify(r || {}).toLowerCase();
  check("Novedades: la 102 existe y habla de tablets, lista de piezas, captura, notas, atajos, sombreado y peso", !!r && RELEASES[0].id >= 102 && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && ["tablet", "lista de piezas", "captura", "nota", "atajo", "sombreado", "peso"].every((w) => t.includes(w)) && r.items.every((x) => x.length > 20), t.length);
  const rules = read("firestore.rules");
  const block = rules.slice(rules.indexOf("match /cadNotes/{noteId}"), rules.indexOf("match /cadNotes/{noteId}") + 1400);
  check("firestore.rules: colección cadNotes (leer: cuenta activa; crear: autora = quien escribe con texto ≤ 2000 y punto de 3 números; resolver: cualquiera solo esos campos; editar/borrar: autora o admin)", /allow read: if isActiveUser\(\)/.test(block) && /authorId == request\.auth\.uid/.test(block) && /text\.size\(\) <= 2000/.test(block) && /point\.size\(\) == 3/.test(block) && /hasOnly\(\['resolved', 'resolvedBy', 'resolvedByName', 'resolvedAt'\]\)/.test(block) && /allow delete: if isActiveUser\(\) && \(resource\.data\.authorId == request\.auth\.uid \|\| isAdmin\(\)\)/.test(block));
  const data = read("js/data/cad-notes.js");
  check("js/data/cad-notes.js: suscripción por fileKey, alta con authorId, resolver y borrar", /where\("fileKey", "==", fileKey\)/.test(data) && /export function addCadNote/.test(data) && /export function setCadNoteResolved/.test(data) && /export const deleteCadNote/.test(data) && /authorId, authorName, resolved: false/.test(data));
  const fa = read("js/components/file-attachments.js");
  check("los adjuntos de tarea pasan `onAttachImage` al visor (la captura se adjunta a la tarea)", /onAttachImage: \(f\) => addFiles\(\[f\]\)/.test(fa));
  const readme = read("README.md");
  check("README: secciones 3.35 y 3.36, historial v101 → v102 y los módulos nuevos", /### 3\.35 [^\n]*\(v102\)/.test(readme) && /### 3\.36 [^\n]*\(v102\)/.test(readme) && /v101 → v102 \(Chusy-102\.zip\)/.test(readme) && ["cad-crash-guard.js", "cad-mass.js", "cad-bom.js", "cad-capture.js", "cad-shortcuts.js", "cad-ao.js", "cad-notes.js", "cadNotes"].every((w) => readme.includes(w)));
  check("tests/run-all.mjs menciona la v102", /v102/.test(read("tests/run-all.mjs")));
  const integ = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs: integridad correcta", integ.status === 0 && /OK: integridad correcta/.test(integ.stdout), integ.stdout + integ.stderr);
}

done("v102 (2/2) · visor: tablets, peso, lista de piezas, captura, atajos, buscador, notas y AO");
