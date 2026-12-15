// v102 (1/2) · Lógica pura del visor: cierre por memoria en tablets, peso y volumen, lista de piezas, captura, atajos, buscador, aristas y oclusión ambiental.
import fs from "node:fs";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom } from "./support/dom.mjs";

setupDom();
const readBin = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url));
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;
const nearArr = (a, b, e = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], e));

const eng = await import("../js/cad-engine.js");
const guard = await import("../js/cad-crash-guard.js");
const mass = await import("../js/cad-mass.js");
const bom = await import("../js/cad-bom.js");
const cap = await import("../js/cad-capture.js");
const keys = await import("../js/cad-shortcuts.js");
const asm = await import("../js/cad-assembly.js");
const mdl = await import("../js/cad-model.js");
const ao = await import("../js/cad-ao.js");

let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`)"); }

// ================================================================ cierre por memoria (iPad / tablets)
{
  const ipad = { userAgent: "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15", platform: "iPad", maxTouchPoints: 5 };
  const ipadDesktop = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 5 };
  const mac = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0 };
  const win = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126", platform: "Win32", maxTouchPoints: 0 };
  const android = { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/126 Safari/537.36", platform: "Linux armv81", maxTouchPoints: 5 };
  const f = eng.isMemoryConstrainedDevice;
  eq("se detectan iPad, iPadOS con Safari de escritorio y Android; no un Mac ni un Windows normales", [f(ipad), f(ipadDesktop), f(android), f(mac), f(win)], [true, true, true, false, false]);
  eq("…y un equipo con ≤ 4 GB (deviceMemory) también cuenta como justo de memoria; sin navigator, no", [f({ ...win, deviceMemory: 4 }), f({ ...win, deviceMemory: 8 }), f(null)], [true, false, false]);
  const MB = 1024 * 1024;
  const T = (mb, c) => eng.tessellationFor(mb * MB, { constrained: c });
  eq("ordenador (sin cambios respecto a la v94): <3 MB normal, ≥3 medio, ≥10 simplificado", [T(1, false), T(3, false), T(9, false), T(10, false), T(40, false)], ["normal", "medium", "medium", "fast", "fast"]);
  eq("tablet: umbrales más bajos y un cuarto nivel «ultra» desde 12 MB", [T(1, true), T(1.5, true), T(3, true), T(4, true), T(11, true), T(12, true), T(80, true)], ["normal", "medium", "medium", "fast", "fast", "ultra", "ultra"]);
  eq("la escalera de teselados va de fino a grueso y coarserTessellation sube un peldaño (null en el último o si no existe)", [eng.CAD_TESSELLATION_LADDER, eng.coarserTessellation("normal"), eng.coarserTessellation("medium"), eng.coarserTessellation("fast"), eng.coarserTessellation("ultra"), eng.coarserTessellation("rojo")], [["normal", "medium", "fast", "ultra"], "medium", "fast", "ultra", null, null]);
  const pf = eng.tessellationParams("fast"), pu = eng.tessellationParams("ultra");
  check("«ultra» es más grueso que «simplificado» (más desviación lineal y angular: menos triángulos y menos memoria)", pu.linearDeflection > pf.linearDeflection && pu.angularDeflection > pf.angularDeflection, [pf, pu]);
  check("el teselado normal sigue siendo el de serie de occt-import-js (sin parámetros)", eng.tessellationParams("normal") === null);

  const mem = () => { const d = {}; return { d, setItem: (k, v) => { d[k] = String(v); }, getItem: (k) => (k in d ? d[k] : null), removeItem: (k) => { delete d[k]; } }; };
  const st = mem();
  const id = guard.readingId("Ens.STEP", 12345);
  eq("readingId: nombre en minúsculas + tamaño", id, "ens.step|12345");
  eq("sin marca no hay lectura interrumpida", guard.interruptedReading(st, id), null);
  guard.markReading(st, id, "fast", 1000);
  eq("una marca de la MISMA pieza es una lectura interrumpida (con el teselado que se intentaba)", [guard.interruptedReading(st, id, 2000).tess, guard.interruptedReading(st, id, 2000).id], ["fast", id]);
  eq("una marca de OTRA pieza no cuenta", guard.interruptedReading(st, guard.readingId("otra.step", 1), 2000), null);
  eq("una marca de hace más de un día no cuenta", guard.interruptedReading(st, id, 1000 + guard.CAD_READING_MAX_AGE_MS + 1), null);
  guard.clearReading(st);
  eq("al terminar la lectura se quita la marca", guard.interruptedReading(st, id, 2000), null);
  st.setItem(guard.CAD_READING_KEY, "{no es json");
  eq("una marca corrupta se ignora sin fallar", guard.interruptedReading(st, id), null);
  check("sin almacenamiento (null) no revienta", (() => { try { guard.markReading(null, id, "fast"); guard.clearReading(null); return guard.interruptedReading(null, id) === null; } catch (e) { return false; } })());
}

// ================================================================ aristas (v102: sin Map)
if (THREE && occt) {
  const base = occt.ReadStepFile(new Uint8Array(readBin("tests/fixtures/ensamblaje.step")), null);
  const oldEdges = (positions, index, faces) => {
    const verts = positions.length / 3; const count = new Map(); const ends = [];
    faces.forEach((f) => { const tris = f.triangles; for (let i = 0; i < tris.length; i++) { const t = tris[i]; const a = index[3 * t], b = index[3 * t + 1], c = index[3 * t + 2]; for (let e = 0; e < 3; e++) { const u = e === 0 ? a : e === 1 ? b : c; const w = e === 0 ? b : e === 1 ? c : a; const key = u < w ? u * verts + w : w * verts + u; const prev = count.get(key); count.set(key, prev === undefined ? 1 : prev + 1); if (prev === undefined) ends.push(u, w); } } });
    const out = []; for (let k = 0; k < ends.length; k += 2) { const u = ends[k], w = ends[k + 1]; if (count.get(u < w ? u * verts + w : w * verts + u) !== 1) continue; out.push(positions[3 * u], positions[3 * u + 1], positions[3 * u + 2], positions[3 * w], positions[3 * w + 1], positions[3 * w + 2]); }
    return new Float32Array(out);
  };
  const setOf = (arr) => { const s = new Set(); for (let i = 0; i < arr.length; i += 6) { const a = Array.from(arr.slice(i, i + 3)).join(","), b = Array.from(arr.slice(i + 3, i + 6)).join(","); s.add(a < b ? `${a}|${b}` : `${b}|${a}`); } return s; };
  let same = 0, total = 0;
  for (const m of base.meshes) {
    const faces = (m.brep_faces || []).map((f) => ({ triangles: Array.from({ length: f.last - f.first + 1 }, (_, i) => f.first + i) }));
    const o = setOf(oldEdges(m.attributes.position.array, m.index.array, faces)), n = setOf(mdl.boundaryEdgePositions(m.attributes.position.array, m.index.array, faces));
    total++; if (o.size === n.size && [...o].every((x) => n.has(x))) same++;
  }
  eq("las aristas de contorno de la v102 (ordenando claves) son EXACTAMENTE las del algoritmo con Map en las 62 mallas del ensamblaje", [same, total], [62, 62]);
  eq("sin caras no hay aristas", mdl.boundaryEdgePositions(new Float32Array(9), new Uint32Array([0, 1, 2]), []).length, 0);
  const one = mdl.boundaryEdgePositions(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]), [{ triangles: [0] }]);
  eq("un triángulo suelto tiene sus 3 aristas de contorno", one.length / 6, 3);
}

// ================================================================ masa, volumen y centro de gravedad
{
  const cube = (s, flip) => { const p = new Float32Array([0, 0, 0, s, 0, 0, s, s, 0, 0, s, 0, 0, 0, s, s, 0, s, s, s, s, 0, s, s]); const t = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7]; if (flip) for (let i = 0; i < t.length; i += 3) { const x = t[i + 1]; t[i + 1] = t[i + 2]; t[i + 2] = x; } return { p, i: new Uint32Array(t) }; };
  const c = cube(10, false);
  const m = mass.meshProperties(c.p, c.i, 0, 12);
  check("meshProperties de un cubo de 10: volumen 1000, superficie 600 y centro (5, 5, 5)", near(m.volume, 1000, 1e-3) && near(m.area, 600, 1e-3) && nearArr(m.center, [5, 5, 5], 1e-4), m);
  const mf = mass.meshProperties(cube(10, true).p, cube(10, true).i, 0, 12);
  check("con la malla orientada hacia dentro el volumen sale negativo (quien llama toma el valor absoluto) y el centro es el mismo", near(mf.volume, -1000, 1e-3) && nearArr(mf.center, [5, 5, 5], 1e-4));
  const far = new Float32Array(c.p.length); for (let k = 0; k < far.length; k++) far[k] = c.p[k] + (k % 3 === 0 ? 5e6 : 0);
  check("lejos del origen no pierde precisión (punto de referencia en la propia malla): cubo desplazado 5 000 000 mm sigue valiendo 1000", near(mass.meshProperties(far, c.i, 0, 12).volume, 1000, 0.5));
  eq("sin triángulos: volumen 0 y sin centro", [mass.meshProperties(c.p, c.i, 0, 0).volume, mass.meshProperties(c.p, c.i, 0, 0).center], [0, null]);
  const comb = mass.combineProperties([{ volume: 1000, area: 600, center: [0, 0, 0] }, { volume: 3000, area: 100, center: [4, 0, 0] }, { volume: -5, center: null }, null]);
  check("combineProperties: suma volúmenes y áreas y pondera el centro por el volumen (las negativas o vacías no cuentan)", comb.volume === 4000 && comb.area === 700 && nearArr(comb.center, [3, 0, 0]) && comb.used === 2);
  check("isReliable: sólido razonable sí; volumen mayor que su caja, casi nulo o negativo no", mass.isReliable({ volume: 1000 }, [10, 10, 10]) && !mass.isReliable({ volume: 1500 }, [10, 10, 10]) && !mass.isReliable({ volume: 0.0001 }, [10, 10, 10]) && !mass.isReliable({ volume: -3 }, [10, 10, 10]) && !mass.isReliable({ volume: 5 }, [0, 4, 4]));
  check("materiales: acero 7,85 · aluminio 2,7 · «otro» usa la densidad escrita (y rechaza una no válida)", mass.materialDensity("steel") === 7.85 && mass.materialDensity("aluminium") === 2.7 && mass.materialDensity("custom", 3.3) === 3.3 && mass.materialDensity("custom", -1) === null && mass.materialDensity("nada") === null);
  check("massKg: 24 000 mm³ de acero = 0,188 kg", near(mass.massKg(24000, 7.85), 0.1884, 1e-4) && mass.massKg(NaN, 7.85) === null && mass.massKg(1000, null) === null);
  eq("fmtNum: coma decimal y miles con punto", [mass.fmtNum(1234.567, 2), mass.fmtNum(0.5, 3), mass.fmtNum(NaN)], ["1234,57", "0,500", "—"]);
}
if (THREE && occt) {
  const rd = (f) => occt.ReadStepFile(new Uint8Array(readBin(`tests/fixtures/${f}.step`)), null);
  const caja = mdl.buildCadModel(THREE, rd("caja-20x30x40"));
  const mc = mdl.cadMassOf(caja, new Set([0]));
  check("cadMassOf de una caja STEP de 20×30×40: volumen 24 000, superficie 5 200 y centro de gravedad en el centro", near(mc.volume, 24000, 0.01) && near(mc.area, 5200, 0.01) && nearArr(mc.center, [0, 0, 0], 1e-3) && mc.perMesh.get(0).reliable && mc.perMesh.get(0).flipped === false && nearArr(mc.perMesh.get(0).size, [20, 30, 40], 1e-3), mc);
  const holes = mdl.cadMassOf(mdl.buildCadModel(THREE, rd("placa-agujeros")), new Set([0]));
  check("una placa con agujeros pesa menos que la placa llena (60 000) y su centro se desplaza hacia el lado sin agujeros", holes.volume < 60000 && holes.volume > 55000 && holes.center[2] > 4.9 && holes.center[2] < 5.1, [holes.volume, holes.center]);
  const ens = rd("ensamblaje"); const em = mdl.buildCadModel(THREE, ens);
  const all = new Set(ens.meshes.map((_, i) => i));
  const mt = mdl.cadMassOf(em, all);
  const sum = [...mt.perMesh.values()].reduce((n, p) => n + p.volume, 0);
  check("cadMassOf del ensamblaje: 62 piezas con volumen fiable, total = suma de las piezas y centro de gravedad dentro de la caja del conjunto", mt.used === 62 && mt.unreliable.length === 0 && near(mt.volume, sum, 1e-3) && mt.center.every((v, i) => v >= em.bounds.min[i] - 1e-6 && v <= em.bounds.max[i] + 1e-6));
  const cached = em.parts[0].sources[0].mass;
  mdl.cadMassOf(em, all);
  check("el cálculo se guarda en cada fuente (no se repite)", em.parts[0].sources[0].mass === cached);
  mdl.setCadExplode(em, new Map([[0, [500, 0, 0]]]));
  eq("explosionado: el volumen y el centro se calculan con las posiciones en su sitio", mdl.cadMassOf(em, new Set([0])).perMesh.get(0).center, cached.center);
  mdl.setCadExplode(em, null);
  // una superficie abierta (un triángulo) no es un sólido
  const open = mdl.buildCadModel(THREE, { success: true, meshes: [{ name: "hoja", attributes: { position: { array: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]) } }, index: { array: new Uint32Array([0, 1, 2]) }, brep_faces: [] }] });
  const mo = mdl.cadMassOf(open, new Set([0]));
  check("una superficie suelta sale «no fiable» y no suma", mo.unreliable.length === 1 && mo.used === 0 && mo.volume === 0);
}

// ================================================================ lista de piezas
{
  const root = { name: "", meshes: [], children: [{ name: "Conj", meshes: [], children: [
    { name: "Tornillo M8:1", meshes: [0] }, { name: "Tornillo M8:2", meshes: [1] }, { name: "Tornillo M8:3", meshes: [2] },
    { name: "Placa; base", meshes: [3] }, { name: "Eje", meshes: [4] }, { name: "Eje largo", meshes: [5] },
  ] }] };
  const tree = asm.buildAssemblyTree(root, { meshCount: 6 });
  const info = { 0: { size: [8, 8, 30], volume: 1500, reliable: true }, 1: { size: [30, 8, 8.04], volume: 1500, reliable: true }, 2: { size: [8, 8, 40], volume: 2000, reliable: true }, 3: { size: [100, 50, 3], volume: 14700, reliable: true }, 4: { size: [20, 20, 90], volume: 28000, reliable: true }, 5: { size: [20, 20, 190], volume: 60000, reliable: false } };
  const getInfo = (n) => info[n.meshes[0]];
  const rows = bom.buildBomRows(tree, getInfo, { density: 7.85 });
  const find = (name) => rows.filter((r) => r.name === name);
  eq("los tornillos iguales (misma caja, aunque el orden de las medidas cambie y haya 0,04 mm de diferencia) se agrupan en una línea de 2 y el distinto va aparte", [find("Tornillo M8").map((r) => r.qty).sort(), find("Tornillo M8").length], [[1, 2], 2]);
  const t2 = find("Tornillo M8").find((r) => r.qty === 2);
  check("las medidas salen ordenadas (largo ≥ ancho ≥ alto) y el peso unitario es volumen × densidad", nearArr(t2.dims, [30, 8, 8]) && near(t2.unitKg, (1500 / 1e6) * 7.85, 1e-9) && near(t2.totalKg, 2 * t2.unitKg, 1e-9) && near(t2.volumeCm3, 1.5));
  const big = find("Eje largo")[0];
  check("una pieza sin volumen fiable no da peso (ni volumen) y la lista lo sabe", big.unitKg === null && big.volumeCm3 === null && big.reliable === false);
  eq("numeración correlativa y orden por nombre", rows.map((r) => r.n), rows.map((_, i) => i + 1));
  const tot = bom.bomTotals(rows);
  check("totales: líneas, piezas y kg (incompleto si alguna no tiene peso)", tot.lines === rows.length && tot.pieces === 6 && tot.incomplete === true && tot.kg > 0);
  eq("«solo las visibles» deja fuera las ocultas", bom.buildBomRows(tree, getInfo, { onlyVisible: true, isHidden: (m) => m === 3 || m === 0, density: 7.85 }).map((r) => r.name).includes("Placa; base"), false);
  const text = bom.bomToText(rows, { sep: ";", withWeight: true });
  const lines = text.split("\r\n");
  check("CSV para Excel en español: cabecera, separador «;», decimales con coma y el nombre con «;» entre comillas", lines[0] === "Nº;Pieza;Descripción;Cantidad;Largo (mm);Ancho (mm);Alto (mm);Volumen (cm³);Peso unitario (kg);Peso total (kg)" && lines.some((l) => l.includes('"Placa; base"')) && lines.includes("4;Tornillo M8;;1;40,0;8,0;8,0;2,00;0,016;0,016") && lines.includes("5;Tornillo M8;;2;30,0;8,0;8,0;1,50;0,012;0,024"), lines);
  check("sin densidad, la lista no lleva columnas de peso", bom.bomToText(rows, { sep: "\t", withWeight: false }).split("\r\n")[0] === "Nº\tPieza\tDescripción\tCantidad\tLargo (mm)\tAncho (mm)\tAlto (mm)");
  eq("buildBomRows ignora las piezas sin información", bom.buildBomRows(tree, () => null).length, 0);
}

// ================================================================ captura
{
  const calls = [];
  const ctx = { font: "", fillStyle: "", textBaseline: "", drawImage: (...a) => calls.push(["drawImage", a.length]), fillRect: (...a) => calls.push(["fillRect", ctx.fillStyle, ...a]), fillText: (t, x, y) => calls.push(["fillText", t, x, y]), measureText: (t) => ({ width: t.length * 7 }) };
  const out = { width: 0, height: 0, getContext: () => ctx };
  const source = { width: 800, height: 600 };
  const canvas = cap.composeCapture(source, { labels: [{ x: 100, y: 80, lines: ["⌀ 12,00 mm"], kind: "label" }, { x: 300, y: 200, lines: ["1"], kind: "pin" }, { x: 5, y: 5, lines: [] }], caption: "pieza.step · 10/12/2026", ratio: 2, createCanvas: () => out });
  check("composeCapture: lienzo del tamaño del 3D más un pie, el 3D dibujado primero, las etiquetas (a escala del lienzo) y el pie con su texto", canvas === out && out.width === 800 && out.height === 600 + 52 && calls[0][0] === "drawImage" && calls.some((c) => c[0] === "fillText" && c[1] === "⌀ 12,00 mm") && calls.some((c) => c[0] === "fillText" && c[1] === "pieza.step · 10/12/2026" && c[3] > 600) && !calls.some((c) => c[0] === "fillText" && c[1] === ""), calls.filter((c) => c[0] === "fillText"));
  const rects = calls.filter((c) => c[0] === "fillRect");
  check("los marcadores de nota se pintan en naranja y las cotas en oscuro (y el pie en oscuro, a todo el ancho, bajo el 3D)", rects.some((r) => r[1] === "#e8590c") && rects.some((r) => r[1] === "rgba(33, 37, 41, 0.88)") && rects.some((r) => r[1] === "#212529" && r[2] === 0 && r[3] === 600 && r[4] === 800), rects);
  const noFoot = cap.composeCapture(source, { createCanvas: () => ({ width: 0, height: 0, getContext: () => ctx }) });
  eq("sin pie, la imagen mide lo mismo que el 3D", noFoot.height, 600);
  check("sin contexto 2D avisa en vez de fallar callado", (() => { try { cap.composeCapture(source, { createCanvas: () => ({ getContext: () => null }) }); return false; } catch (e) { return /componer/.test(e.message); } })());
  eq("nombre del archivo: sin extensión, caracteres raros fuera, con fecha y hora", cap.captureFileName("Conjunto Bomba (rev A).STEP", new Date(2026, 11, 10, 15, 30)), "Conjunto-Bomba-rev-A-20261210-1530.png");
  eq("…y un nombre vacío da «pieza»", cap.captureFileName("", new Date(2026, 0, 2, 3, 4)), "pieza-20260102-0304.png");
  const blob = await cap.canvasToBlob({ toBlob: (cb, type) => cb(new Blob(["x"], { type })) });
  eq("canvasToBlob entrega un PNG", blob.type, "image/png");
  check("…y falla con claridad si el navegador no puede", await cap.canvasToBlob({ toBlob: (cb) => cb(null) }).then(() => false, (e) => /imagen/.test(e.message)));
  const written = [];
  class FakeItem { constructor(o) { this.o = o; } }
  await cap.copyImageToClipboard(blob, { clipboard: { write: async (a) => written.push(a) } }, FakeItem);
  check("copiar al portapapeles usa ClipboardItem con el tipo de imagen", written.length === 1 && written[0][0] instanceof FakeItem && written[0][0].o["image/png"] === blob);
  check("sin portapapeles avisa de que se use «Descargar»", await cap.copyImageToClipboard(blob, {}, null).then(() => false, (e) => /Descargar/.test(e.message)));
  const log = [];
  const doc = { createElement: () => { const a = { click: () => log.push(["click", a.href, a.download]), remove: () => log.push(["remove"]), style: {} }; return a; }, body: { appendChild: () => log.push(["append"]) } };
  cap.downloadBlob(blob, "x.png", doc, { createObjectURL: () => "blob:1", revokeObjectURL: () => log.push(["revoke"]) });
  check("descargar: enlace temporal con el nombre y el blob, y se limpia", log[0][0] === "append" && log[1][0] === "click" && log[1][1] === "blob:1" && log[1][2] === "x.png" && log[2][0] === "remove");
}

// ================================================================ atajos y buscador de piezas
{
  const ev = (key, o = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...o });
  const A = keys.actionForKey;
  eq("letras y números", [A(ev("f")), A(ev("F")), A(ev("0")), A(ev("1")), A(ev("6")), A(ev("o")), A(ev("s")), A(ev("c"))], ["fit", "fit", "view:iso", "view:front", "view:left", "projection", "section", "capture"]);
  eq("H oculta la elegida y Mayús+H lo muestra todo; G, I", [A(ev("h")), A(ev("H", { shiftKey: true })), A(ev("g")), A(ev("i"))], ["hide-selected", "show-all", "ghost-selected", "solo-selected"]);
  eq("«/», Ctrl+K y «?» ", [A(ev("/")), A(ev("k", { ctrlKey: true })), A(ev("?", { shiftKey: true }))], ["find", "find", "help"]);
  eq("Ctrl+Z (y ⌘+Z) deshace; con Mayús no; con Ctrl ninguna otra letra es atajo (Ctrl+C sigue siendo copiar)", [A(ev("z", { ctrlKey: true })), A(ev("z", { metaKey: true })), A(ev("z", { ctrlKey: true, shiftKey: true })), A(ev("c", { ctrlKey: true }))], ["undo", "undo", null, null]);
  eq("con Alt, nada; teclas sin atajo, null", [A(ev("f", { altKey: true })), A(ev("q")), A(ev("Enter")), A(null)], [null, null, null, null]);
  eq("Esc es la acción «escape» (el visor la trata aparte)", A(ev("Escape")), "escape");
  const seen = new Set(); let dup = false; keys.SHORTCUTS.forEach((s) => { const k = `${s.ctrl ? "c" : ""}${s.key}`; if (seen.has(k)) dup = true; seen.add(k); });
  check("la tabla de atajos no repite teclas y todos llevan texto y grupo para la ayuda", !dup && keys.SHORTCUTS.every((s) => s.label && s.group && s.keys));
  check("isTypingTarget: campos de texto, listas y editables; no botones", keys.isTypingTarget({ tagName: "INPUT" }) && keys.isTypingTarget({ tagName: "textarea" }) && keys.isTypingTarget({ tagName: "SELECT" }) && keys.isTypingTarget({ tagName: "DIV", isContentEditable: true }) && !keys.isTypingTarget({ tagName: "BUTTON" }) && !keys.isTypingTarget(null));
  const tree = asm.buildAssemblyTree({ name: "", children: [{ name: "Bomba", meshes: [], children: [{ name: "Brida DN100", meshes: [0] }, { name: "Eje de bomba", meshes: [1] }, { name: "Tornillo M8:1", meshes: [2] }, { name: "Tornillo M8:2", meshes: [3] }, { name: "Cuerpo", meshes: [4] }] }] }, { meshCount: 5 });
  eq("buscar: primero los que EMPIEZAN por lo escrito, luego los que lo contienen; sin tildes ni mayúsculas", asm.findAssemblyNodes(tree, "bomba", 10).map((n) => n.name), ["Bomba", "Eje de bomba"]);
  eq("…varias palabras en cualquier orden, y las piezas antes que los conjuntos a igualdad", asm.findAssemblyNodes(tree, "M8 tornillo", 10).filter((n) => n.kind === "part").map((n) => n.name), ["Tornillo M8:1", "Tornillo M8:2"]);
  eq("…con límite, y vacío no devuelve nada", [asm.findAssemblyNodes(tree, "o", 2).length, asm.findAssemblyNodes(tree, "  ").length], [2, 0]);
}

// ================================================================ oclusión ambiental (estructura; el dibujo real no se puede ver sin WebGL)
if (THREE) {
  const pass = ao.createAoPass(THREE);
  const m = pass.materials.aoMaterial;
  check("el cuadro de AO MULTIPLICA lo ya dibujado (mezcla personalizada: pantalla × factor), sin profundidad y sin ser opaco", m.blending === THREE.CustomBlending && m.blendSrc === THREE.DstColorFactor && m.blendDst === THREE.ZeroFactor && m.depthTest === false && m.depthWrite === false && m.transparent === true);
  check("el pase de profundidad empaqueta en RGBA a doble cara y el objetivo de render no usa suavizado", pass.materials.depthMaterial.depthPacking === THREE.RGBADepthPacking && pass.materials.depthMaterial.side === THREE.DoubleSide && pass.target.texture.minFilter === THREE.NearestFilter);
  const fs = ao.AO_FRAGMENT;
  const balanced = (str) => { let d = 0; for (const ch of str) { if (ch === "{") d++; if (ch === "}") d--; if (d < 0) return false; } return d === 0; };
  const paren = (str) => { let d = 0; for (const ch of str) { if (ch === "(") d++; if (ch === ")") d--; if (d < 0) return false; } return d === 0; };
  check("el shader trae las piezas de Three.js que necesita (packing), todos sus uniforms declarados y llaves y paréntesis equilibrados", /#include <packing>/.test(fs) && ["tDepth", "uInvProj", "uTexel", "uRadius", "uScale", "uPersp", "uIntensity"].every((u) => new RegExp(`uniform [A-Za-z0-9]+ ${u};`).test(fs) && u in pass.uniforms) && balanced(fs) && paren(fs) && balanced(ao.AO_VERTEX) && /gl_FragColor/.test(fs));
  check("el fondo (profundidad máxima) no se oscurece y el factor se acota para no ennegrecer", /d > 0\.99995/.test(fs) && /clamp\(ao, 0\.3, 1\.0\)/.test(fs));
  check("no usa nada que solo exista en WebGL 2 (derivadas dFdx/dFdy): las normales salen de los vecinos", !/dFdx|dFdy|texelFetch/.test(fs));
  pass.setSize(640, 480);
  check("setSize ajusta el objetivo y el tamaño del texel", pass.target.width === 640 && pass.target.height === 480 && near(pass.uniforms.uTexel.value.x, 1 / 640) && near(pass.uniforms.uTexel.value.y, 1 / 480));

  // secuencia de dibujo con un renderer simulado
  const log = []; let target = null; const clearColor = new THREE.Color(0xe9edf1);
  const renderer = {
    getRenderTarget: () => target, setRenderTarget: (t) => { target = t; log.push(t ? "target:depth" : "target:screen"); },
    getClearColor: (c) => c.copy(clearColor), getClearAlpha: () => 1, setClearColor: () => log.push("clearColor"), clear: () => log.push("clear"),
    getDrawingBufferSize: (v) => v.set(640, 480), autoClear: true,
    render: (sc, cam) => log.push(sc.overrideMaterial ? "render:depth" : sc.isScene && sc.children.length === 1 && sc.children[0].isMesh && sc.children[0].material === m ? "render:ao" : "render:normal"),
  };
  const scene = new THREE.Scene(); const cam = new THREE.PerspectiveCamera(40, 640 / 480, 1, 1000); cam.position.set(0, 0, 100); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
  const hides = [];
  pass.render(renderer, scene, cam, { radiusMm: 5, intensity: 0.6, hideForDepth: (on) => hides.push(on) });
  eq("secuencia: esconder lo que no escribe profundidad → pase de profundidad (con material de sustitución) → devolver → dibujo normal → cuadro de AO", [hides, log.filter((l) => l.startsWith("render"))], [[true, false], ["render:depth", "render:normal", "render:ao"]]);
  check("la escena recupera su material de sustitución, el renderer su objetivo y su autoClear", scene.overrideMaterial === null && target === null && renderer.autoClear === true);
  check("los uniforms de la cámara: radio, intensidad, perspectiva y escala en píxeles por mm de distancia", pass.uniforms.uRadius.value === 5 && pass.uniforms.uIntensity.value === 0.6 && pass.uniforms.uPersp.value === 1 && near(pass.uniforms.uScale.value, (0.5 * 480) / Math.tan((40 * Math.PI) / 360), 1e-6) && pass.uniforms.uInvProj.value.equals(cam.projectionMatrixInverse));
  const oc = new THREE.OrthographicCamera(-50, 50, 50, -50, 1, 1000); oc.zoom = 2; oc.position.set(0, 0, 100); oc.updateProjectionMatrix(); oc.updateMatrixWorld(true);
  pass.render(renderer, scene, oc, {});
  check("en ortográfica la escala es constante (píxeles por mm del zoom) y no es perspectiva", pass.uniforms.uPersp.value === 0 && near(pass.uniforms.uScale.value, 480 / (100 / 2), 1e-6));
  pass.dispose();
}
done("v102 (1/2) · lógica pura: memoria en tablets, aristas, peso, lista, captura, atajos, buscador y AO");
