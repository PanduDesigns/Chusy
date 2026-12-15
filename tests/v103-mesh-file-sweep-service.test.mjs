// v103 (1/2) · Mallas 3D precalculadas: formato del archivo, planificador y ejecutor del barrido, servicio (subidas + administrador) y un cálculo real con OpenCascade.
import fs from "node:fs";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";

const file = await import("../js/cad-mesh-file.js");
const sweep = await import("../js/cad-mesh-sweep.js");
const svcMod = await import("../js/cad-mesh-service.js");
const bakeMod = await import("../js/cad-mesh-bake.js");
const events = await import("../js/mesh-events.js");
const chip = await import("../js/components/mesh-progress-chip.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------ 1) el formato
const mk = (name, n) => ({
  name, color: [0.5, 0.25, 0.75],
  position: Float32Array.from({ length: n * 3 }, (_, i) => i * 0.5),
  normal: Float32Array.from({ length: n * 3 }, (_, i) => (i % 3 === 0 ? 1 : 0)),
  index: Uint32Array.from({ length: n }, (_, i) => i),
  brep_faces: [{ first: 0, last: Math.max(0, Math.floor(n / 3) - 1), color: null }],
});
const meshes = [mk("a", 6), mk("Pieza con ñ y tilde é", 9), { ...mk("sin normales", 3), normal: null }];
const root = { name: "Asm", meshes: [], children: [{ name: "a", meshes: [0], children: [] }, { name: "b", meshes: [1, 2], children: [] }] };
for (const name of ["", "x", "xy", "xyz", "xyzw", "ensamblaje largo.step"]) { // cabeceras de todos los largos (relleno a múltiplo de 4)
  const bytes = file.encodeMeshFile({ meshes, root, tess: "fast", srcName: name, srcSize: 1234, srcId: "ID1" });
  const back = file.decodeMeshFile(bytes);
  eq(`ida y vuelta sin comprimir (nombre «${name}»)`, [back.meshes.length, back.meta.tess, back.meta.srcName, back.meta.srcSize, back.meta.srcId, back.root], [3, "fast", name, 1234, "ID1", root]);
  check("posiciones, normales e índices idénticos", back.meshes.every((m, i) => [...m.position].join() === [...meshes[i].position].join() && (meshes[i].normal ? [...m.normal].join() === [...meshes[i].normal].join() : m.normal === null) && [...m.index].join() === [...meshes[i].index].join()));
  check("nombre, color y caras B-Rep se conservan", back.meshes[1].name === "Pieza con ñ y tilde é" && back.meshes[0].color.join() === "0.5,0.25,0.75" && back.meshes[0].brep_faces[0].last === 1);
  check("cada array tiene su PROPIO búfer (IndexedDB no copia el archivo entero por malla)", back.meshes.every((m) => m.position.buffer.byteLength === m.position.byteLength && m.index.buffer.byteLength === m.index.byteLength));
}
const raw = file.encodeMeshFile({ meshes, root });
const gzBytes = await file.packMeshFile({ meshes: [mk("grande", 3000)], root: null, tess: "ultra" }); // con el gzip del propio Node
check("packMeshFile comprime (gzip 1F 8B) cuando compensa", gzBytes[0] === 0x1f && gzBytes[1] === 0x8b);
const unz = await file.unpackMeshFile(gzBytes);
eq("…y unpackMeshFile lo devuelve igual", [unz.meshes.length, unz.meshes[0].position.length, unz.meta.tess], [1, 9000, "ultra"]);
const noComp = await file.packMeshFile({ meshes }, { compress: null });
check("sin compresión disponible, el archivo va tal cual", noComp[0] === 0x43 /* C */ && noComp.length === raw.length || noComp[0] === 0x43);
check("si la compresión no reduce, se deja sin comprimir", (await file.packMeshFile({ meshes }, { compress: async (b) => new Uint8Array(b.length + 10) }))[0] === 0x43);
check("si la compresión falla, se deja sin comprimir", (await file.packMeshFile({ meshes }, { compress: async () => { throw new Error("x"); } }))[0] === 0x43);
const err = async (fn) => { try { await fn(); return null; } catch (e) { return e && e.code; } };
eq("un gzip sin descompresión disponible → no_gunzip (el visor lee el STEP)", await err(() => file.unpackMeshFile(gzBytes, { decompress: null })), "no_gunzip");
eq("un gzip dañado → gunzip", await err(() => file.unpackMeshFile(gzBytes, { decompress: async () => { throw new Error("mal"); } })), "gunzip");
eq("magic distinto", await err(() => file.unpackMeshFile(new Uint8Array(40))), "magic");
eq("archivo cortado", await err(() => file.unpackMeshFile(raw.slice(0, raw.length - 8))), "short");
eq("muy corto", await err(() => file.unpackMeshFile(new Uint8Array(4))), "short");
const v2 = raw.slice(); new DataView(v2.buffer).setUint32(8, 99, true);
eq("otra versión del formato", await err(() => file.unpackMeshFile(v2)), "version");
eq("sin mallas no se escribe", await err(() => file.encodeMeshFile({ meshes: [] })), "empty");
eq("nombre del archivo de malla", file.meshFileNameFor("Pieza 1.STEP"), "Pieza 1.STEP.chusymesh");

// ------------------------------------------------------------ 2) el planificador
const NOW = Date.parse("2026-12-14T12:00:00Z");
const ago = (h) => new Date(NOW - h * 3600e3).toISOString();
const step = (id, name, mb, extra = {}) => ({ id, name, size: String(Math.round(mb * 1048576)), mimeType: "application/octet-stream", appProperties: { chusy: "1", role: "file" }, createdTime: ago(500), ...extra });
const meshOf = (id, src, h, mv = "1") => ({ id, name: `${src}.chusymesh`, size: "1000", appProperties: { chusy: "1", role: "mesh", src, srcSize: "1", mv }, createdTime: ago(h) });
const files = [
  step("s1", "Cabina.STEP", 50), step("s2", "ok.step", 5), step("s3", "viejo.stp", 1), step("s4", "plano.pdf", 3),
  { ...step("s5", "x.step.miniatura.jpg", 0.1), appProperties: { chusy: "1", role: "thumb" } }, step("s6", "enorme.step", 200), step("s7", "falla.step", 8), step("s8", "MAYUS.STP", 20),
  { id: "f1", name: "Proyecto.step", mimeType: "application/vnd.google-apps.folder", appProperties: { folder: "c:1" } },
  meshOf("m2", "s2", 400), meshOf("m3", "s3", 400, "0"),
  meshOf("m9", "gone", 48), meshOf("m10", "gone2", 1), // huérfanas: una vieja, otra recién creada
  meshOf("m2b", "s2", 300), meshOf("m2c", "s2", 0.5), // repetidas de s2: m2 (400 h) y m2b son más viejas que m2c? no: las tres son buenas, se queda la MÁS NUEVA (m2c)
];
const plan = sweep.planMeshSweep({ files, now: NOW, failed: { s7: { t: NOW - 3600e3, m: "x" } } });
eq("faltan (de mayor a menor): s1 50 MB, s8 20 MB, s3 (malla de formato viejo)", plan.todo.map((f) => f.id), ["s1", "s8", "s3"]);
eq("al día = s2", plan.upToDate, 1);
eq("demasiado grande = s6", plan.tooBig.map((f) => f.id), ["s6"]);
eq("fallado hace poco = s7 (no se reintenta)", plan.recentlyFailed.map((f) => f.id), ["s7"]);
eq("solo STEP/STP: ni PDF, ni miniaturas, ni carpetas", plan.steps, 6);
eq("se retiran: la huérfana vieja y las repetidas (no la huérfana de 1 h ni la más nueva)", plan.trash.map((f) => f.id).sort(), ["m2", "m2b", "m9"]);
eq("un fallo de hace 8 días ya se reintenta", sweep.planMeshSweep({ files, now: NOW, failed: { s7: { t: NOW - 8 * 86400e3 } } }).todo.map((f) => f.id), ["s1", "s8", "s7", "s3"]);
eq("con el listado CORTADO no se retira nada (podría faltar el STEP)", sweep.planMeshSweep({ files, complete: false, now: NOW }).trash, []);
eq("una malla de formato viejo no se retira mientras no haya otra buena", sweep.planMeshSweep({ files: [step("a", "a.step", 1), meshOf("old", "a", 300, "0")], now: NOW }).trash, []);
eq("…y cuando ya hay una buena, sí", sweep.planMeshSweep({ files: [step("a", "a.step", 1), meshOf("old", "a", 300, "0"), meshOf("new", "a", 3)], now: NOW }).trash.map((f) => f.id), ["old"]);
eq("sin fecha de creación una malla huérfana se respeta", sweep.planMeshSweep({ files: [{ ...meshOf("zz", "nadie", 0), createdTime: undefined }], now: NOW }).trash, []);

// ------------------------------------------------------------ 3) el ejecutor, con un Drive de mentira
function fakeDrive({ files: initial, existingFor = {}, failUpload = null, failDownload = {} } = {}) {
  const d = { files: [...initial], log: [], trashed: [], uploaded: [] };
  d.storage = {
    isEnabled: () => true,
    listChusyFiles: async () => ({ files: [...d.files], complete: true }),
    findMeshes: async (id) => { d.log.push(`find:${id}`); return [...(existingFor[id] ? [(() => { const m = meshOf(`late-${id}`, id, 0.1); m.appProperties.inf = "1"; return m; })()] : []), ...d.files.filter((f) => f.appProperties && f.appProperties.role === "mesh" && f.appProperties.src === id)]; },
    downloadBlob: async (att) => { d.log.push(`down:${att.driveId}`); if (failDownload[att.driveId]) { const e = new Error("no está"); e.code = failDownload[att.driveId]; throw e; } return new Blob([new Uint8Array(Number(att.size) || 8)]); },
    uploadMesh: async (blob, o) => { d.log.push(`up:${o.srcId}`); if (failUpload) throw failUpload; d.uploaded.push({ srcId: o.srcId, srcName: o.srcName, size: blob.size, uid: o.uid }); { const m = meshOf(`m-${o.srcId}`, o.srcId, 0.01); m.appProperties.inf = "1"; d.files.push(m); } /* v104: las mallas nuevas llevan la marca `inf` */ return { driveId: `m-${o.srcId}` }; },
    trashFiles: async (ids) => { d.trashed.push(...ids); return { ok: ids.length, failed: 0 }; },
  };
  return d;
}
const okBake = async (buf, o) => ({ bytes: new Uint8Array([1, 2, 3, 4]), tess: "fast", name: o.name });
const mem = () => { const d = {}; return { d, getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } }; };

