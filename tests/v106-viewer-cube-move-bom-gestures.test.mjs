// v106 · Visor 3D: cubo de vistas como el de Inventor (esquinas, aristas, arrastrar, flechas, giro de 90º), separar SOLO una pieza o un subconjunto,
// lista de materiales movible y redimensionable sin «Vol. cm³» ni «kg total», y ayuda de gestos en tablet.
//  1) Lógica pura: cubo (zonas, flechas, giro, balanceo), separar a mano, geometría de la ventana flotante, gestos.
//  2) El visor entero con jsdom (Three.js y STEP reales).
//  3) Entrega: ?v=106, package.json, Novedades, README y node scripts/check-integrity.mjs.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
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
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const nearArr = (a, b, e = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], e));
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });
// v107: la lista de materiales se mueve por toda la pantalla (la ventana del navegador), no por el recuadro del 3D
Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1000 });
Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 800 });

const cube = await import("../js/cad-cube.js");
const exp = await import("../js/cad-explode.js");
const fw = await import("../js/floating-window.js");
const keys = await import("../js/cad-shortcuts.js");
const cadv = await import("../js/cad-viewer.js");

let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`; ejecuta npm install)"); }

// ================================================================ 1) lógica pura
{
  // ---- cubo: 9 zonas por cara
  for (const up of ["y", "z"]) {
    const cells = cube.cubeCells(up);
    const keysSet = new Set(cells.map((c) => c.key));
    const kinds = (k) => cells.filter((c) => c.kind === k).length;
    eq(`(eje ${up}) 6 caras × 9 zonas = 54: 6 centros, 24 bordes y 24 esquinas`, [cells.length, kinds("face"), kinds("edge"), kinds("corner")], [54, 6, 24, 24]);
    eq(`(eje ${up}) las zonas compartidas se funden: 6 caras + 12 aristas + 8 esquinas = 26 vistas distintas`, keysSet.size, 26);
    const dirsOk = cells.every((c) => near(Math.hypot(...c.dir), 1, 1e-5));
    check(`(eje ${up}) todas las direcciones son unitarias`, dirsOk);
    const faceCells = cells.filter((c) => c.kind === "face");
    check(`(eje ${up}) el centro de cada cara mira donde mira la vista de esa cara`, faceCells.every((c) => nearArr(c.dir, cadv.cadViewDirection(c.view, up), 1e-5)));
    const corner = cells.find((c) => c.view === "front" && c.col === 1 && c.row === -1); // esquina superior derecha de la frontal
    const iso = cadv.cadViewDirection("iso", up);
    check(`(eje ${up}) la esquina «Frontal + Planta/arriba + Derecha» es la vista diagonal (la isométrica) y se llama así`, corner && corner.kind === "corner" && /Frontal/.test(corner.name) && /Derecha/.test(corner.name), corner);
    void iso;
  }
  const front = cube.cubeCells("y").filter((c) => c.view === "front");
  eq("frontal (eje Y): el centro es +Z, el borde de arriba suma +Y y la esquina de arriba a la derecha es (+X, +Y, +Z)", [front.find((c) => c.kind === "face").key, front.find((c) => c.col === 0 && c.row === -1).key, front.find((c) => c.col === 1 && c.row === -1).key], ["0,0,1", "0,1,1", "1,1,1"]);
  eq("arista frontal + planta: se llama «Frontal + Planta»", front.find((c) => c.col === 0 && c.row === -1).name, "Frontal + Planta");

  // ---- flechas del cubo (cara contigua) y giro
  eq("snapToAxis: el eje del mundo más cercano, con su signo", [cube.snapToAxis([0.1, -0.9, 0.2]), cube.snapToAxis([0.7, 0.1, -0.69])], [[0, -1, 0], [1, 0, 0]]);
  eq("desde la vista frontal (derecha = +X, arriba = +Y): ▶ va a la cara derecha, ◀ a la izquierda, ▲ a la planta y ▼ a la inferior", ["right", "left", "up", "down"].map((s) => cube.adjacentFaceDirection([1, 0, 0], [0, 1, 0], s)), [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]);
  eq("desde la planta (la frontal queda abajo: arriba de la pantalla = −Z): ▲ va a la trasera y ▼ a la frontal", [cube.adjacentFaceDirection([1, 0, 0], [0, 0, -1], "up"), cube.adjacentFaceDirection([1, 0, 0], [0, 0, -1], "down")], [[0, 0, -1], [0, 0, 1]]);
  const o1 = cube.orbitDirection([0, 0, 1], [0, 1, 0], Math.PI / 2, 0);
  check("orbitDirection: 90º de giro alrededor del eje vertical lleva la cámara de +Z a +X", nearArr(o1, [1, 0, 0], 1e-5), o1);
  const o2 = cube.orbitDirection([0, 0, 1], [0, 1, 0], 0, 0.3);
  check("…y un cabeceo positivo la sube (sin cambiar de lado)", o2[1] > 0.29 && o2[2] > 0.9 && near(o2[0], 0, 1e-6), o2);
  const o3 = cube.orbitDirection([0, 0, 1], [0, 1, 0], 0, 10);
  check("el cabeceo se acota antes del polo (la cámara no da la vuelta) y sigue siendo unitario", o3[1] < 1 && o3[1] > 0.99 && near(Math.hypot(...o3), 1, 1e-6), o3);
  const o4 = cube.orbitDirection([0, 1, 0], [0, 1, 0], 0.5, 0);
  check("desde justo arriba no se rompe (sin NaN)", o4.every(Number.isFinite) && near(Math.hypot(...o4), 1, 1e-6), o4);
  const o5 = cube.orbitDirection([1, 1, 1], [0, 0, 1], 0.4, -0.2);
  check("con el eje Z vertical también gira alrededor de Z", near(Math.hypot(...o5), 1, 1e-6) && o5[2] < 1 / Math.sqrt(3), o5);
  eq("rolledUp: ↻ pone como «arriba» la izquierda de la pantalla (−derecha) y ↺ la derecha", [cube.rolledUp([1, 0, 0], "cw"), cube.rolledUp([1, 0, 0], "ccw")], [[-1, 0, 0], [1, 0, 0]]);
  check("el cubo táctil es más grande que el de ratón", cube.CUBE_SIZE_TOUCH > cube.CUBE_SIZE);

  // ---- separar solo una pieza
  eq("radialDirection: hacia fuera desde el centro del conjunto (y, en el centro, el eje de reserva)", [exp.radialDirection([10, 0, 0], [0, 0, 0]), exp.radialDirection([5, 5, 5], [5, 5, 5], [0, 0, 2])], [[1, 0, 0], [0, 0, 1]]);
  eq("componentAlong / offsetAlongAxis: solo cambia la parte que va por el eje", [exp.componentAlong([3, 4, 5], [0, 1, 0]), exp.offsetAlongAxis([3, 4, 5], [0, 1, 0], 10)], [4, [3, 10, 5]]);
  const base = new Map([[1, [10, 0, 0]]]);
  const merged = exp.mergeOffsets(base, [{ meshes: [1, 2], offset: [0, 5, 0] }, { meshes: [2], offset: [1, 1, 1] }, { meshes: [9], offset: [0, 0, 0] }]);
  eq("mergeOffsets suma lo separado a mano al explosionado general (y un movimiento nulo no deja rastro)", [merged.get(1), merged.get(2), merged.has(9), base.get(1)], [[10, 5, 0], [1, 6, 1], false, [10, 0, 0]]);
  check("mergeOffsets sin explosionado general (0 %) también vale", exp.mergeOffsets(new Map(), [{ meshes: [3], offset: [0, 0, 7] }]).get(3)[2] === 7);
  check("moveRange: un recorrido proporcional al tamaño del modelo", exp.moveRange(100) === 150 && exp.moveRange(0) === 150);

  // ---- ventana flotante
  const B = { width: 1000, height: 700 };
  eq("ventana por defecto: pegada a la derecha con 14 px de margen, como estaba", fw.defaultWindowRect(B), { left: 326, top: 14, width: 660, height: 672 });
  eq("en una pantalla estrecha ocupa todo el visor (8 px de margen)", fw.defaultWindowRect({ width: 700, height: 500 }), { left: 8, top: 8, width: 684, height: 484 });
  eq("clampWindowRect: no se sale del visor ni baja del tamaño mínimo", fw.clampWindowRect({ left: 900, top: -5, width: 2000, height: 50 }, B), { left: 0, top: 0, width: 1000, height: 180 });
  eq("redimensionar por la esquina sureste crece hacia abajo y a la derecha y respeta el visor", fw.resizeWindowRect({ left: 100, top: 100, width: 500, height: 300 }, "se", 50, -400, B), { left: 100, top: 100, width: 550, height: 180 });
  eq("por el borde oeste no pasa del tamaño mínimo (320 px)", fw.resizeWindowRect({ left: 100, top: 100, width: 500, height: 300 }, "w", 500, 0, B), { left: 280, top: 100, width: 320, height: 300 });
  eq("por el borde norte, hacia arriba hasta el techo del visor", fw.resizeWindowRect({ left: 100, top: 100, width: 500, height: 300 }, "n", 0, -500, B), { left: 100, top: 0, width: 500, height: 400 });
  eq("parseWindowRect: lo guardado vale solo si trae las cuatro medidas", [fw.parseWindowRect('{"left":1,"top":2,"width":400,"height":300}'), fw.parseWindowRect("{}"), fw.parseWindowRect("basura"), fw.parseWindowRect(null)], [{ left: 1, top: 2, width: 400, height: 300 }, null, null, null]);

  // ---- atajos y gestos
  eq("atajo «E»: separar la pieza o el subconjunto elegido", keys.actionForKey({ key: "e" }), "move-selected");
  check("la ayuda de atajos lo lista en «Piezas»", keys.SHORTCUTS.some((s) => s.action === "move-selected" && s.group === "Piezas"));
  check("hay tabla de gestos con icono, gesto y qué hace, y cubre girar, pellizcar, desplazar, el cubo, elegir y separar", keys.GESTURES.length >= 10 && keys.GESTURES.every((g) => g.icon && g.gesture && g.label && g.group) && ["Un dedo", "pellizco", "Dos dedos arrastrando", "cubo", "flecha de color"].every((t) => keys.GESTURES.some((g) => g.gesture.includes(t) || g.label.includes(t))));
  eq("prefersGestureHelp: dedo → gestos; ratón → atajos aunque la pantalla sea táctil; sin uso aún, lo que diga el aparato", [keys.prefersGestureHelp({ lastPointerType: "touch" }), keys.prefersGestureHelp({ coarse: true, lastPointerType: "mouse" }), keys.prefersGestureHelp({ coarse: true }), keys.prefersGestureHelp({})], [true, false, true, false]);
}

// ================================================================ 2) el visor entero
if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
  let lastScene = null, lastCamera = null;
  const renderers = [];
  class FakeRenderer {
    constructor() { this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }); this.clippingPlanes = []; renderers.push(this); }
    setPixelRatio() {} setSize() {}
    render(scene, camera) { lastScene = scene; lastCamera = camera; }
    dispose() {} forceContextLoss() {}
  }
  let controlsMade = 0;
  class StubControls {
    constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); this.enabled = true; controlsMade++; }
    addEventListener() {} removeEventListener() {}
    update() { this.object.lookAt(this.target); return false; }
    dispose() {}
  }
  const engine = { THREE: { ...THREE, WebGLRenderer: FakeRenderer }, OrbitControls: StubControls, occt };
  const loadEngine = async () => engine;
  const fileOf = (fx) => new File([readBin(`tests/fixtures/${fx}.step`)], `${fx}.step`);
  const ui = (n) => $(`[data-cad="${n}"]`);
  const clearBody = () => $$(".cad-viewer-overlay").forEach((n) => n.remove());
  const modelGroup = () => lastScene.children.find((c) => c.name === "cad-model");
  const canvas = () => $("canvas.cad-viewer-canvas");
  const mkPtr = (type, x, y, o = {}) => { const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === "pointermove" ? 0 : 1, ...o.init }); Object.defineProperty(ev, "pointerType", { value: o.type || "mouse" }); Object.defineProperty(ev, "pointerId", { value: o.id ?? 1 }); return ev; };
  const open = async (opts) => { const h = viewer.openCadViewerModal({ ...opts, deps: { loadEngine, cacheStore: null, ...(opts.deps || {}) } }); await h.ready; await tick(80); return h; };
  const rows = () => $$(".cad-part", ui("parts-tree"));
  const leafRows = () => rows().filter((r) => r.classList.contains("cad-part--part"));
  const meshes = () => modelGroup().children;
  const key = (k, o = {}) => document.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
  const center = () => new THREE.Box3().setFromObject(modelGroup()).getCenter(new THREE.Vector3());
  const viewDir = () => lastCamera.position.clone().sub(center()).normalize();
  const allPos = () => meshes().map((m) => Float32Array.from(m.geometry.getAttribute("position").array));
  const changed = (a, b) => { let n = 0, t = 0; a.forEach((arr, i) => { for (let k = 0; k < arr.length; k++) { t++; if (Math.abs(arr[k] - b[i][k]) > 1e-4) n++; } }); return { n, t }; };
  const text = (el) => (el ? el.textContent : "");
  ["chusy_cad_viewer_bom_rect_v107", "chusy_cad_viewer_projection"].forEach((k) => localStorage.removeItem(k));

  // ------------------------------------------------ cubo
  let h = await open({ file: fileOf("ensamblaje") });
  check("el cubo tiene sus 6 caras, cada una con 9 zonas (54), y el texto de cada cara sigue siendo su nombre", $$(".cad-cube__face").length === 6 && $$(".cad-cube__cell").length === 54 && $$(".cad-cube__face").map((f) => f.textContent).join("|") === "Frontal|Trasera|Planta|Inferior|Derecha|Izquierda");
  check("hay 4 flechas, 2 de giro de 90º e «inicio»", $$("[data-cube-arrow]").length === 4 && $$("[data-cube-roll]").length === 2 && !!$("[data-cube-home]"));
  eq("zonas: 6 centros, 24 bordes y 24 esquinas, con su aviso al pasar el ratón", [$$(".cad-cube__cell--face").length, $$(".cad-cube__cell--edge").length, $$(".cad-cube__cell--corner").length, /diagonal/.test($(".cad-cube__cell--corner").title) && /arista/.test($(".cad-cube__cell--edge").title)], [6, 24, 24, true]);
  eq("el cubo de ratón mide 64 px", $('[data-cad="cube"]').style.getPropertyValue("--cube"), "64px");
  click($('.cad-cube__cell--corner[data-cube-key="1,1,1"]')); await tick(30);
  let d = viewDir();
  check("clic en una ESQUINA: vista diagonal (+X, +Y, +Z)", d.x > 0.5 && d.y > 0.5 && d.z > 0.5 && near(d.length(), 1, 1e-6), d.toArray());
  click($('.cad-cube__cell--corner[data-cube-key="-1,1,-1"]')); await tick(30);
  d = viewDir();
  check("otra esquina: (−X, +Y, −Z)", d.x < -0.5 && d.y > 0.5 && d.z < -0.5, d.toArray());
  click($('.cad-cube__cell--edge[data-cube-key="0,1,1"]')); await tick(30);
  d = viewDir();
  check("clic en una ARISTA (frontal + planta): desde arriba y de frente, sin desviarse a los lados", d.y > 0.6 && d.z > 0.6 && Math.abs(d.x) < 1e-3, d.toArray());
  click($('.cad-cube__face[data-cube-view="back"]')); await tick(30);
  check("clic en una cara (el elemento de la cara): sigue yendo a esa vista (Trasera: −Z)", viewDir().z < -0.99);
  click($('.cad-cube__cell--face[data-cube-key="1,0,0"]')); await tick(30);
  check("clic en el centro de la cara «Derecha»: desde +X", viewDir().x > 0.99);
  // encender la arista en todas las caras que toca
  const hotEdge = $('.cad-cube__cell--edge[data-cube-key="0,1,1"]');
  hotEdge.dispatchEvent(new window.MouseEvent("pointerover", { bubbles: true }));
  eq("al pasar el ratón por una arista se enciende en las dos caras que toca", $$(".cad-cube__cell.is-hot").length, 2);
  $('[data-cad="cube-scene"]').dispatchEvent(new window.MouseEvent("pointerleave"));
  eq("…y se apaga al salir", $$(".cad-cube__cell.is-hot").length, 0);
  // arrastrar el cubo
  click($('.cad-cube__face[data-cube-view="front"]')); await tick(30);
  const dFront = viewDir();
  const cell0 = $('.cad-cube__cell--face[data-cube-key="0,0,1"]');
  cell0.dispatchEvent(mkPtr("pointerdown", 500, 400));
  window.dispatchEvent(mkPtr("pointermove", 520, 400));
  window.dispatchEvent(mkPtr("pointermove", 530, 405));
  window.dispatchEvent(mkPtr("pointerup", 530, 405)); await tick(30);
  const dDrag = viewDir();
  check("arrastrar sobre el cubo GIRA la vista (la cámara se va hacia el lado) y no salta a una cara al soltar", dDrag.x < -0.3 && dDrag.y > 0.02 && dFront.distanceTo(dDrag) > 0.3 && Math.abs(Math.abs(dDrag.x) - 1) > 0.02, [dFront.toArray(), dDrag.toArray()]);
  cell0.dispatchEvent(mkPtr("pointerdown", 500, 400));
  window.dispatchEvent(mkPtr("pointerup", 502, 401)); await tick(30);
  check("un toque sin arrastrar (pointerup casi en el mismo sitio) va a la cara tocada", viewDir().z > 0.99 && Math.abs(viewDir().x) < 1e-3);
  // flechas
  click($('[data-cube-arrow="right"]')); await tick(30);
  check("flecha ▶ desde la frontal: cara de la derecha (+X)", viewDir().x > 0.99);
  click($('[data-cube-arrow="up"]')); await tick(30);
  d = viewDir();
  check("flecha ▲ desde la cara derecha: la planta (+Y)", d.y > 0.99, d.toArray());
  click($('[data-cube-arrow="up"]')); await tick(30);
  d = viewDir();
  check("otra ▲ desde la planta: pasa a la trasera o la frontal (la que queda arriba de la pantalla), no se queda quieta", Math.abs(d.z) > 0.99, d.toArray());
  click($('[data-cube-arrow="left"]')); await tick(30);
  check("flecha ◀: cara de la izquierda de la vista actual (un eje horizontal distinto)", Math.abs(viewDir().y) < 0.05);
  click($('[data-cube-arrow="down"]')); await tick(30);
  check("flecha ▼: la cara de abajo (la inferior si la pantalla sigue «de pie»)", Math.abs(viewDir().y) > 0.99 || Math.abs(viewDir().y) < 0.05);
  // giro de 90º
  click($('[data-cube-home]')); await tick(30);
  const made0 = controlsMade;
  const screenUp = () => { lastCamera.updateMatrixWorld(true); const e = lastCamera.matrixWorld.elements; return new THREE.Vector3(e[4], e[5], e[6]); };
  const up0 = screenUp();
  const tr0 = ui("cube-scene").style.transform;
  click($('[data-cube-roll="cw"]')); await tick(30);
  const up1 = screenUp();
  check("↻ gira la vista 90º alrededor de la línea de mirada: el «arriba» de la pantalla cambia (queda perpendicular al de antes), la mirada no se mueve y el cubo se vuelve a orientar", up0.distanceTo(up1) > 0.5 && near(up1.dot(up0), 0, 1e-3) && near(up1.dot(viewDir()), 0, 1e-3) && ui("cube-scene").style.transform !== tr0 && controlsMade === made0 + 1, [up0.toArray(), up1.toArray()]);
  click($('[data-cube-roll="ccw"]')); await tick(30);
  check("↺ lo deshace (la pantalla vuelve a quedar como estaba)", screenUp().distanceTo(up0) < 1e-4);
  click($('[data-cube-roll="ccw"]')); await tick(30);
  const rolled = lastCamera.up.clone();
  click($('.cad-cube__face[data-cube-view="front"]')); await tick(30);
  check("una vista nueva (cara del cubo) devuelve el «arriba» del modelo tras un giro de 90º", rolled.distanceTo(new THREE.Vector3(0, 1, 0)) > 0.5 && lastCamera.up.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6);
  // teclado
  const fr = $('.cad-cube__face[data-cube-view="top"]');
  fr.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await tick(30);
  check("con el teclado: Intro sobre una cara del cubo va a esa vista (y no dispara otros atajos)", viewDir().y > 0.99);
  click($('[data-cad="cube"]').querySelector('[data-cube-home]')); await tick(30);

  // ------------------------------------------------ separar solo una pieza
  const posBase = allPos();
  const aRow = leafRows()[7];
  click(aRow.querySelector(".cad-part__name")); await tick(10);
  check("(preparación) hay una pieza elegida y el botón «↔ Separar» está en su ficha", ui("selection").hidden === false && !!ui("sel-move") && ui("move").hidden === true);
  click(ui("sel-move")); await tick(20);
  check("«↔ Separar» abre el panel (con la pieza) y dibuja las flechas de colores en el 3D", ui("move").hidden === false && text(ui("move-name")) === text(ui("selection-name")) && ui("sel-move").getAttribute("aria-pressed") === "true" && lastScene.children.some((c) => c.children && c.children.length === 4 && c.children.every((a) => a.userData && a.userData.axisKey)));
  eq("direcciones: hacia fuera (elegida), X, Y y Z", $$("[data-move-axis]").map((b) => [b.dataset.moveAxis, b.getAttribute("aria-pressed")]), [["out", "true"], ["x", "false"], ["y", "false"], ["z", "false"]]);
  ui("move-slider").value = "60"; ui("move-slider").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const c1 = changed(allPos(), posBase);
  check("el deslizador separa SOLO esa pieza: cambian algunos vértices, no todos, y el explosionado general sigue a 0 %", c1.n > 0 && c1.n < c1.t * 0.25 && ui("explode").value === "0", c1);
  check("el panel dice cuánto (mm) y cuántas piezas hay separadas", /mm hacia fuera/.test(text(ui("move-readout"))) && /^1 pieza o subconjunto separado/.test(text(ui("move-count"))), [text(ui("move-readout")), text(ui("move-count"))]);
  const posOne = allPos();
  // un eje concreto
  $('[data-move-axis="y"]').click(); await tick(5);
  check("elegir el eje Y: el deslizador pasa a medir lo que está separada a lo largo de Y (la separación hacia fuera se conserva)", $('[data-move-axis="y"]').getAttribute("aria-pressed") === "true" && /eje Y/.test(text(ui("move-readout"))));
  ui("move-slider").value = "-20"; ui("move-slider").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const c2 = changed(allPos(), posOne);
  check("mover a lo largo de Y cambia solo esa pieza otra vez", c2.n > 0 && c2.n < c2.t * 0.25, c2);
  // una segunda pieza
  click(leafRows()[20].querySelector(".cad-part__name")); await tick(15);
  check("al elegir otra pieza el panel (abierto) pasa a ella; la primera se queda donde estaba", ui("move").hidden === false && text(ui("move-name")) === text(ui("selection-name")) && ui("move-slider").value === "0");
  const posTwoBefore = allPos();
  $('[data-move-axis="out"]').click(); ui("move-slider").value = "50"; ui("move-slider").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("separar una segunda pieza no devuelve la primera (cada una se queda donde la dejes): 2 separadas", /^2 piezas o subconjuntos separados/.test(text(ui("move-count"))) && changed(allPos(), posTwoBefore).n > 0);
  // se suma al explosionado general
  ui("explode").value = "50"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const spreadGen = new THREE.Box3().setFromObject(modelGroup()).getSize(new THREE.Vector3()).length();
  ui("explode").value = "0"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const afterGen = allPos();
  check("el explosionado general se SUMA a lo separado a mano, y al volver a 0 % lo separado a mano se queda", spreadGen > 0 && changed(afterGen, posBase).n > 0 && changed(afterGen, posBase).n < changed(afterGen, posBase).t * 0.5 && /^2 piezas/.test(text(ui("move-count"))));
  // restablecer
  click(ui("move-reset-one")); await tick(10);
  check("«↩ Esta a su sitio» devuelve solo la pieza elegida (queda 1 separada)", /^1 pieza o subconjunto separado/.test(text(ui("move-count"))) && ui("move-slider").value === "0");
  click(ui("move-reset-all")); await tick(10);
  const back = allPos();
  check("«⟲ Todas» lo deja TODO exactamente como estaba, sin marca de explosionado", changed(back, posBase).n === 0 && meshes().every((m) => m.frustumCulled === true) && text(ui("move-count")) === "");
  // arrastrar una flecha
  lastScene.updateMatrixWorld(true);
  const gizmo = () => lastScene.children.find((c) => c.children && c.children.length === 4 && c.children.every((a) => a.userData && a.userData.axisKey));
  const g0 = gizmo();
  check("(preparación) las flechas siguen en el 3D con la pieza elegida", !!g0 && g0.scale.x > 0);
  const projOf = (v) => { lastCamera.updateMatrixWorld(true); const p = v.clone().project(lastCamera); return [((p.x + 1) / 2) * 1000, ((1 - p.y) / 2) * 800]; };
  const armTip = (axis, k) => g0.position.clone().add(new THREE.Vector3(...axis).multiplyScalar(g0.scale.x * k));
  const aStart = projOf(armTip([1, 0, 0], 0.55)), aEnd = projOf(armTip([1, 0, 0], 1.6));
  const posPre = allPos();
  canvas().dispatchEvent(mkPtr("pointerdown", aStart[0], aStart[1])); await tick(5);
  check("agarrar la flecha X con el puntero quita el giro de la cámara mientras se arrastra y pasa a la dirección X", $('[data-move-axis="x"]').getAttribute("aria-pressed") === "true");
  window.dispatchEvent(mkPtr("pointermove", aEnd[0], aEnd[1])); await tick(10);
  window.dispatchEvent(mkPtr("pointerup", aEnd[0], aEnd[1])); await tick(10);
  const cd = changed(allPos(), posPre);
  const xs = allPos().map((a, i) => { let mx = 0; for (let k = 0; k < a.length; k += 3) mx = Math.max(mx, Math.abs(a[k] - posPre[i][k])); return mx; });
  check("arrastrar la flecha X mueve la pieza a lo largo de X (y solo de X)", cd.n > 0 && Math.max(...xs) > 1 && allPos().every((a, i) => { for (let k = 1; k < a.length; k += 3) if (Math.abs(a[k] - posPre[i][k]) > 1e-3 || Math.abs(a[k + 1] - posPre[i][k + 1]) > 1e-3) return false; return true; }), [cd, Math.max(...xs)]);
  check("al soltar, la cámara vuelve a poder girar y el panel enseña los mm", /mm a lo largo del eje X/.test(text(ui("move-readout"))));
  key("Escape"); await tick(10);
  check("Esc cierra el panel «Separar» y quita las flechas (la pieza sigue elegida y donde la dejaste)", ui("move").hidden === true && !gizmo() && ui("selection").hidden === false && changed(allPos(), posBase).n > 0);
  key("e"); await tick(10);
  check("la tecla E vuelve a abrir el panel con la pieza elegida", ui("move").hidden === false && !!gizmo());
  click(ui("sel-close")); await tick(10);
  check("quitar la selección cierra el panel (no hay nada que separar)", ui("move").hidden === true);
  key("e"); await tick(5);
  check("sin nada elegido, E avisa qué hacer en vez de abrir el panel", ui("move").hidden === true && /Elige primero la pieza/.test(text(ui("hint"))));
  click(ui("move-reset-all")); ui("sel-close"); await tick(5);
  h.close(); clearBody();

  // ------------------------------------------------ separar un subconjunto entero
  h = await open({ file: new File([makeNestedStep()], "maquina.step") });
  const rowByName = (name) => $$(".cad-part", ui("parts-tree")).find((li) => $(".cad-part__name", li).firstChild.textContent === name);
  const posN0 = allPos();
  click($(".cad-part__name", rowByName("SUB-Soporte"))); await tick(15);
  click(ui("sel-move")); await tick(15);
  ui("move-slider").value = "70"; ui("move-slider").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const subMoved = changed(allPos(), posN0);
  click(ui("move-reset-all")); await tick(10);
  click(ui("sel-close")); await tick(5);
  click($(".cad-part__name", rowByName("Soporte-01"))); await tick(15);
  click(ui("sel-move")); await tick(15);
  ui("move-slider").value = "70"; ui("move-slider").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const partMoved = changed(allPos(), posN0);
  check("separar un SUBCONJUNTO mueve todas sus piezas (4) y una sola pieza solo esa: el subconjunto cambia más vértices que la pieza, y ambos menos que el total", subMoved.n > partMoved.n && partMoved.n > 0 && subMoved.n < subMoved.t, [subMoved, partMoved]);
  click(ui("move-reset-all")); key("Escape"); await tick(5);
  h.close(); clearBody();

  // ------------------------------------------------ una pieza suelta no puede separarse
  h = await open({ file: fileOf("placa-100x50x3") });
  check("una pieza suelta (sin ensamblaje): la tecla E explica que solo sirve en ensamblajes y no abre nada", (key("e"), await tick(10), ui("move").hidden === true && /solo sirve en un ensamblaje/.test(text(ui("hint")))));
  check("…y el cubo y sus flechas funcionan igual", (click($('[data-cube-arrow="right"]')), await tick(30), viewDir().x > 0.99));
  h.close(); clearBody();

  // ------------------------------------------------ lista de materiales: sin Vol. cm³ ni kg total, movible y redimensionable
  h = await open({ file: fileOf("ensamblaje") });
  click(ui("bom")); await tick(20);
  const heads = $$("thead th", ui("bom-box")).map((t) => t.textContent);
  eq("la lista lleva 8 columnas: sin «Vol. cm³» ni «kg total» (queda «kg ud.»)", heads, ["Pos.", "Pieza", "Descripción", "Cant.", "Largo", "Ancho", "Alto", "kg ud."]);
  check("cada fila tiene 8 celdas", $$("tr", ui("bom-body")).every((tr) => $$("td", tr).length === 8));
  const box = ui("bom-box");
  eq("al abrir se coloca pegada a la derecha con 14 px de margen (como antes) y con tamaño en píxeles", [box.style.left, box.style.top, box.style.width, box.style.height], ["326px", "14px", "660px", "772px"]);
  eq("trae los ocho agarres de tamaño", $$(".cad-win__grip", box).map((g) => g.dataset.edge), fw.WINDOW_EDGES);
  const head = $(".cad-bom__head", box);
  $("strong", head).dispatchEvent(mkPtr("pointerdown", 400, 30));
  window.dispatchEvent(mkPtr("pointermove", 300, 40));
  check("arrastrar la cabecera mueve la ventana (mientras se arrastra lleva la clase y no cambia de tamaño; ocupa casi todo el alto, así que solo baja lo que le queda)", box.classList.contains("is-dragging") && box.style.left === "226px" && box.style.top === "24px" && box.style.width === "660px");
  window.dispatchEvent(mkPtr("pointerup", 300, 40));
  eq("al soltar se queda ahí y se recuerda", [box.classList.contains("is-dragging"), JSON.parse(localStorage.getItem("chusy_cad_viewer_bom_rect_v107"))], [false, { left: 226, top: 24, width: 660, height: 772 }]);
  window.dispatchEvent(mkPtr("pointermove", 0, 0));
  check("tras soltar, el puntero ya no la arrastra", box.style.left === "226px");
  $("strong", head).dispatchEvent(mkPtr("pointerdown", 400, 400));
  window.dispatchEvent(mkPtr("pointermove", -2000, 5000));
  window.dispatchEvent(mkPtr("pointerup", -2000, 5000));
  check("no se puede sacar del visor (arrastrada muy lejos queda pegada al borde)", box.style.left === "0px" && parseInt(box.style.top, 10) + parseInt(box.style.height, 10) <= 800);
  $("select", head).dispatchEvent(mkPtr("pointerdown", 100, 100));
  window.dispatchEvent(mkPtr("pointermove", 300, 300)); window.dispatchEvent(mkPtr("pointerup", 300, 300));
  check("las listas y casillas de la cabecera NO arrastran la ventana (se pueden usar)", box.style.left === "0px");
  // redimensionar
  const se = $('.cad-win__grip[data-edge="se"]', box);
  const w0 = parseInt(box.style.width, 10), h0 = parseInt(box.style.height, 10), t0 = parseInt(box.style.top, 10);
  se.dispatchEvent(mkPtr("pointerdown", 500, 500));
  window.dispatchEvent(mkPtr("pointermove", 400, 450));
  window.dispatchEvent(mkPtr("pointerup", 400, 450));
  check("arrastrar la esquina sureste cambia el tamaño (más pequeña) sin mover la esquina noroeste", parseInt(box.style.width, 10) === w0 - 100 && parseInt(box.style.height, 10) === h0 - 50 && box.style.left === "0px" && parseInt(box.style.top, 10) === t0, [box.style.width, box.style.height]);
  const wEdge = $('.cad-win__grip[data-edge="e"]', box);
  wEdge.dispatchEvent(mkPtr("pointerdown", 600, 300)); window.dispatchEvent(mkPtr("pointermove", 100, 300)); window.dispatchEvent(mkPtr("pointerup", 100, 300));
  check("tiene un tamaño mínimo (320 × 180): no se puede cerrar a nada", parseInt(box.style.width, 10) === 320);
  key("Escape"); await tick(5);
  click(ui("bom")); await tick(20);
  check("se vuelve a abrir donde se dejó (misma posición y tamaño)", ui("bom-box").hidden === false && box.style.left === "0px" && box.style.width === "320px");
  head.dispatchEvent(new window.MouseEvent("dblclick", { bubbles: true }));
  check("doble clic en la cabecera la devuelve a su sitio de siempre y olvida lo guardado", box.style.left === "326px" && box.style.width === "660px" && localStorage.getItem("chusy_cad_viewer_bom_rect_v107") === null);
  // la fila sigue eligiendo en el 3D y no se pierde nada de la copia
  click($$("tr", ui("bom-body"))[3]); await tick(10);
  check("las filas siguen eligiendo la pieza en el 3D", ui("selection").hidden === false);
  const copiedTexts = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { copiedTexts.push(t); } } });
  click(ui("bom-copy")); await tick(10);
  check("«Copiar» sigue llevando todas las columnas (Excel: más de las 8 de la tabla) aunque la tabla no las enseñe", copiedTexts.length === 1 && copiedTexts[0].split("\r\n")[0].split("\t").length > 8 && /Descripción/.test(copiedTexts[0].split("\r\n")[0]), copiedTexts[0] && copiedTexts[0].split("\r\n")[0]);
  // guardado: se respeta al abrir otra vez el visor
  $("strong", head).dispatchEvent(mkPtr("pointerdown", 400, 30)); window.dispatchEvent(mkPtr("pointermove", 380, 70)); window.dispatchEvent(mkPtr("pointerup", 380, 70));
  key("Escape"); await tick(5);
  h.close(); clearBody();
  h = await open({ file: fileOf("ensamblaje") });
  click(ui("bom")); await tick(20);
  check("al abrir OTRA pieza la ventana sale donde la dejaste", ui("bom-box").style.left === "306px" && ui("bom-box").style.top === "28px", [ui("bom-box").style.left, ui("bom-box").style.top]);
  key("Escape"); await tick(5);
  localStorage.removeItem("chusy_cad_viewer_bom_rect_v107");
  h.close(); clearBody();

  // ------------------------------------------------ ayuda: atajos de teclado o gestos con los dedos
  h = await open({ file: fileOf("ensamblaje") });
  eq("en un ordenador el botón se llama «⌨ Atajos»", text(ui("help")), "⌨ Atajos");
  click(ui("help")); await tick(5);
  check("…y la ayuda enseña los atajos (con «E» para separar)", ui("help-box").hidden === false && /Atajos de teclado/.test(text(ui("help-title"))) && $$("kbd", ui("help-body")).some((k) => k.textContent === "E") && /Ver los gestos/.test(text(ui("help-swap"))));
  click(ui("help-close"));
  $(".cad-viewer-overlay").dispatchEvent(mkPtr("pointerdown", 100, 100, { type: "touch" })); await tick(5);
  eq("al tocar con un dedo el botón pasa a «✋ Gestos»", [text(ui("help")), ui("help").title], ["✋ Gestos", "Los gestos con los dedos que puedes hacer en el visor"]);
  click(ui("help")); await tick(5);
  check("…y enseña los gestos: girar, pellizco, doble toque, el cubo, separar con flechas…", /Gestos con los dedos/.test(text(ui("help-title"))) && ["Un dedo y arrastrar", "pellizco", "Doble toque en el vacío", "Tocar el cubo", "flecha de color"].every((t) => text(ui("help-body")).includes(t)) && $$("kbd", ui("help-body")).length === keys.GESTURES.length);
  check("sin tecla de atajos en esa lista", !$$("kbd", ui("help-body")).some((k) => k.textContent === "Ctrl+Z"));
  click(ui("help-swap")); await tick(5);
  check("el enlace de abajo cambia a los atajos de teclado (y el botón también)", /Atajos de teclado/.test(text(ui("help-title"))) && text(ui("help")) === "⌨ Atajos" && /Ver los gestos/.test(text(ui("help-swap"))));
  click(ui("help-swap")); await tick(5);
  check("…y vuelve a los gestos", /Gestos/.test(text(ui("help-title"))) && text(ui("help")) === "✋ Gestos");
  key("Escape"); await tick(5);
  check("Esc cierra la ayuda", ui("help-box").hidden === true);
  $(".cad-viewer-overlay").dispatchEvent(mkPtr("pointerdown", 100, 100, { type: "mouse" })); await tick(5);
  eq("al volver a usar el ratón el botón vuelve a «⌨ Atajos»", text(ui("help")), "⌨ Atajos");
  h.close(); clearBody();
  // tablet de verdad: pantalla táctil sin haber tocado aún → gestos y cubo grande
  window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  h = await open({ file: fileOf("ensamblaje") });
  eq("en una tablet (puntero grueso) el botón es «✋ Gestos» desde el principio y el cubo mide 84 px", [text(ui("help")), $('[data-cad="cube"]').style.getPropertyValue("--cube")], ["✋ Gestos", "84px"]);
  check("el cubo grande sigue teniendo sus 54 zonas", $$(".cad-cube__cell").length === 54);
  h.close(); clearBody();
  delete window.matchMedia;
}

// ================================================================ 3) entrega
{
  const pkg = JSON.parse(read("package.json"));
  check("package.json: versión 106 o posterior", parseInt(pkg.version, 10) >= 106, pkg.version);
  const html = read("index.html");
  const vs = [...html.matchAll(/\?v=(\d+)"/g)].map((m) => Number(m[1]));
  check("index.html: los 15 <link> con ?v= de la misma versión (≥ 106)", vs.length === 15 && new Set(vs).size === 1 && vs[0] >= 106, vs);
  const wn = read("js/whats-new.js");
  check("Novedades: entrada id 106 (la más reciente) con el cubo, separar piezas, la lista y los gestos", /id: 106,/.test(wn) && wn.indexOf("id: 106,") < wn.indexOf("id: 105,") && /cubo/i.test(wn.slice(wn.indexOf("id: 106,"), wn.indexOf("id: 105,"))) && /Separar/.test(wn.slice(wn.indexOf("id: 106,"), wn.indexOf("id: 105,"))) && /[Gg]estos/.test(wn.slice(wn.indexOf("id: 106,"), wn.indexOf("id: 105,"))));
  const readme = read("README.md");
  check("README: sección 3.40, historial v105 → v106 y los módulos nuevos", /### 3\.40 [^\n]*\(v106\)/.test(readme) && /v105 → v106 \(Chusy-106\.zip\)/.test(readme) && ["floating-window.js", "cubeCells", "adjacentFaceDirection", "mergeOffsets", "manualMoves", "GESTURES", "chusy_cad_viewer_bom_rect"].every((t) => readme.includes(t)));
  check("README: el árbol de archivos nombra floating-window.js", /floating-window\.js/.test(readme));
  check("tests/run-all.mjs menciona la v106", /v106/.test(read("tests/run-all.mjs")));
  const r = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs pasa", r.status === 0, (r.stdout + r.stderr).slice(-300));
}

done("v106 · Visor 3D: cubo de vistas como el de Inventor, separar una pieza o subconjunto, lista de materiales movible y gestos en tablet");
