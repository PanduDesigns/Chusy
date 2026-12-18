// v107 · (1) La lista de materiales del visor 3D es una ventana SUELTA: se mueve por toda la pantalla, no solo por el recuadro del 3D.
//        (2) «📂 Abrir Ubicación» sube a la cabecera de las tareas y ofertas, junto al botón de negrita.
//  3) Entrega: ?v=107, package.json, Novedades, README y node scripts/check-integrity.mjs.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 5);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.MutationObserver = window.MutationObserver;
globalThis.__fb = globalThis.__fb || { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const readBin = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });
Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1400 });
Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });

const fw = await import("../js/floating-window.js");

// ================================================================ 0) la opción defaultRect (pura + DOM)
{
  const box = document.createElement("div");
  const head = document.createElement("div");
  box.appendChild(head); document.body.appendChild(box);
  const win = fw.attachFloatingWindow(box, { handle: head, bounds: () => ({ width: 1400, height: 900 }), defaultRect: () => ({ left: 700, top: 50, width: 500, height: 400 }) });
  win.fit();
  eq("defaultRect: el sitio de partida lo da quien monta la ventana (aquí, fuera del tamaño del visor)", [box.style.left, box.style.top, box.style.width, box.style.height], ["700px", "50px", "500px", "400px"]);
  eq("…y se reencaja si se sale de la pantalla", (() => { const w2 = fw.attachFloatingWindow(document.body.appendChild(document.createElement("div")), { bounds: () => ({ width: 600, height: 500 }), defaultRect: () => ({ left: 700, top: 50, width: 500, height: 400 }) }); w2.fit(); return w2.rect(); })(), { left: 100, top: 50, width: 500, height: 400 });
  win.dispose(); box.remove();
}