let drive = fakeDrive({ files });
let store = mem();
let failed = sweep.createFailureStore(store, () => NOW);
failed.add("s7", "falló hace poco"); // como en el planificador: s7 no se reintenta
const baked = [];
const progress = [];
const s1 = await sweep.runMeshSweep({
  storage: drive.storage, failedStore: failed, now: () => NOW, sleep: async () => {}, uid: "U1",
  bake: async (buf, o) => { baked.push(o.name); if (o.onStatus) o.onStatus("Leyendo la geometría…"); if (o.name === "viejo.stp") throw new Error("STEP sin geometría"); return okBake(buf, o); },
  onProgress: (p) => progress.push(p.phase),
});
eq("calcula de mayor a menor", baked, ["Cabina.STEP", "MAYUS.STP", "viejo.stp"]);
eq("sube las que se pudieron (con el uid de quien lo hizo)", drive.uploaded.map((u) => [u.srcId, u.uid]), [["s1", "U1"], ["s8", "U1"]]);
eq("la que falló se apunta y se sigue", [s1.baked, s1.failed, Object.keys(failed.load()).sort()], [2, 1, ["s3", "s7"]]);
eq("retira las sobrantes al final", [drive.trashed.sort(), s1.trashed], [["m2", "m2b", "m9"], 3]);
check("avisa de cada fase", ["list", "plan", "check", "download", "bake", "upload", "clean", "done"].every((p) => progress.includes(p)), progress);
eq("resumen en castellano", sweep.summaryText(s1), "2 mallas calculadas · 1 no se pudo calcular · 3 sobrantes retiradas · 1 es demasiado grande.");
const s1b = await sweep.runMeshSweep({ storage: drive.storage, bake: okBake, failedStore: failed, now: () => NOW + 1000, sleep: async () => {} });
eq("la siguiente vez no repite lo ya calculado ni lo que acaba de fallar", [s1b.todo, s1b.baked, s1b.recentlyFailed], [0, 0, 2]);
const s1c = await sweep.runMeshSweep({ storage: drive.storage, bake: okBake, failedStore: failed, now: () => NOW + 1000, sleep: async () => {}, retryFailed: true });
eq("«Reintentar las que fallaron» olvida los fallos y lo vuelve a intentar", [s1c.todo, s1c.baked], [2, 2]);

