// v101 · Visor 3D: piezas transparentes, explosionado, elegir con un clic, sección mejorada (tapa, arrastre, por una cara), ortográfica, cubo de vistas, ratón 3D y táctil.
//  1) Lógica pura: sección v2, estado transparente, explosionado, SpaceMouse (informes, movimiento, WebHID simulado) y cubo de vistas.
//  2) Modelo (Three.js real): estados oculto/transparente (también en mallas fusionadas), explosionado, tapas, resaltado.
//  3) El visor entero con jsdom: panel de piezas, selección, explosionar, sección, proyección, cubo, ratón 3D y toques.
//  4) Entrega: ?v=101, package.json, Novedades, README y node scripts/check-integrity.mjs.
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
const nearArr = (a, b, e = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], e));
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get() { return 1000; } });
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 800; } });

const sec = await import("../js/cad-section.js");
const asm = await import("../js/cad-assembly.js");
const exp = await import("../js/cad-explode.js");
const sm = await import("../js/cad-spacemouse.js");
const cube = await import("../js/cad-cube.js");
const mdl = await import("../js/cad-model.js");
const cadv = await import("../js/cad-viewer.js");

let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`; ejecuta npm install)"); }

// ================================================================ 1) lógica pura
{
  // ---- sección generalizada
  const b = { min: [0, 10, -5], max: [100, 60, 5] };
  const p = sec.computeSectionPlane(b, { axis: "x", t: 0.25 });
  eq("(v98 intacto) plano X al 25 %", [p.axis, p.position, p.normal, p.constant, p.custom], ["x", 25, [-1, 0, 0], 25, false]);
  const diag = sec.computeSectionPlane(b, { vector: [1, 1, 0], t: 0 });
  check("por vector: el rango va de la esquina más baja a la más alta a lo largo del vector unitario y la normal es -vector", diag.custom && near(diag.min, (0 + 10) / Math.SQRT2) && near(diag.max, (100 + 60) / Math.SQRT2) && nearArr(diag.normal, [-Math.SQRT1_2, -Math.SQRT1_2, 0]) && diag.axis === "custom");
  const mid = sec.computeSectionPlane(b, { vector: [0, 0, 2], t: 0.5 });
  check("un vector no unitario se normaliza y vale como eje (Z con t = 0,5 → z = 0)", nearArr(mid.vector, [0, 0, 1]) && near(mid.position, 0));
  const fl = sec.computeSectionPlane(b, { vector: [0, 0, 1], t: 0.5, flip: true });
  check("invertir en un corte por vector conserva el otro lado", nearArr(fl.normal, [0, 0, 1]) && sec.isPointClipped(fl, [0, 0, -2]) && !sec.isPointClipped(fl, [0, 0, 2]));
  check("un vector nulo o con NaN cae al eje", sec.computeSectionPlane(b, { vector: [0, 0, 0], axis: "y" }).axis === "y" && sec.computeSectionPlane(b, { vector: [NaN, 1, 0] }).custom === false);
  eq("sectionTForPoint: el plano de la normal +Y por el punto y = 35 está al 50 %", sec.sectionTForPoint(b, [0, 1, 0], [3, 35, 3]), 0.5);
  eq("…y se acota a 0–1 si el punto queda fuera", [sec.sectionTForPoint(b, [0, 1, 0], [0, -99, 0]), sec.sectionTForPoint(b, [0, 1, 0], [0, 999, 0])], [0, 1]);
  check("texto de la posición de un corte por una cara", /^Cara = /.test(sec.formatSectionPosition(diag)));
  // arrastre
  eq("closestParamOnAxis: el parámetro es relativo al punto de la recta (mismo rayo, otro origen de la recta: se desplaza igual)", [sec.closestParamOnAxis([10, 0, 7], [-1, 0, 0], [0, 0, 3], [0, 0, 1]), sec.closestParamOnAxis([10, 0, 7], [-1, 0, 0], [0, 0, 0], [0, 0, 1])], [4, 7]);
  const ray = sec.closestParamOnAxis([10, 0, 7], [-1, 0, 0], [0, 0, 0], [0, 0, 1]);
  eq("closestParamOnAxis: un rayo horizontal a z = 7 que cruza la recta Z encuentra z = 7", ray, 7);
  eq("…y un rayo paralelo a la recta no tiene punto más cercano (null)", sec.closestParamOnAxis([1, 0, 0], [0, 0, 1], [0, 0, 0], [0, 0, 1]), null);
  // cuadro del plano
  const qx = sec.sectionQuad(b, sec.computeSectionPlane(b, { axis: "x", t: 0.5 }), 0.5);
  check("sectionQuad (eje X): el cuadro está en el plano (x = 50 − 0,5 hacia el lado visible), cubre Y y Z con 6 % de margen y u, v son Y y Z", nearArr(qx.u, [0, 1, 0]) && nearArr(qx.v, [0, 0, 1]) && near(qx.center[0], 49.5) && near(qx.width, 50 * 1.06) && near(qx.height, 10 * 1.06) && near(qx.center[1], 35) && near(qx.center[2], 0), qx);
  const qc = sec.sectionQuad(b, diag, 0);
  const dotv = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  check("sectionQuad (por vector): u y v son unitarios, perpendiculares entre sí y a la normal, y el centro está en el plano", near(dotv(qc.u, qc.u), 1) && near(dotv(qc.v, qc.v), 1) && near(dotv(qc.u, qc.v), 0) && near(dotv(qc.u, qc.normal), 0) && near(dotv(qc.v, qc.normal), 0) && near(dotv(qc.center, diag.vector), diag.position));
  void qc;

  // ---- piezas transparentes (puro)
  const root = { name: "", meshes: [], children: [{ name: "Conj", meshes: [], children: [{ name: "A", meshes: [0] }, { name: "B", meshes: [1] }, { name: "C", meshes: [2] }] }] };
  const tree = asm.buildAssemblyTree(root, { meshCount: 3 });
  const node = (n) => tree.nodes.find((x) => x.name === n);
  const none = { hidden: new Set(), ghost: new Set() };
  const g1 = asm.ghostToggled(node("A"), none);
  eq("transparentar una pieza", [[...g1.ghost], [...g1.hidden], asm.nodeGhost(node("A"), g1.ghost)], [[0], [], "all"]);
  eq("otra vez la deja opaca", [...asm.ghostToggled(node("A"), g1).ghost], []);
  const h1 = asm.hideToggled(node("A"), g1);
  eq("ocultar una transparente la saca de transparentes (oculto manda)", [[...h1.hidden], [...h1.ghost]], [[0], []]);
  const g2 = asm.ghostToggled(node("A"), h1);
  eq("transparentar una oculta la muestra y la pone transparente", [[...g2.hidden], [...g2.ghost]], [[], [0]]);
  const iso = asm.isolatedState(tree, node("B"), "ghost");
  eq("«solo esta» deja el resto transparente (u oculto)", [[...iso.ghost].sort(), [...iso.hidden], [...asm.isolatedState(tree, node("B"), "hidden").hidden].sort()], [[0, 2], [], [0, 2]]);
  check("isIsolated reconoce el aislamiento para que «◎» lo deshaga", asm.isIsolated(tree, node("B"), iso, "ghost") && !asm.isIsolated(tree, node("B"), none, "ghost") && !asm.isIsolated(tree, node("B"), iso, "hidden"));
  eq("nodeGhost del conjunto: «some» con una sola transparente", asm.nodeGhost(node("Conj"), g1.ghost), "some");

  // ---- explosionado (puro)
  const centers = new Map([[0, [10, 0, 0]], [1, [-10, 0, 0]], [2, [0, 0, 0]], [3, [0, 20, 0]]]);
  const off = exp.computeExplodeOffsets([{ meshes: [0] }, { meshes: [1] }, { meshes: [2] }, { meshes: [3, 9] }], centers, [0, 0, 0], 1, 1.5);
  eq("explosionado: cada pieza se aleja del centro (1,5 × su distancia), la del centro no se mueve y una malla sin centro se ignora", [off.get(0), off.get(1), off.has(2), off.get(3), off.has(9)], [[15, 0, 0], [-15, 0, 0], false, [0, 30, 0], false]);
  eq("con factor 0 no hay desplazamientos", exp.computeExplodeOffsets([{ meshes: [0] }], centers, [0, 0, 0], 0).size, 0);
  eq("un grupo con varios cuerpos se mueve entero con el centro medio", exp.computeExplodeOffsets([{ meshes: [0, 1] }, { meshes: [3] }], centers, [0, 0, 0], 1, 1).has(0), false);
  eq("explodeFactor: 0–100 → 0–1 y se acota", [exp.explodeFactor(0), exp.explodeFactor(50), exp.explodeFactor(300), exp.explodeFactor("x")], [0, 0.5, 1, 0]);

  // ---- SpaceMouse (puro)
  const dv = (...vals) => { const d = new DataView(new ArrayBuffer(vals.length * 2)); vals.forEach((v, i) => d.setInt16(i * 2, v, true)); return d; };
  const st = sm.createSpaceMouseState();
  check("informe 1 de 6 bytes = traslación; informe 2 = giro; los 12 bytes juntos valen para los seis ejes", sm.applySpaceMouseReport(st, 1, dv(100, -200, 300)) && st.tx === 100 && st.ty === -200 && st.tz === 300 && sm.applySpaceMouseReport(st, 2, dv(5, 6, 7)) && st.rx === 5 && st.rz === 7 && sm.applySpaceMouseReport(st, 1, dv(1, 2, 3, 4, 5, 6)) && st.rz === 6 && st.tx === 1);
  check("informe 3 = botones, y basura o muy corto se ignora", sm.applySpaceMouseReport(st, 3, new DataView(new Uint8Array([5, 0]).buffer)) === false && st.buttons === 5 && sm.applySpaceMouseReport(st, 1, dv(1)) === false && sm.applySpaceMouseReport(st, 9, dv(1, 2, 3)) === false && sm.applySpaceMouseReport(st, 1, null) === false);
  const calm = sm.createSpaceMouseState(); calm.tx = 10; calm.rz = -8;
  eq("zona muerta: un temblor casi nulo no mueve nada", sm.spaceMouseMotion(calm), null);
  const push = sm.createSpaceMouseState(); push.tx = 350; push.ty = -350; push.tz = 175; push.rx = 350; push.rz = -350;
  const m1 = sm.spaceMouseMotion(push);
  check("movimiento a tope = ±1 y la mitad de recorrido es mucho menos que la mitad (respuesta suave)", near(m1.panX, 1) && near(m1.zoom, 1) && Math.abs(m1.panY) > 0 && Math.abs(m1.panY) < 0.4 && near(m1.pitch, 1) && near(m1.yaw, 1), m1);
  const m2 = sm.spaceMouseMotion(push, { zoom: true, pitch: true, yaw: true, pan: true });
  check("«invertir» cambia el signo de cada grupo de ejes", near(m2.zoom, -1) && near(m2.pitch, -1) && near(m2.yaw, -1) && near(m2.panX, -1));
  if (THREE) {
    const mk = () => { const c = new THREE.PerspectiveCamera(40, 1.5, 0.1, 1000); c.position.set(100, 80, 100); c.up.set(0, 1, 0); const t = new THREE.Vector3(0, 0, 0); c.lookAt(t); c.updateMatrixWorld(true); return { c, t }; };
    let { c, t } = mk();
    const d0 = c.position.distanceTo(t), pos0 = c.position.clone();
    check("orbitar con el ratón 3D gira la cámara alrededor del objetivo sin cambiar la distancia", sm.navigateWithSpaceMouse(THREE, c, t, { panX: 0, panY: 0, zoom: 0, pitch: 0, yaw: 1 }, 0.05) && !c.position.equals(pos0) && near(c.position.distanceTo(t), d0, 1e-6));
    ({ c, t } = mk());
    const d1 = c.position.distanceTo(t);
    sm.navigateWithSpaceMouse(THREE, c, t, { panX: 0, panY: 0, zoom: 1, pitch: 0, yaw: 0 }, 0.05);
    check("acercar reduce la distancia y alejar la aumenta", c.position.distanceTo(t) < d1);
    ({ c, t } = mk());
    const t0 = t.clone();
    sm.navigateWithSpaceMouse(THREE, c, t, { panX: 1, panY: 0, zoom: 0, pitch: 0, yaw: 0 }, 0.05);
    check("desplazar mueve el objetivo y la cámara a la vez, en el plano de la pantalla (sin cambiar la distancia)", !t.equals(t0) && near(c.position.distanceTo(t), d1, 1e-6) && near(t.clone().sub(t0).dot(c.getWorldDirection(new THREE.Vector3())), 0, 1e-6));
    ({ c, t } = mk());
    for (let i = 0; i < 400; i++) sm.navigateWithSpaceMouse(THREE, c, t, { panX: 0, panY: 0, zoom: 0, pitch: 1, yaw: 0 }, 0.05);
    check("el giro vertical no pasa de los polos (la cámara no se da la vuelta)", Math.abs(c.position.clone().sub(t).normalize().y) < 1);
    const oc = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 1000); oc.position.set(100, 100, 100); oc.lookAt(0, 0, 0); oc.updateMatrixWorld(true);
    const ot = new THREE.Vector3();
    sm.navigateWithSpaceMouse(THREE, oc, ot, { panX: 0, panY: 0, zoom: 1, pitch: 0, yaw: 0 }, 0.05);
    check("en una cámara ortográfica acercar cambia el zoom (no la distancia)", oc.zoom > 1);
    check("sin movimiento no hace nada", sm.navigateWithSpaceMouse(THREE, c, t, null, 0.05) === false && sm.navigateWithSpaceMouse(THREE, c, t, { panX: 1 }, 0) === false);
  }
  // WebHID simulado
  const fakeDevice = (vendorId = 0x256f, productId = 0xc62e) => { const ls = {}; return { vendorId, productId, opened: false, ls, open: async function () { this.opened = true; }, close: async function () { this.opened = false; }, addEventListener(t, f) { ls[t] = f; }, removeEventListener(t) { delete ls[t]; } }; };
  const status = [];
  const dev = fakeDevice();
  const hid = { getDevices: async () => [dev], requestDevice: async () => [dev], addEventListener() {}, removeEventListener() {} };
  const conn = await sm.connectSpaceMouse({ hid, onStatus: (t) => status.push(t) });
  check("connectSpaceMouse: abre el dispositivo ya autorizado y entrega el estado que se actualiza con los informes", !!conn && dev.opened && (dev.ls.inputreport({ reportId: 1, data: dv(11, 22, 33) }), conn.state.tx === 11 && conn.state.tz === 33));
  await conn.close();
  check("…y close() lo cierra y deja el estado a cero", !dev.opened && conn.closed && conn.state.tx === 0 && dev.ls.inputreport === undefined);
  const noDev = await sm.connectSpaceMouse({ hid: { getDevices: async () => [], requestDevice: async () => [fakeDevice(0x1234)] }, request: true, onStatus: (t) => status.push(t) });
  eq("sin ratón 3D (o con otro dispositivo) devuelve null y avisa solo si se pidió", [noDev, /No se eligió/.test(status[status.length - 1])], [null, true]);
  const busy = fakeDevice(); busy.open = async () => { throw new Error("busy"); };
  const bc = await sm.connectSpaceMouse({ hid: { getDevices: async () => [busy], addEventListener() {} }, onStatus: (t) => status.push(t) });
  check("si el controlador de 3Dconnexion lo tiene ocupado avisa con el motivo y no revienta", bc === null && /3DxWare/.test(status[status.length - 1]));
  eq("sin WebHID (Firefox, Safari) avisa", [await sm.connectSpaceMouse({ hid: null, onStatus: (t) => status.push(t) }), /Chrome o Edge/.test(status[status.length - 1])], [null, true]);

  // ---- cubo de vistas
  const mmul = (a, c) => { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) for (let j = 0; j < 4; j++) o[k * 4 + r] += a[j * 4 + r] * c[k * 4 + j]; return o; };
  const parseM = (str) => str.replace(/matrix3d\(|\)/g, "").split(",").map(Number);
  const faceVisible = (camM, faceM) => { const m = mmul(camM, faceM); const x = [m[0], m[1], m[2]], y = [m[4], m[5], m[6]]; return x[0] * y[1] - x[1] * y[0] > 0.05; }; // (z de x × y > 0: la cara mira a quien la ve)
  if (THREE) {
    for (const up of ["y", "z"]) {
      const faces = cube.cubeFaces(up);
      eq(`cubo (eje ${up}): seis caras con sus vistas y textos`, faces.map((f) => `${f.view}:${f.label}`), ["front:Frontal", "back:Trasera", "top:Planta", "bottom:Inferior", "side:Derecha", "left:Izquierda"]);
      const camFor = (name) => {
        const d = cadv.cadViewDirection(name, up), upv = cadv.cadUpVector(up);
        const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 100); cam.up.set(...upv); cam.position.set(d[0] * 10, d[1] * 10, d[2] * 10);
        if (name === "top" || name === "bottom") { const fr = cadv.cadViewDirection("front", up); cam.position.x += fr[0] * 1e-3; cam.position.y += fr[1] * 1e-3; cam.position.z += fr[2] * 1e-3; }
        cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true);
        return parseM(cube.cubeCameraTransform(cam.matrixWorld.clone().invert().elements));
      };
      const okViews = faces.every((f) => { const cm = camFor(f.view); const vis = faces.filter((g) => faceVisible(cm, parseM(g.transform))).map((g) => g.view); return vis.length === 1 && vis[0] === f.view; });
      check(`cubo (eje ${up}): mirando desde cada una de las seis vistas se ve de frente SOLO su cara`, okViews);
      const iso = (() => { const d = cadv.cadViewDirection("iso", up); const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 100); cam.up.set(...cadv.cadUpVector(up)); cam.position.set(d[0] * 10, d[1] * 10, d[2] * 10); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true); return parseM(cube.cubeCameraTransform(cam.matrixWorld.clone().invert().elements)); })();
      eq(`cubo (eje ${up}): en la vista isométrica se ven tres caras (frontal, derecha y planta)`, faces.filter((g) => faceVisible(iso, parseM(g.transform))).map((g) => g.view).sort(), ["front", "side", "top"]);
    }
    check("cadViewDirection: trasera, inferior e izquierda son las opuestas de frontal, planta y perfil", [["back", "front"], ["bottom", "top"], ["left", "side"]].every(([a, c]) => cadv.cadViewDirection(a, "y").every((v, i) => near(v, -cadv.cadViewDirection(c, "y")[i]))));
  }
}

// ================================================================ 2) modelo (Three.js real)
if (THREE && occt) {
  const ens = occt.ReadStepFile(new Uint8Array(readBin("tests/fixtures/ensamblaje.step")), null);
  const summaries = mdl.summarizeMeshes(ens);
  const plain = mdl.buildCadModel(THREE, ens);
  const ctx = plain._ctx;

  // ---- transparentes
  mdl.setCadMeshStates(plain, { ghost: new Set([4, 9]), hidden: new Set([9, 20]) });
  eq("oculto manda sobre transparente: 9 queda oculta, 4 transparente, 20 oculta", [[...plain.ghost].sort(), [...plain.hidden].sort((a, b) => a - b)], [[4], [9, 20]]);
  check("una pieza transparente se dibuja con el material translúcido (y sus aristas con las suyas), la oculta no se ve y el resto sigue normal", plain.parts[4].mesh.material === ctx.ghostMaterial && plain.parts[4].edges.material === ctx.ghostLineMaterial && plain.parts[4].mesh.visible && plain.parts[9].mesh.visible === false && plain.parts[0].mesh.material === ctx.material);
  check("el material translúcido: transparente, sin escribir profundidad, a doble cara y con la opacidad de serie", ctx.ghostMaterial.transparent && ctx.ghostMaterial.depthWrite === false && ctx.ghostMaterial.side === THREE.DoubleSide && near(ctx.ghostMaterial.opacity, mdl.GHOST_OPACITY));
  mdl.setCadGhostOpacity(plain, 0.4);
  check("setCadGhostOpacity cambia la opacidad (acotada entre 0,02 y 1)", near(ctx.ghostMaterial.opacity, 0.4) && (mdl.setCadGhostOpacity(plain, 9), near(ctx.ghostMaterial.opacity, 1)) && (mdl.setCadGhostOpacity(plain, 0), near(ctx.ghostMaterial.opacity, 0.02)));
  const hitOn = (partIdx, mesh) => ({ object: { userData: { partIndex: partIdx } }, faceIndex: 0, __m: mesh });
  check("los rayos ATRAVIESAN las piezas transparentes (y las ocultas): no se pueden medir ni elegir", mdl.isCadHitHidden(plain, hitOn(4)) === true && mdl.isCadHitHidden(plain, hitOn(9)) === true && mdl.isCadHitHidden(plain, hitOn(0)) === false && mdl.isCadMeshHidden(plain, 4) === true && mdl.isCadMeshHidden(plain, 0) === false);
  mdl.applyCadColorMode(plain, "parts");
  check("el material translúcido sigue al principal (colores por vértice)", ctx.ghostMaterial.vertexColors === true && ctx.ghostMaterial.color.getHex() === 0xffffff);
  mdl.applyCadColorMode(plain, "gray");
  check("…y al volver a gris", ctx.ghostMaterial.vertexColors === false);
  mdl.setCadMeshStates(plain, { ghost: new Set(), hidden: new Set() });
  check("todo normal otra vez", plain.parts.every((p) => p.mesh.visible && p.mesh.material === ctx.material && p.edges.material === ctx.edgeMaterial));
  mdl.setCadMeshesHidden(plain, new Set([1]));
  eq("(v98) setCadMeshesHidden sigue valiendo y no toca lo transparente", [plain.parts[1].mesh.visible, plain.ghost.size], [false, 0]);
  mdl.setCadMeshStates(plain, { hidden: new Set(), ghost: new Set() });

  // ---- mallas fusionadas con tres estados
  const heavyOpts = { chunkAbove: 100, chunkMeshes: 10, chunkTriangles: 700, simplifyAbove: 1e9 };
  const heavy = mdl.buildCadModel(THREE, ens, { plan: mdl.planCadBuild(summaries, heavyOpts) });
  const hctx = heavy._ctx;
  const chunk = heavy.parts.find((p) => p.sources.length >= 4);
  const ids = chunk.sources.map((x) => x.mesh);
  mdl.setCadMeshStates(heavy, { hidden: new Set([ids[0]]), ghost: new Set([ids[2]]) });
  const gs = chunk.geometry.groups;
  check("trozo fusionado con una oculta y una transparente: tres materiales y grupos que cubren todo el índice", Array.isArray(chunk.mesh.material) && chunk.mesh.material.length === 3 && gs.reduce((n, g) => n + g.count, 0) === chunk.geometry.index.count && gs.some((g) => g.materialIndex === 1) && gs.some((g) => g.materialIndex === 2) && gs.some((g) => g.materialIndex === 0), gs);
  check("…el tramo transparente tiene los triángulos de esa malla y las aristas igual", gs.filter((g) => g.materialIndex === 2).reduce((n, g) => n + g.count, 0) === chunk.sources[2].triN * 3 && chunk.edges.geometry.groups.filter((g) => g.materialIndex === 2).reduce((n, g) => n + g.count, 0) === chunk.sources[2].edgeN);
  chunk.mesh.userData.partIndex = heavy.parts.indexOf(chunk);
  check("los impactos en la oculta y en la transparente se descartan y en otra no", mdl.isCadHitHidden(heavy, { object: chunk.mesh, faceIndex: chunk.sources[0].tri0 }) && mdl.isCadHitHidden(heavy, { object: chunk.mesh, faceIndex: chunk.sources[2].tri0 }) && !mdl.isCadHitHidden(heavy, { object: chunk.mesh, faceIndex: chunk.sources[1].tri0 }));
  mdl.setCadMeshStates(heavy, { hidden: new Set(), ghost: new Set(ids) });
  check("un trozo entero transparente usa el material translúcido sin grupos", chunk.mesh.material === hctx.ghostMaterial && chunk.geometry.groups.length === 0);
  mdl.setCadMeshStates(heavy, { hidden: new Set(), ghost: new Set() });
  check("y vuelve a la normalidad", chunk.mesh.material === hctx.material && chunk.geometry.groups.length === 0);

  // ---- explosionado
  const centers = mdl.cadSourceCenters(plain);
  eq("cadSourceCenters: un centro por malla", centers.size, 62);
  const sum0 = summaries.find((x) => x.index === 3);
  check("…y es el de su caja envolvente", nearArr(centers.get(3), [0, 1, 2].map((a) => (sum0.min[a] + sum0.max[a]) / 2), 1e-3));
  const posBefore = Float32Array.from(plain.parts[3].geometry.getAttribute("position").array);
  const edgeBefore = Float32Array.from(plain.parts[3].edges.geometry.getAttribute("position").array);
  mdl.setCadExplode(plain, new Map([[3, [100, 0, 0]]]));
  const posAfter = plain.parts[3].geometry.getAttribute("position").array;
  const edgeAfter = plain.parts[3].edges.geometry.getAttribute("position").array;
  check("explosionar mueve TODOS los vértices y las aristas de esa pieza, y solo esa", posAfter.every((v, i) => near(v, posBefore[i] + (i % 3 === 0 ? 100 : 0), 1e-4)) && edgeAfter.every((v, i) => near(v, edgeBefore[i] + (i % 3 === 0 ? 100 : 0), 1e-4)) && plain.exploded === true && plain.parts[3].mesh.frustumCulled === false && plain.parts[4].mesh.frustumCulled === true);
  plain.parts[3].geometry.computeBoundingSphere();
  mdl.setCadExplode(plain, new Map([[3, [50, 20, 0]]]));
  check("cambiar el desplazamiento parte siempre de las posiciones originales (no acumula) y recalcula las cajas", near(plain.parts[3].geometry.getAttribute("position").array[0], posBefore[0] + 50, 1e-4) && plain.parts[3].geometry.boundingSphere === null);
  mdl.setCadExplode(plain, null);
  check("volver a 0 deja el modelo EXACTAMENTE como estaba y quita la marca de explosionado", plain.parts[3].geometry.getAttribute("position").array.every((v, i) => v === posBefore[i]) && plain.parts[3].edges.geometry.getAttribute("position").array.every((v, i) => v === edgeBefore[i]) && plain.exploded === false && plain.parts[3].mesh.frustumCulled === true);
  // en una malla fusionada solo se mueven los vértices de esa fuente
  const target = chunk.sources[1];
  const before = Float32Array.from(chunk.geometry.getAttribute("position").array);
  mdl.setCadExplode(heavy, new Map([[target.mesh, [0, 0, 77]]]));
  const after = chunk.geometry.getAttribute("position").array;
  let movedOk = true, restOk = true;
  for (let v = 0; v < before.length / 3; v++) { const inSrc = v >= target.v0 && v < target.v0 + target.vN; if (inSrc && !near(after[3 * v + 2], before[3 * v + 2] + 77, 1e-4)) movedOk = false; if (!inSrc && after[3 * v + 2] !== before[3 * v + 2]) restOk = false; }
  check("en un trozo fusionado se mueven solo los vértices de esa pieza (v0…v0+vN) y las aristas de su tramo", movedOk && restOk && target.vN > 0 && chunk.edges.geometry.getAttribute("position").array.slice(3 * target.edge0, 3 * (target.edge0 + target.edgeN)).every((v, i) => i % 3 !== 2 || near(v, chunk.baseEdge[3 * target.edge0 + i] + 77, 1e-4)));
  mdl.setCadExplode(heavy, null);

  // ---- caja y resaltado de una pieza
  const bb = mdl.cadMeshesBounds(plain, new Set([3]));
  check("cadMeshesBounds: la caja de una pieza coincide con la del STEP", nearArr(bb.min, sum0.min, 1e-3) && nearArr(bb.max, sum0.max, 1e-3) && nearArr(bb.size, [0, 1, 2].map((a) => sum0.max[a] - sum0.min[a]), 1e-3));
  eq("…y de nada es null", mdl.cadMeshesBounds(plain, new Set([999])), null);
  const hl = mdl.createCadPartHighlight(THREE, plain, new Set([3, 4]), 0x1c7ed6);
  check("el resaltado de dos piezas tiene los triángulos de las dos, es translúcido y está marcado", hl.geometry.index.count === (plain.parts[3].sources[0].triN + plain.parts[4].sources[0].triN) * 3 && hl.material.transparent && hl.userData.isHighlight === true);
  const hlHeavy = mdl.createCadPartHighlight(THREE, heavy, new Set([ids[1]]), 0x1c7ed6);
  check("…también cuando la pieza vive dentro de un trozo fusionado (solo sus triángulos)", hlHeavy.geometry.index.count === chunk.sources[1].triN * 3 && [...hlHeavy.geometry.index.array].every((i) => i < hlHeavy.geometry.getAttribute("position").count));
  eq("sin piezas no hay resaltado", mdl.createCadPartHighlight(THREE, plain, new Set([999]), 0), null);

  // ---- tapas de la sección
  mdl.setCadSectionCaps(plain, true);
  const part = plain.parts[2];
  check("tapas: cada pieza lleva dos mallas hijas que comparten su buffer y solo escriben en el stencil (sin color ni profundidad)", part.capBack && part.capFront && part.capBack.geometry === part.geometry && part.capBack.material.colorWrite === false && part.capBack.material.depthWrite === false && part.capBack.material.stencilWrite === true && part.capBack.material.side === THREE.BackSide && part.capFront.material.side === THREE.FrontSide && part.capBack.material.stencilZPass === THREE.IncrementWrapStencilOp && part.capFront.material.stencilZPass === THREE.DecrementWrapStencilOp && part.capBack.renderOrder === 1);
  check("…y no son objetivo de los rayos (no están en las piezas del modelo)", plain.parts.every((p) => p.capBack !== p.mesh) && plain.capsOn === true);
  mdl.setCadMeshStates(plain, { hidden: new Set([2]), ghost: new Set([5]) });
  check("las tapas siguen el estado de su pieza: oculta o transparente → sin tapa, normal → con tapa", plain.parts[2].mesh.visible === false && plain.parts[5].capBack.visible === false && plain.parts[6].capBack.visible === true);
  mdl.setCadMeshStates(plain, { hidden: new Set(), ghost: new Set() });
  mdl.setCadSectionCaps(plain, false);
  check("quitar las tapas las apaga (se conservan para volver a usarlas)", plain.parts.every((p) => p.capBack.visible === false) && plain.capsOn === false);
  mdl.setCadSectionCaps(heavy, true);
  mdl.setCadMeshStates(heavy, { hidden: new Set([ids[0]]), ghost: new Set() });
  check("en un trozo fusionado la tapa usa los mismos grupos (la pieza oculta no tiene tapa)", Array.isArray(chunk.capBack.material) && chunk.capBack.material[0].side === THREE.BackSide && chunk.capBack.material[1] === hctx.hiddenMaterial && chunk.capBack.geometry.groups.length === chunk.geometry.groups.length);
  mdl.setCadSectionCaps(heavy, false);
}

// ================================================================ 3) el visor entero (jsdom)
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
  class StubControls {
    constructor(camera) { this.object = camera; this.target = new THREE.Vector3(); this.enabled = true; }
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
  const last = () => renderers[renderers.length - 1];
  const mkPtr = (type, x, y, o = {}) => { const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type === "pointermove" ? 0 : 1, ...o.init }); Object.defineProperty(ev, "pointerType", { value: o.type || "mouse" }); Object.defineProperty(ev, "pointerId", { value: o.id ?? 1 }); return ev; };
  const tap = (x, y, o = {}) => { canvas().dispatchEvent(mkPtr("pointerdown", x, y, o)); canvas().dispatchEvent(mkPtr("pointerup", x, y, o)); };
  const screenOf = (v) => { lastCamera.updateMatrixWorld(true); const p = new THREE.Vector3(v.x, v.y, v.z).project(lastCamera); return [((p.x + 1) / 2) * 1000, ((1 - p.y) / 2) * 800]; };
  const open = async (fx, deps = {}) => { const h = viewer.openCadViewerModal({ file: fileOf(fx), deps: { loadEngine, cacheStore: null, ...deps } }); await h.ready; await tick(80); return h; };
  const rows = () => $$(".cad-part", ui("parts-tree"));
  const leafRows = () => rows().filter((r) => r.classList.contains("cad-part--part"));
  const meshes = () => modelGroup().children;
  const KEYS = ["chusy_cad_viewer_projection", "chusy_cad_viewer_mouse3d", "chusy_cad_viewer_mouse3d_invert"];
  KEYS.forEach((k) => localStorage.removeItem(k));

  // ------------------------------------------------ ensamblaje: transparentes, selección, explosionado
  let h = await open("ensamblaje");
  const ghostBtn = (i) => leafRows()[i].querySelector(".cad-part__ghost");
  click(ghostBtn(0)); await tick(10);
  check("el botón «◌» de una pieza la pone transparente: material translúcido, fila marcada y el resumen lo cuenta", meshes()[0].material.transparent === true && leafRows()[0].dataset.ghost === "all" && /61 de 62 piezas a la vista|62 de 62 piezas a la vista · 1 transparentes/.test(ui("parts-summary").textContent) && /1 transparentes/.test(ui("parts-summary").textContent), ui("parts-summary").textContent);
  click(ghostBtn(0)); await tick(10);
  check("otra vez la deja opaca", meshes()[0].material.transparent !== true && leafRows()[0].dataset.ghost === "none");
  click(leafRows()[1].querySelector(".cad-part__solo")); await tick(10);
  check("«◎» deja el resto transparente (por defecto): 61 transparentes y la pieza normal", meshes().filter((m) => m.material.transparent === true).length === 61 && meshes()[1].material.transparent !== true && /61 transparentes/.test(ui("parts-summary").textContent));
  click(ui("parts-undo")); await tick(10);
  check("↩ Deshacer devuelve las piezas a opacas", meshes().every((m) => m.material.transparent !== true));
  ui("solo-others").value = "hidden";
  click(leafRows()[1].querySelector(".cad-part__solo")); await tick(10);
  check("con «el resto: oculto» el aislamiento oculta en vez de transparentar", meshes().filter((m) => m.visible).length === 1);
  click(ui("show-all-toolbar")); await tick(10);
  ui("ghost-opacity").value = "40"; ui("ghost-opacity").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(5);
  check("el deslizador «Transparencia» cambia la opacidad de las piezas transparentes y su texto", near(meshes()[0].material.opacity, 1) && /40 %/.test(ui("ghost-readout").textContent));
  click(ghostBtn(2)); await tick(10);
  check("…y de la pieza transparente (40 %)", near(meshes()[2].material.opacity, 0.4));
  click(ui("show-all-toolbar")); await tick(10);
  check("«Mostrar todo» quita también lo transparente", meshes().every((m) => m.visible && m.material.transparent !== true) && !/transparentes/.test(ui("parts-summary").textContent));

  // elegir con un clic
  const mid = [500, 400];
  tap(...mid); await tick(20);
  check("un clic en el 3D (modo navegación) elige la pieza: aparece su ficha con el nombre y las medidas, se resalta en azul y su fila queda marcada", ui("selection").hidden === false && /^Pieza \d+$/.test(ui("selection-name").textContent) && /\d.* × .* × /.test(ui("selection-dims").textContent) && lastScene.children.some((c) => c.userData && c.userData.isHighlight) && $(".cad-part.is-selected", ui("parts-tree")), [ui("selection-name").textContent, ui("selection-dims").textContent]);
  const chosen = ui("selection-name").textContent;
  tap(...mid); await tick(20);
  check("otro clic en la misma pieza quita la selección y su resaltado", ui("selection").hidden === true && !lastScene.children.some((c) => c.userData && c.userData.isHighlight));
  tap(...mid); await tick(20);
  tap(5, 5); await tick(20);
  check("un clic en el vacío también la quita", ui("selection").hidden === true);
  tap(...mid); await tick(20);
  click(ui("sel-ghost")); await tick(10);
  check("desde la ficha: «Transparente» pone la elegida transparente y el botón pasa a «Opaca»", meshes().filter((m) => m.material.transparent === true).length === 1 && /Opaca/.test(ui("sel-ghost").textContent));
  click(ui("sel-ghost")); await tick(10);
  click(ui("sel-hide")); await tick(10);
  check("«Ocultar» de la ficha oculta la pieza y la selección desaparece (ya no hay nada que resaltar)", meshes().filter((m) => !m.visible).length === 1 && ui("selection").hidden === true);
  click(ui("show-all-toolbar")); await tick(10);
  ui("solo-others").value = "ghost";
  tap(...mid); await tick(20);
  click(ui("sel-solo")); await tick(10);
  check("«Solo esta» de la ficha deja el resto transparente", meshes().filter((m) => m.material.transparent === true).length === 61);
  click(ui("show-all-toolbar")); await tick(10);
  click(ui("sel-close")); await tick(5);
  const aRow = leafRows()[7];
  click(aRow.querySelector(".cad-part__name")); await tick(10);
  check("el nombre de una pieza del árbol la elige (ficha y resaltado) y otro clic la quita", ui("selection").hidden === false && ui("selection-name").textContent === aRow.querySelector(".cad-part__name").textContent && (click(leafRows()[7].querySelector(".cad-part__name")), await tick(10), ui("selection").hidden === true));
  void chosen;
  // el nombre al pasar el ratón
  canvas().dispatchEvent(mkPtr("pointermove", mid[0], mid[1], { init: { buttons: 0 } }));
  check("el nombre no sale al instante (no se lanzan rayos mientras el ratón se mueve)", ui("tip").hidden === true);
  await tick(260);
  check("con el ratón quieto un instante sale el nombre de la pieza junto al puntero", ui("tip").hidden === false && /^Pieza \d+$/.test(ui("tip").textContent));
  canvas().dispatchEvent(mkPtr("pointerdown", mid[0], mid[1]));
  check("al pulsar se oculta", ui("tip").hidden === true);
  canvas().dispatchEvent(mkPtr("pointerup", mid[0], mid[1]));
  click(ui("sel-close"));

  // explosionar
  const posOf = (i) => Float32Array.from(meshes()[i].geometry.getAttribute("position").array);
  const p0 = posOf(3);
  ui("explode").value = "50"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("«Explosionar» al 50 % mueve las piezas (las que no están en el centro) y lo dice", /50 %/.test(ui("explode-readout").textContent) && posOf(3).some((v, i) => Math.abs(v - p0[i]) > 1e-3) && meshes()[3].frustumCulled === false);
  const spread50 = (() => { const c = new THREE.Box3().setFromObject(modelGroup()); return c.getSize(new THREE.Vector3()).length(); })();
  ui("explode").value = "100"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  const spread100 = new THREE.Box3().setFromObject(modelGroup()).getSize(new THREE.Vector3()).length();
  ui("explode").value = "0"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("al 100 % el conjunto ocupa más que al 50 %, y al 0 % todo vuelve EXACTAMENTE a su sitio", spread100 > spread50 && posOf(3).every((v, i) => v === p0[i]) && meshes()[3].frustumCulled === true);
  tap(...mid);
  click($('[data-mode="point-to-point"]')); tap(...mid); await tick(20);
  check("(preparación) hay una medida en marcha", $$(".cad-viewer-marker").length === 1);
  ui("explode").value = "30"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true })); await tick(10);
  check("al empezar a explosionar se quitan las medidas hechas (ya no valen) y se avisa", $$(".cad-viewer-marker").length === 0 && /Se quitaron las medidas al explosionar/.test(ui("hint").textContent));
  ui("explode").value = "0"; ui("explode").dispatchEvent(new window.Event("input", { bubbles: true }));
  h.close(); clearBody();

  // ------------------------------------------------ sección: tapa, bolita de arrastre y corte por una cara
  h = await open("placa-100x50x3");
  click(ui("section-toggle")); await tick(20);
  const helper = () => lastScene.children.find((c) => c.userData && c.userData.sectionHelper);
  const caps = () => meshes().flatMap((m) => m.children.filter((c) => c.userData && c.userData.isCap));
  check("sección con TAPA de serie: las piezas llevan sus mallas de stencil visibles, el cuadro de tapa y la bolita", caps().length === 2 * meshes().length && caps().every((c) => c.visible) && helper().children[0].children.some((c) => c.userData.isCap) && helper().children.some((c) => c.userData.sectionHandle) && ui("section-cap").getAttribute("aria-pressed") === "true");
  const capQuad = helper().children[0].children.find((c) => c.userData.isCap);
  check("el cuadro de la tapa se pinta solo donde el stencil ≠ 0, tras las mallas de stencil, y limpia el stencil al terminar", capQuad.material.stencilFunc === THREE.NotEqualStencilFunc && capQuad.renderOrder > caps()[0].renderOrder && typeof capQuad.onAfterRender === "function" && capQuad.material.stencilZPass === THREE.ReplaceStencilOp);
  click(ui("section-cap")); await tick(10);
  check("«◼ Tapa» la quita (sin cuadro de tapa ni stencil) y la vuelve a poner", caps().every((c) => !c.visible) && !helper().children[0].children.some((c) => c.userData.isCap) && (click(ui("section-cap")), await tick(10), caps().every((c) => c.visible) && helper().children[0].children.some((c) => c.userData.isCap)));
  check("el cuadro del plano se queda un pelo hacia el lado visible (para que el corte no lo recorte): a la mitad de la placa (x = 0) su centro está en x < 0 (se conserva lo de x menor)", (() => { const pos = new THREE.Vector3().setFromMatrixPosition(helper().children[0].matrix); return pos.x < 0 && pos.x > -1; })());

  // arrastrar la bolita
  const handle = () => helper().children.find((c) => c.userData.sectionHandle);
  const hp = handle().position;
  const [hx, hy] = screenOf(hp);
  const tBefore = ui("section-readout").textContent;
  canvas().dispatchEvent(mkPtr("pointermove", hx, hy, { init: { buttons: 0 } }));
  check("el cursor cambia a «mover» sobre la bolita", canvas().style.cursor === "move");
  let reachedCanvas = false;
  const spy = () => { reachedCanvas = true; };
  canvas().addEventListener("pointerdown", spy);
  canvas().dispatchEvent(mkPtr("pointerdown", hx, hy));
  canvas().removeEventListener("pointerdown", spy);
  check("agarrar la bolita: el pulsado NO llega al lienzo (ni al giro de la cámara ni a los clics de medir) y el cursor pasa a «agarrando»", reachedCanvas === false && canvas().style.cursor === "grabbing");
  const axisDir = new THREE.Vector3(1, 0, 0); // eje X del corte
  const [tx, ty] = screenOf(new THREE.Vector3(hp.x + 20, hp.y, hp.z));
  window.dispatchEvent(mkPtr("pointermove", tx, ty));
  await tick(5);
  window.dispatchEvent(mkPtr("pointerup", tx, ty));
  check("arrastrarla a lo largo del eje mueve el plano (la lectura cambia) y al soltar se vuelve a poder girar", ui("section-readout").textContent !== tBefore && /^X = /.test(ui("section-readout").textContent), [tBefore, ui("section-readout").textContent]);
  void axisDir;
  // corte por una cara plana
  click(ui("section-face")); await tick(10);
  check("«🎯 Por una cara» es un modo (activo) con su ayuda", ui("section-face").classList.contains("is-active") && /Corte por una cara/.test(ui("hint").textContent));
  tap(540, 400); await tick(30);
  check("clic en una cara plana: el corte pasa a ser por esa cara (lectura «Cara = …», ningún eje marcado, plano oblicuo o alineado con la normal de la cara) y el modo termina", /^Cara = /.test(ui("section-readout").textContent) && $$('[data-axis].is-active').length === 0 && !ui("section-face").classList.contains("is-active") && last().clippingPlanes.length === 1 && Math.abs(Math.hypot(...last().clippingPlanes[0].normal.toArray()) - 1) < 1e-6, [ui("section-readout").textContent, ui("hint").textContent]);
  click($('[data-axis="y"]')); await tick(10);
  check("elegir un eje (X / Y / Z) vuelve al corte recto", /^Y = /.test(ui("section-readout").textContent) && $('[data-axis="y"]').classList.contains("is-active"));
  click(ui("section-close")); await tick(10);
  check("quitar la sección quita también las tapas y la bolita", caps().every((c) => !c.visible) && !helper() && last().clippingPlanes.length === 0);
  h.close(); clearBody();

  // ------------------------------------------------ proyección ortográfica, cubo de vistas
  h = await open("placa-100x50x3");
  check("de serie perspectiva", lastCamera.isPerspectiveCamera === true && /Perspectiva/.test(ui("projection").textContent));
  const posP = lastCamera.position.clone();
  click(ui("projection")); await tick(20);
  check("«◇ Perspectiva» → ortográfica: nueva cámara ortográfica en la misma posición y mirando al mismo sitio, botón activo y se recuerda", lastCamera.isOrthographicCamera === true && lastCamera.position.distanceTo(posP) < 1e-6 && /Ortográfica/.test(ui("projection").textContent) && ui("projection").getAttribute("aria-pressed") === "true" && localStorage.getItem("chusy_cad_viewer_projection") === "ortho");
  check("la luz sigue pegada a la cámara nueva", lastCamera.children.some((c) => c.isDirectionalLight));
  const frustumH = lastCamera.top - lastCamera.bottom;
  const dTarget = posP.distanceTo(new THREE.Vector3(0, 0, 0));
  check("la vista ortográfica abarca lo mismo que se veía en el punto mirado (alto = 2·distancia·tan(fov/2) de la perspectiva anterior)", near(frustumH, 2 * dTarget * Math.tan((40 * Math.PI) / 360), 1e-3 * frustumH), [frustumH, dTarget]);
  click($('[data-mode="point-to-point"]')); tap(540, 400); await tick(20);
  check("medir en ortográfica funciona (se pone el punto A)", $$(".cad-viewer-marker").length === 1, ui("hint").textContent);
  click(ui("clear"));
  click($('[data-mode="point-to-point"]'));
  click($('[data-view="front"]')); await tick(10);
  check("las vistas rápidas funcionan en ortográfica (la cámara se recoloca y el tamaño de vista se ajusta)", lastCamera.isOrthographicCamera && lastCamera.zoom === 1 && lastCamera.far > lastCamera.near);
  h.close(); clearBody();
  // ⌀ Diámetro en ortográfica (los radios de tolerancia salen de los píxeles, no del campo de visión)
  localStorage.setItem("chusy_cad_viewer_projection", "ortho");
  h = await open("placa-agujeros");
  ui("up-axis").value = "z"; ui("up-axis").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(20);
  click($('[data-view="top"]')); await tick(20);
  click($('[data-mode="diameter"]'));
  const rimPx2 = screenOf(new THREE.Vector3(36, 30, 10));
  const c2 = screenOf(new THREE.Vector3(30, 30, 10));
  const nn = [rimPx2[0] - c2[0], rimPx2[1] - c2[1]]; const nl = Math.hypot(...nn);
  tap(rimPx2[0] + (nn[0] / nl) * 6, rimPx2[1] + (nn[1] / nl) * 6); await tick(40);
  check("en ortográfica, un clic a 6 px del borde de un agujero mide su diámetro (⌀ 12)", lastCamera.isOrthographicCamera && $$(".cad-viewer-measure").length === 1 && /⌀ 12\.00 mm/.test($$(".cad-viewer-measure")[0].textContent), $$(".cad-viewer-measure").map((m) => m.textContent));
  ui("up-axis").value = "y"; ui("up-axis").dispatchEvent(new window.Event("change", { bubbles: true })); // (la elección se recuerda: se deja como estaba)
  h.close(); clearBody();
  localStorage.removeItem("chusy_cad_viewer_projection");
  h = await open("placa-100x50x3");
  click(ui("projection")); await tick(10);
  h.close(); clearBody();
  h = await open("placa-100x50x3");
  check("la proyección elegida se recuerda al abrir otra pieza", lastCamera.isOrthographicCamera === true && /Ortográfica/.test(ui("projection").textContent));
  click(ui("projection")); await tick(10);
  check("y se vuelve a perspectiva", lastCamera.isPerspectiveCamera === true && localStorage.getItem("chusy_cad_viewer_projection") === "persp");
  // cubo
  const faces = $$(".cad-cube__face");
  eq("el cubo de vistas tiene sus seis caras con texto", faces.map((f) => f.textContent), ["Frontal", "Trasera", "Planta", "Inferior", "Derecha", "Izquierda"]);
  await tick(30);
  const tr0 = ui("cube-scene").style.transform;
  check("el cubo gira con la cámara: tiene su matrix3d y cambia al cambiar de vista", /^matrix3d\(/.test(tr0));
  click($('.cad-cube__face[data-cube-view="top"]')); await tick(30);
  const dTop = lastCamera.position.clone().sub(new THREE.Vector3(0, 0, 0)).normalize();
  check("pulsar una cara va a esa vista (Planta: la cámara mira desde arriba) y el cubo se vuelve a orientar", Math.abs(dTop.y) > 0.99 && ui("cube-scene").style.transform !== tr0, dTop.toArray());
  click($('.cad-cube__face[data-cube-view="left"]')); await tick(30);
  check("…y a las vistas nuevas (Izquierda: desde -X)", lastCamera.position.x < -1 && Math.abs(lastCamera.position.y) < 1e-2 + Math.abs(lastCamera.position.x) * 0.01);
  ui("up-axis").value = "z"; ui("up-axis").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(30);
  eq("al cambiar el eje vertical se rehace el cubo (seis caras de nuevo)", $$(".cad-cube__face").length, 6);
  ui("up-axis").value = "y"; ui("up-axis").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(10);
  h.close(); clearBody();

  // ------------------------------------------------ ratón 3D (WebHID simulado)
  const dv = (...vals) => { const d = new DataView(new ArrayBuffer(vals.length * 2)); vals.forEach((v, i) => d.setInt16(i * 2, v, true)); return d; };
  const dev = { vendorId: 0x256f, productId: 0xc62e, opened: false, ls: {}, async open() { this.opened = true; }, async close() { this.opened = false; }, addEventListener(t, f) { this.ls[t] = f; }, removeEventListener(t) { delete this.ls[t]; } };
  const hidCalls = [];
  const hid = { getDevices: async () => (dev.authorized ? [dev] : []), requestDevice: async () => { hidCalls.push("request"); dev.authorized = true; return [dev]; }, addEventListener() {}, removeEventListener() {} };
  h = await open("placa-100x50x3");
  check("sin WebHID el botón del ratón 3D no se ofrece", ui("spacemouse").hidden === true);
  h.close(); clearBody();
  const navs = [...new Set([globalThis.navigator, window.navigator].filter(Boolean))];
  navs.forEach((n) => Object.defineProperty(n, "hid", { value: hid, configurable: true }));
  h = await open("placa-100x50x3");
  check("con WebHID (Chrome, Edge) aparece «🖲 Ratón 3D» y todavía no se ha pedido nada", ui("spacemouse").hidden === false && hidCalls.length === 0 && ui("spacemouse-config").hidden === true);
  click(ui("spacemouse")); await tick(30);
  check("al pulsarlo pide el dispositivo (con el gesto del usuario), lo abre y marca el botón", hidCalls.join() === "request" && dev.opened && ui("spacemouse").getAttribute("aria-pressed") === "true" && /✓/.test(ui("spacemouse").textContent) && ui("spacemouse-config").hidden === false && localStorage.getItem("chusy_cad_viewer_mouse3d") === "1");
  const camBefore = lastCamera.position.clone();
  dev.ls.inputreport({ reportId: 2, data: dv(0, 0, 300) }); // girar a un lado
  await tick(120);
  check("mover el ratón 3D mueve la cámara (gira alrededor del objetivo)", !lastCamera.position.equals(camBefore));
  dev.ls.inputreport({ reportId: 2, data: dv(0, 0, 0) });
  await tick(40);
  const stillPos = lastCamera.position.clone();
  await tick(60);
  check("al soltarlo la cámara se queda quieta", lastCamera.position.distanceTo(stillPos) < 1e-9);
  click(ui("spacemouse-config")); await tick(5);
  const zoomBox = $('[data-invert="zoom"]');
  zoomBox.checked = true; zoomBox.dispatchEvent(new window.Event("change", { bubbles: true }));
  check("⚙ abre los ajustes de inversión y se recuerdan", ui("mouse3d").hidden === false && JSON.parse(localStorage.getItem("chusy_cad_viewer_mouse3d_invert")).zoom === true);
  click(ui("spacemouse")); await tick(20);
  check("pulsar otra vez lo desconecta y lo olvida (no se reconectará solo)", !dev.opened && ui("spacemouse").getAttribute("aria-pressed") === "false" && localStorage.getItem("chusy_cad_viewer_mouse3d") === null && ui("mouse3d").hidden === true);
  click(ui("spacemouse")); await tick(30);
  h.close(); clearBody();
  await tick(20);
  check("cerrar el visor cierra el dispositivo", !dev.opened);
  h = await open("placa-100x50x3");
  await tick(30);
  check("si ya estaba autorizado y conectado la última vez, se reconecta solo al abrir (sin volver a pedir permiso)", dev.opened && hidCalls.length === 1 && ui("spacemouse").getAttribute("aria-pressed") === "true", hidCalls);
  h.close(); clearBody();
  navs.forEach((n) => { delete n.hid; });

  // ------------------------------------------------ táctil
  h = await open("ensamblaje");
  const T = { type: "touch" };
  tap(...mid, { ...T, id: 5 }); await tick(20);
  check("tocar una pieza la elige (igual que el clic)", ui("selection").hidden === false);
  tap(5, 5, { ...T, id: 5 }); await tick(20);
  check("tocar el vacío la quita", ui("selection").hidden === true);
  // un movimiento pequeño del dedo sigue siendo un toque; uno grande es un arrastre (girar)
  canvas().dispatchEvent(mkPtr("pointerdown", mid[0], mid[1], { ...T, id: 6 }));
  canvas().dispatchEvent(mkPtr("pointerup", mid[0] + 9, mid[1] + 3, { ...T, id: 6 }));
  await tick(20);
  check("el dedo se mueve hasta ~12 px y aún cuenta como toque (el ratón solo 5 px)", ui("selection").hidden === false);
  tap(5, 5, { ...T, id: 6 }); await tick(10);
  canvas().dispatchEvent(mkPtr("pointerdown", mid[0], mid[1], { ...T, id: 7 }));
  canvas().dispatchEvent(mkPtr("pointerup", mid[0] + 40, mid[1], { ...T, id: 7 }));
  await tick(20);
  check("un arrastre del dedo (gira la cámara) no elige nada", ui("selection").hidden === true);
  // dos dedos = gesto, no toque
  canvas().dispatchEvent(mkPtr("pointerdown", mid[0], mid[1], { ...T, id: 8 }));
  canvas().dispatchEvent(mkPtr("pointerdown", mid[0] + 60, mid[1], { ...T, id: 9 }));
  canvas().dispatchEvent(mkPtr("pointerup", mid[0], mid[1], { ...T, id: 8 }));
  canvas().dispatchEvent(mkPtr("pointerup", mid[0] + 60, mid[1], { ...T, id: 9 }));
  await tick(20);
  check("dos dedos a la vez (acercar/desplazar) no cuentan como toque aunque terminen donde empezaron", ui("selection").hidden === true);
  tap(...mid, { ...T, id: 10 }); await tick(20);
  check("y después un toque suelto vuelve a funcionar", ui("selection").hidden === false);
  tap(5, 5, { ...T, id: 10 }); await tick(10);
  // doble toque en el vacío = ajustar vista
  lastCamera.position.multiplyScalar(2.5); lastCamera.updateMatrixWorld(true);
  const farDist = lastCamera.position.length();
  tap(8, 8, { ...T, id: 11 }); tap(10, 9, { ...T, id: 12 }); await tick(40);
  check("doble toque en el vacío ajusta la vista (la cámara vuelve a encuadrar el modelo)", lastCamera.position.length() < farDist * 0.8, [farDist, lastCamera.position.length()]);
  check("la ayuda de la barra habla de dedos cuando se usa el táctil", /dedo/.test(ui("hint").textContent), ui("hint").textContent);
  // medir con el dedo
  click($('[data-mode="point-to-point"]')); await tick(5);
  tap(...mid, { ...T, id: 14 }); await tick(20);
  check("medir con el dedo: un toque pone el punto A", $$(".cad-viewer-marker").length === 1);
  h.close(); clearBody();
  check("el visor tiene el toque pensado en el CSS: botones grandes con puntero táctil, sin selección ni menú al mantener pulsado", /@media \(pointer: coarse\)/.test(read("css/07-modals.css")) && /min-height: 40px/.test(read("css/07-modals.css")) && /-webkit-touch-callout: none/.test(read("css/07-modals.css")) && /touch-action: none/.test(read("css/07-modals.css")));
}

// ================================================================ 4) entrega
{
  const idx = read("index.html");
  const linkVersions = [...idx.matchAll(/css\/[\w-]+\.css\?v=(\d+)/g)].map((x) => Number(x[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 101; la entrega actual la fija el último test de versión)", [new Set(linkVersions).size, linkVersions.length, linkVersions[0] >= 101], [1, 15, true]);
  check("package.json y package-lock.json: versión ≥ 101 y la misma", parseInt(JSON.parse(read("package.json")).version, 10) >= 101 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version);
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 101);
  const text = JSON.stringify(r || {}).toLowerCase();
  check("Novedades: la 101 existe y habla de transparencia, explosionado, sección, ortográfica, cubo, ratón 3D y táctil", !!r && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && ["transparent", "explosion", "sección", "ortográfica", "cubo", "3d", "táctil"].every((w) => text.includes(w)) && r.items.every((t) => t.length > 20), text.length);
  const readme = read("README.md");
  check("README: sección 3.34, historial v100 → v101 y los módulos nuevos", /### 3\.34 [^\n]*\(v101\)/.test(readme) && /v100 → v101 \(Chusy-101\.zip\)/.test(readme) && ["cad-explode.js", "cad-spacemouse.js", "cad-cube.js", "setCadMeshStates", "setCadSectionCaps", "setCadExplode"].every((w) => readme.includes(w)));
  check("sin firestore.rules nuevas: la v101 no las toca", !/v101/.test(read("firestore.rules")));
  check("tests/run-all.mjs menciona la v101", /v101/.test(read("tests/run-all.mjs")));
  const integ = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs: integridad correcta", integ.status === 0 && /OK: integridad correcta/.test(integ.stdout), integ.stdout + integ.stderr);
}

done("v101 · Visor 3D: transparencia, explosionado, selección, sección mejorada, ortográfica, cubo, ratón 3D y táctil");