// ================================================================ 1) el visor entero
let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`; ejecuta npm install)"); }
if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
  class FakeRenderer {
    constructor() { this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }); this.clippingPlanes = []; }
    setPixelRatio() {} setSize() {} render() {} dispose() {} forceContextLoss() {}
  }
  class StubControls {
    constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); this.enabled = true; }
    addEventListener() {} removeEventListener() {}
    update() { this.object.lookAt(this.target); return false; }
    dispose() {}
  }
  const engine = { THREE: { ...THREE, WebGLRenderer: FakeRenderer }, OrbitControls: StubControls, occt };
  const loadEngine = async () => engine;
  const ui = (n) => $(`[data-cad="${n}"]`);
  const clearBody = () => $$(".cad-viewer-overlay").forEach((n) => n.remove());
  const mkPtr = (type, x, y) => { const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 }); Object.defineProperty(ev, "pointerType", { value: "mouse" }); Object.defineProperty(ev, "pointerId", { value: 1 }); return ev; };
  const open = async (stageRect) => {
    const h = viewer.openCadViewerModal({ file: new File([readBin("tests/fixtures/ensamblaje.step")], "ensamblaje.step"), deps: { loadEngine, cacheStore: null } });
    await h.ready; await tick(80);
    if (stageRect) $(".cad-viewer-stage").getBoundingClientRect = () => stageRect;
    return h;
  };
  const KEY = "chusy_cad_viewer_bom_rect_v107";
  localStorage.removeItem(KEY);
  localStorage.setItem("chusy_cad_viewer_bom_rect", JSON.stringify({ left: 5, top: 5, width: 400, height: 300 })); // la clave de la v106 (coordenadas del recuadro del 3D) ya no se lee

  let h = await open({ left: 20, top: 30, width: 1000, height: 800, right: 1020, bottom: 830 });
  click(ui("bom")); await tick(20);
  const box = ui("bom-box"), head = $(".cad-bom__head", box);
  check("la ventana de la lista es flotante (clase is-floating) y el CSS la fija a la pantalla (position: fixed), no al recuadro del 3D", box.classList.contains("is-floating") && /\.cad-bom\.is-floating \{[^}]*position: fixed/.test(read("css/07-modals.css")));
  eq("sale pegada a la derecha del visor (suma la posición del recuadro en la pantalla) y NO lee la posición guardada por la v106", [box.style.left, box.style.top, box.style.width, box.style.height], ["346px", "44px", "660px", "772px"]);
  head.querySelector("strong").dispatchEvent(mkPtr("pointerdown", 500, 100));
  window.dispatchEvent(mkPtr("pointermove", 2500, 600));
  window.dispatchEvent(mkPtr("pointerup", 2500, 600));
  eq("se puede llevar mucho más allá del recuadro del 3D (hasta el borde derecho e inferior de la PANTALLA: 1400 × 900)", [box.style.left, box.style.top], ["740px", "128px"]);
  eq("y se recuerda con la clave nueva", JSON.parse(localStorage.getItem(KEY)), { left: 740, top: 128, width: 660, height: 772 });
  head.querySelector("strong").dispatchEvent(mkPtr("pointerdown", 500, 400));
  window.dispatchEvent(mkPtr("pointermove", -3000, -3000));
  window.dispatchEvent(mkPtr("pointerup", -3000, -3000));
  eq("hacia el otro lado llega a la esquina superior izquierda de la pantalla (0, 0)", [box.style.left, box.style.top], ["0px", "0px"]);
  const e = $('.cad-win__grip[data-edge="se"]', box);
  e.dispatchEvent(mkPtr("pointerdown", 100, 100)); window.dispatchEvent(mkPtr("pointermove", 1500, 1500)); window.dispatchEvent(mkPtr("pointerup", 1500, 1500));
  eq("y se puede agrandar hasta ocupar toda la pantalla (no solo el visor)", [box.style.width, box.style.height], ["1400px", "900px"]);
  window.innerWidth = 700; window.innerHeight = 500;
  window.dispatchEvent(new window.Event("resize")); await tick(10);
  check("si la ventana del navegador se hace más pequeña, la lista se reencaja dentro", parseInt(box.style.left, 10) + parseInt(box.style.width, 10) <= 700 && parseInt(box.style.top, 10) + parseInt(box.style.height, 10) <= 500, [box.style.left, box.style.top, box.style.width, box.style.height]);
  head.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  check("doble clic en la cabecera: vuelve al sitio de siempre (junto al visor) y olvida lo guardado", localStorage.getItem(KEY) === null && box.style.left !== "0px");
  h.close(); clearBody();
  localStorage.removeItem("chusy_cad_viewer_bom_rect"); localStorage.removeItem(KEY);
  window.innerWidth = 1400; window.innerHeight = 900;
}

// ================================================================ 2) «Abrir Ubicación» en la cabecera de tareas y ofertas
{
  globalThis.confirm = () => true;
  const { openTaskModal } = await import("../js/components/task-modal.js");
  const { OFFERS_KEY } = await import("../js/offers.js");
  const members = [{ uid: "u1", name: "Ana", role: "member" }];
  const me = { uid: "u1", name: "Ana", role: "member", department: "diseno-industria" };
  const offersProject = { id: "ofr", name: "Ofertas", exclusive: true, exclusiveKey: OFFERS_KEY, archived: false, sections: [{ id: "nuevas", name: "Nuevas", order: 0 }], customFieldDefs: [{ id: "version", name: "Versión", type: "texto", options: [] }, { id: "ubi", name: "Ubicación", type: "texto", options: [] }] };
  const slotOf = () => $("#t-location-slot");
  const headBtn = () => $("#t-location-slot .open-location-btn");

  openTaskModal({ project: offersProject, teamMembers: members, allProjects: [offersProject], tagsRegistry: [], currentUserProfile: me, onSaved() {}, onClosed() {} });
  await tick(20);
  const header = $(".modal__header");
  check("OFERTA: el botón está en la cabecera, justo a continuación del botón de negrita (B)", !!slotOf() && slotOf().parentElement === header && $("#t-title-bold").nextElementSibling === slotOf() && !!headBtn() && headBtn().classList.contains("open-location-btn--head"));
  check("…visible (una oferta siempre lo enseña) y deshabilitado mientras la Ubicación está vacía", slotOf().hidden === false && headBtn().disabled === true && /Rellena primero/.test(headBtn().title));
  eq("…y ya NO está junto a la etiqueta del campo Ubicación (solo hay uno)", [$$(".open-location-btn").length, $$(".field .open-location-btn").length], [1, 0]);
  const input = $("[data-open-location-input]");
  check("el campo Ubicación sigue en su sitio con «Asignar carpeta sugerida» justo debajo", !!input && !!input.nextElementSibling && input.nextElementSibling !== $("#t-location-slot"));
  input.value = "\\\\NASMARTECH\\Ofertas\\OF-100 Cliente";
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  check("al escribir la Ubicación el botón de la cabecera se habilita al momento (sin guardar) y su ayuda dice qué abre", headBtn().disabled === false && /Abrir: \\\\NASMARTECH\\Ofertas\\OF-100 Cliente/.test(headBtn().title), headBtn().title);
  input.value = "";
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  check("…y se deshabilita si se vuelve a vaciar", headBtn().disabled === true);
  check("el botón lleva el texto de siempre «📂 Abrir Ubicación»", headBtn().textContent === "📂 Abrir Ubicación");
  $("#t-cancel").click(); await tick(5);

  // tarea normal CON ubicación en las Propiedades del proyecto
  const withLoc = { id: "P1", name: "Proyecto", sections: [{ id: "s1", name: "S", order: 0 }], properties: { ubicacion: "\\\\NASMARTECH\\Proyectos\\P1" } };
  openTaskModal({ project: withLoc, teamMembers: members, allProjects: [withLoc, offersProject], tagsRegistry: [], currentUserProfile: me, onSaved() {}, onClosed() {} });
  await tick(20);
  check("TAREA de un proyecto con Ubicación: el botón sale en la cabecera, habilitado, y abre la Ubicación del proyecto", !!slotOf() && slotOf().hidden === false && !!headBtn() && headBtn().disabled === false && /Abrir: \\\\NASMARTECH\\Proyectos\\P1/.test(headBtn().title), headBtn() && headBtn().title);
  $("#t-cancel").click(); await tick(5);

  // tarea normal SIN ubicación
  const noLoc = { id: "P2", name: "Otro", sections: [{ id: "s1", name: "S", order: 0 }] };
  openTaskModal({ project: noLoc, teamMembers: members, allProjects: [noLoc, offersProject], tagsRegistry: [], currentUserProfile: me, onSaved() {}, onClosed() {} });
  await tick(20);
  check("TAREA de un proyecto sin Ubicación: el botón no aparece (nada que abrir)", !!slotOf() && slotOf().hidden === true);
  $("#t-cancel").click(); await tick(5);

  const css = read("css/07-modals.css");
  check("CSS: la cabecera lo alinea como la negrita y el hueco oculto no ocupa sitio", /\.modal__head-location\[hidden\] \{ display: none; \}/.test(css) && /\.open-location-btn--head \{[^}]*height: 26px/.test(css) && /\.modal__header--multiline > \.modal__head-location/.test(css));
}

// ================================================================ 3) entrega
{
  const pkg = JSON.parse(read("package.json"));
  check("package.json: versión 107 o posterior", parseInt(pkg.version, 10) >= 107, pkg.version);
  const html = read("index.html");
  const vs = [...html.matchAll(/\?v=(\d+)"/g)].map((m) => Number(m[1]));
  check("index.html: los 15 <link> con ?v= de la misma versión (≥ 107)", vs.length === 15 && new Set(vs).size === 1 && vs[0] >= 107, vs);
  const wn = read("js/whats-new.js");
  const sect = wn.slice(wn.indexOf("id: 107,"), wn.indexOf("id: 106,"));
  check("Novedades: entrada id 107 (la más reciente) con la ventana suelta y Abrir Ubicación", /id: 107,/.test(wn) && wn.indexOf("id: 107,") < wn.indexOf("id: 106,") && /suelta/.test(sect) && /Abrir Ubicación/.test(sect));
  const readme = read("README.md");
  check("README: sección 3.41, historial v106 → v107 y las claves nuevas", /### 3\.41 [^\n]*\(v107\)/.test(readme) && /v106 → v107 \(Chusy-107\.zip\)/.test(readme) && ["chusy_cad_viewer_bom_rect_v107", "defaultRect", "refreshHeadLocation", "open-location-btn--head"].every((t) => readme.includes(t)));
  check("tests/run-all.mjs menciona la v107", /v107/.test(read("tests/run-all.mjs")));
  const r = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs pasa", r.status === 0, (r.stdout + r.stderr).slice(-300));
}

done("v107 · Lista de materiales como ventana suelta por toda la pantalla y «Abrir Ubicación» en la cabecera de tareas y ofertas");