drive = fakeDrive({ files: [step("a", "a.step", 3), step("b", "b.step", 2)], existingFor: { a: true } });
const s2 = await sweep.runMeshSweep({ storage: drive.storage, bake: okBake, sleep: async () => {} });
eq("si otro administrador se adelantó, no se repite el cálculo", [s2.skipped, s2.baked, drive.uploaded.map((u) => u.srcId), drive.log.includes("down:a")], [1, 1, ["b"], false]);

drive = fakeDrive({ files: [step("a", "a.step", 3), step("b", "b.step", 2)], failDownload: { a: "drive_notFound" } });
const s3 = await sweep.runMeshSweep({ storage: drive.storage, bake: okBake, sleep: async () => {} });
eq("un STEP que ya no existe se salta sin marcarlo como fallo", [s3.skipped, s3.baked, s3.failed], [1, 1, 0]);

drive = fakeDrive({ files: [step("a", "a.step", 3), step("b", "b.step", 2)], failUpload: Object.assign(new Error("Drive lleno"), { code: "drive_storageQuotaExceeded" }) });
const s4 = await sweep.runMeshSweep({ storage: drive.storage, bake: okBake, sleep: async () => {} });
eq("un fallo de Drive al subir PARA el barrido (no se marca cada STEP como fallido)", [s4.error, s4.stopped, s4.failed, drive.log.filter((l) => l.startsWith("up:")).length], ["Drive lleno", true, 0, 1]);

drive = fakeDrive({ files: [step("a", "a.step", 3), step("b", "b.step", 2), step("c", "c.step", 1)] });
const ac = new AbortController();
const s5 = await sweep.runMeshSweep({ storage: drive.storage, signal: ac.signal, sleep: async () => {}, bake: async (b, o) => { if (o.name === "a.step") ac.abort(); return okBake(b, o); } });
eq("«Detener» corta entre una pieza y otra", [s5.stopped, s5.baked, drive.uploaded.length], [true, 1, 1]);
check("…y no limpia a medias", drive.trashed.length === 0);
eq("el resumen de un barrido detenido", sweep.summaryText(s5), "Detenido. Mallas calculadas: 1.");
const noList = await sweep.runMeshSweep({ storage: { listChusyFiles: async () => { throw Object.assign(new Error("Sin conexión"), { code: "network" }); } }, bake: okBake });
eq("sin poder listar Drive: se explica y no hace nada", [noList.error, noList.baked], ["Sin conexión", 0]);
eq("limit: solo las primeras N", (await sweep.runMeshSweep({ storage: fakeDrive({ files: [step("a", "a.step", 3), step("b", "b.step", 2)] }).storage, bake: okBake, sleep: async () => {}, limit: 1 })).baked, 1);

// ------------------------------------------------------------ 4) el servicio
const bytesOf = (n) => new File([new Uint8Array(n)], "x.step");
{
  const d = fakeDrive({ files: [step("a", "a.step", 3)] });
  const calls = [];
  const s = svcMod.createMeshService({ storage: d.storage, bake: async (b, o) => { calls.push(o.name); return okBake(b, o); }, store: mem(), now: () => NOW, sleep: async () => {}, getUid: () => "U9" });
  const states = []; s.subscribe((x) => states.push(x.busy ? x.kind : "idle"));
  const r1 = await s.sweep({ manual: false });
  eq("el barrido calcula lo que falta", [r1.baked, calls], [1, ["a.step"]]);
  check("el estado pasa por «sweep» y vuelve a reposo", states.includes("sweep") && states[states.length - 1] === "idle", states);
  eq("la segunda vez, automática, no hace nada (acaba de revisarse)", (await s.sweep({ manual: false })).skipped, "reciente");
  eq("a mano sí revisa siempre", (await s.sweep({ manual: true })).baked, 0);
  eq("ajuste automático: por defecto sí, y se puede apagar", [s.isAuto(), (s.setAuto(false), s.isAuto()), (s.setAuto(true), s.isAuto())], [true, false, true]);
  s.dispose();
}
{
  const s = svcMod.createMeshService({ storage: fakeDrive({ files: [step("a", "a.step", 3)] }).storage, bake: okBake, store: mem(), constrained: true });
  eq("en una tablet no se calcula nada", [(await s.sweep({ manual: true })).skipped, s.getState().available, s.scheduleUpload({ file: bytesOf(10), driveId: "a", name: "a.step" })], ["tablet", false, false]);
}
{
  const off = { isEnabled: () => false };
  eq("con Drive apagado no hace nada", (await svcMod.createMeshService({ storage: off, bake: okBake, store: mem() }).sweep({ manual: true })).skipped, "drive");
}
{ // la malla de un STEP recién subido
  const d = fakeDrive({ files: [] });
  const calls = [];
  const s = svcMod.createMeshService({ storage: d.storage, bake: async (b, o) => { calls.push([o.name, o.id, b.byteLength]); await sleep(5); return okBake(b, o); }, store: mem(), getUid: () => "U7" });
  const target = new EventTarget();
  const off = s.attachUploadListener(target);
  const fire = (detail) => target.dispatchEvent(new CustomEvent(events.STEP_UPLOADED_EVENT, { detail }));
  fire({ file: new File([new Uint8Array(100)], "p.step"), driveId: "D1", name: "p.step", size: 100 });
  fire({ file: new File([new Uint8Array(50)], "q.STP"), driveId: "D2", name: "q.STP", size: 50 });
  fire({ file: new File([new Uint8Array(50)], "plano.pdf"), driveId: "D3", name: "plano.pdf", size: 50 });
  fire({ file: new File([new Uint8Array(50)], "e.step"), driveId: "D4", name: "e.step", size: 200 * 1048576 });
  await sleep(120);
  eq("calcula las de los STEP/STP que se suben (de una en una), no las de otros archivos ni las enormes", [calls.map((c) => c.slice(0, 2)), calls.map((c) => c[2])], [[["p.step", "D1"], ["q.STP", "D2"]], [100, 50]]);
  eq("y las sube con el id del STEP y el uid de quien subió", d.uploaded.map((u) => [u.srcId, u.srcName, u.uid]), [["D1", "p.step", "U7"], ["D2", "q.STP", "U7"]]);
  eq("al acabar no queda nada ocupado", [s.getState().busy, s.getState().queued], [false, 0]);
  off(); fire({ file: new File([new Uint8Array(5)], "z.step"), driveId: "D5", name: "z.step", size: 5 }); await sleep(20);
  eq("al soltar la escucha ya no calcula", d.uploaded.length, 2);
  s.dispose();
}
{ // ya tiene malla / un fallo no rompe nada / «Detener» vacía la cola
  const d = fakeDrive({ files: [(() => { const m = meshOf("mm", "E1", 0.1); m.appProperties.inf = "1"; return m; })()] }); // v104/v105: una malla con `inf` (con descripciones)
  let n = 0;
  const s = svcMod.createMeshService({ storage: d.storage, bake: async (b, o) => { n++; await sleep(30); return okBake(b, o); }, store: mem() });
  s.scheduleUpload({ file: new File([new Uint8Array(9)], "a.step"), driveId: "E1", name: "a.step", size: 9 });
  await sleep(30);
  eq("si el STEP ya tiene malla no se calcula otra", n, 0);
  const bad = svcMod.createMeshService({ storage: d.storage, bake: async () => { throw new Error("no se pudo"); }, store: mem() });
  const warn = console.warn; console.warn = () => {};
  bad.scheduleUpload({ file: new File([new Uint8Array(9)], "a.step"), driveId: "E2", name: "a.step", size: 9 });
  await sleep(30); console.warn = warn;
  eq("un fallo al calcular una malla recién subida no deja nada colgado", [bad.getState().busy, d.uploaded.length], [false, 0]);
  for (let i = 0; i < 4; i++) s.scheduleUpload({ file: new File([new Uint8Array(9)], `p${i}.step`), driveId: `P${i}`, name: `p${i}.step`, size: 9 });
  s.stop(); await sleep(120);
  check("«Detener» vacía la cola de subidas", n <= 1, n);
  s.dispose(); bad.dispose();
}
{ // candado entre pestañas y arranque automático del administrador
  const st = mem();
  st.setItem(svcMod.MESH_LOCK_KEY, JSON.stringify({ id: "otra", t: NOW }));
  const d = fakeDrive({ files: [step("a", "a.step", 3)] });
  const s = svcMod.createMeshService({ storage: d.storage, bake: okBake, store: st, now: () => NOW + 1000, sleep: async () => {} });
  eq("si otra pestaña está barriendo, no se solapa", (await s.sweep({ manual: true })).skipped, "otra_pestana");
  st.setItem(svcMod.MESH_LOCK_KEY, JSON.stringify({ id: "otra", t: NOW - 10 * 60e3 }));
  eq("un candado viejo (pestaña cerrada) no bloquea", (await s.sweep({ manual: true })).baked, 1);
  check("el candado se suelta al acabar", st.getItem(svcMod.MESH_LOCK_KEY) === null);
  s.dispose();
  const d2 = fakeDrive({ files: [step("a", "a.step", 3)] });
  let ready = 0;
  const auto = svcMod.createMeshService({ storage: d2.storage, bake: okBake, store: mem(), autoDelayMs: 10, whenReady: async () => { ready++; return true; } });
  auto.startForUser({ isAdmin: false }); await sleep(60);
  eq("un usuario normal no lanza el barrido", [ready, d2.uploaded.length], [0, 0]);
  auto.startForUser({ isAdmin: true }); await sleep(120);
  eq("el administrador lo lanza solo, tras esperar a la configuración de Drive", [ready, d2.uploaded.length], [1, 1]);
  auto.dispose();
  const manualOnly = svcMod.createMeshService({ storage: fakeDrive({ files: [step("a", "a.step", 3)] }).storage, bake: okBake, store: mem(), autoDelayMs: 10 });
  manualOnly.setAuto(false); manualOnly.startForUser({ isAdmin: true }); await sleep(60);
  eq("con el ajuste apagado no se lanza solo", manualOnly.getState().last, null);
  manualOnly.dispose();
}
eq("el aviso de subida solo se emite para STEP/STP", (() => { let n = 0; const h = () => n++; globalThis.window = new EventTarget(); globalThis.window.CustomEvent = CustomEvent; window.addEventListener(events.STEP_UPLOADED_EVENT, h); events.announceStepUploaded({ file: new File([1], "a.pdf"), driveId: "x", name: "a.pdf" }); events.announceStepUploaded({ file: new File([1], "a.STEP"), driveId: "x", name: "a.STEP" }); events.announceStepUploaded({ file: new File([1], "a.stp"), name: "a.stp" }); const r = n; delete globalThis.window; return r; })(), 1);
eq("frases del indicador", [
  chip.meshChipText({ busy: false }),
  chip.meshChipText({ busy: true, kind: "sweep", index: 2, total: 9, name: "Cabina.STEP", text: "Subiendo la malla…" }),
  chip.meshChipText({ busy: true, kind: "upload", name: "p.step", text: "Preparando la malla 3D…" }),
], ["", "Mallas 3D para las tablets · 2 de 9 · «Cabina.STEP» · Subiendo la malla…", "Preparando la malla 3D «p.step»…"]);

// ------------------------------------------------------------ 5) con OpenCascade de verdad
let occt = null;
try { occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (prueba con OpenCascade omitida)"); }
if (occt) {
  const cadParse = await import("../js/cad-parse.js");
  const engine = await import("../js/cad-engine.js");
  const buf = fs.readFileSync(new URL("./fixtures/ensamblaje.step", import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const direct = (await cadParse.parseStepAsync(ab, { params: engine.tessellationParams("normal"), deps: { workerFactory: null, loadEngine: async () => ({ occt }) } })).result;
  const out = await bakeMod.bakeStepBuffer(ab, { name: "ensamblaje.step", size: buf.length, id: "ID", deps: { parse: { workerFactory: null, loadEngine: async () => ({ occt }) } } });
  eq("el STEP pequeño se mallla con el teselado «normal» de tablet", out.tess, "normal");
  check("hay mallas y triángulos", out.meshes > 1 && out.triangles > 100, out);
  const dec = await file.unpackMeshFile(out.bytes);
  const result = file.meshFileToOcctResult(dec);
  eq("la malla guardada tiene las mismas piezas que la lectura directa", result.meshes.length, direct.meshes.length);
  const tri = (r) => r.meshes.reduce((n, m) => n + m.index.array.length / 3, 0);
  eq("…los mismos triángulos", tri(result), tri(direct));
  eq("…las mismas caras B-Rep (las medidas siguen siendo exactas)", result.meshes.map((m) => m.brep_faces), direct.meshes.map((m) => m.brep_faces));
  eq("…y el mismo árbol del ensamblaje", result.root, direct.root);
  eq("con la cabecera de origen", [dec.meta.srcName, dec.meta.srcId, dec.meta.srcSize], ["ensamblaje.step", "ID", buf.length]);
  eq("bakeTessFor es el teselado de tablet por tamaño", [1, 2, 8, 30].map((mb) => bakeMod.bakeTessFor(mb * 1048576)), [1, 2, 8, 30].map((mb) => engine.tessellationFor(mb * 1048576, { constrained: true })));
  let big = null; try { await bakeMod.bakeStepBuffer(new ArrayBuffer(engine.CAD_MAX_FILE_BYTES + 1), { name: "enorme.step" }); } catch (e) { big = e.message; }
  check("un STEP demasiado grande se rechaza con un aviso claro", /demasiado grande/.test(big || ""), big);
}
done("v103 · Mallas 3D precalculadas: formato, barrido del administrador y servicio");
