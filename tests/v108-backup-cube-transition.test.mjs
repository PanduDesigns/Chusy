// v108 · (1) Copia de seguridad semanal en Drive: códec, motor (hacer, listar, podar, restaurar), adaptador de Drive real sobre HTTP simulado,
//        servicio (cuándo toca, un solo administrador a la vez) y panel de administración.
//        (2) Transición suave de la cámara al cambiar de vista con el cubo.
//  3) Entrega: ?v=108, package.json, Novedades, README, reglas y node scripts/check-integrity.mjs.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 5);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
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
globalThis.confirm = () => true; window.confirm = () => true;

const codec = await import("../js/backup-codec.js");
const eng = await import("../js/backup-engine.js");
const svcMod = await import("../js/backup-service.js");
const { createDriveStorage } = await import("../js/drive-storage.js");

// ================================================================ 1) el códec
{
  const ts = { seconds: 1700000000, nanoseconds: 123, toDate() {} };
  const geo = { latitude: 38.99, longitude: -1.85 };
  const ref = { path: "tasks/T1", firestore: {} };
  const raw = { a: ts, g: geo, r: ref, n: [1, "x", true, null, { deep: ts }], bad: NaN, inf: Infinity, tricky: { $t: "x", y: 1 }, u: undefined, att: [{ kind: "drive", driveId: "D1", name: "a.step", size: 5 }], b: { toBase64: () => "QUJD" } };
  const enc = JSON.parse(JSON.stringify(codec.encodeValue(raw)));
  eq("Timestamp, GeoPoint, referencia y Bytes se guardan con su tipo", [enc.a, enc.g, enc.r, enc.b], [{ $t: "ts", s: 1700000000, n: 123 }, { $t: "geo", lat: 38.99, lng: -1.85 }, { $t: "ref", path: "tasks/T1" }, { $t: "bytes", b64: "QUJD" }]);
  eq("NaN e infinito sobreviven al JSON, undefined pasa a null, y un mapa que ya trae «$t» se protege", [enc.bad, enc.inf, enc.u, enc.tricky], [{ $t: "num", v: "NaN" }, { $t: "num", v: "Infinity" }, null, { $t: "obj", v: { $t: "x", y: 1 } }]);
  const ctx = { Timestamp: class { constructor(s, n) { this.s = s; this.n = n; } }, GeoPoint: class { constructor(la, lo) { this.la = la; this.lo = lo; } }, ref: (p) => ({ refTo: p }), bytes: (b) => ({ bytes: b }) };
  const dec = codec.decodeValue(enc, ctx);
  check("al restaurar vuelven los tipos de Firestore (Timestamp, GeoPoint, referencia, bytes) y el mapa protegido", dec.a instanceof ctx.Timestamp && dec.a.s === 1700000000 && dec.a.n === 123 && dec.n[4].deep instanceof ctx.Timestamp && dec.g instanceof ctx.GeoPoint && dec.r.refTo === "tasks/T1" && dec.b.bytes === "QUJD" && dec.tricky.$t === "x" && Number.isNaN(dec.bad) && dec.inf === Infinity);
  eq("sin SDK, decodeValue devuelve objetos simples con los mismos campos", codec.decodeValue({ $t: "ts", s: 1, n: 2 }), { seconds: 1, nanoseconds: 2 });
  eq("collectDriveAttachments: solo adjuntos de Drive (kind «drive»), en cualquier hondura, sin repetir", [...codec.collectDriveAttachments({ x: [{ kind: "drive", driveId: "D1", name: "a" }, { kind: "link", url: "u" }, { deep: { kind: "drive", driveId: "D2", name: "b" } }, { kind: "drive", driveId: "D1" }] }).keys()], ["D1", "D2"]);
  const re = codec.remapDriveIds({ att: [{ kind: "drive", driveId: "D1", name: "a" }, { kind: "drive", driveId: "D9" }], driveId: "no" }, new Map([["D1", "N1"]]));
  eq("remapDriveIds cambia solo el driveId de los adjuntos que están en el mapa", [re.att[0].driveId, re.att[1].driveId, re.driveId], ["N1", "D9", "no"]);
  const docs = Array.from({ length: 10 }, (_, i) => ({ id: `d${i}`, data: { t: "x".repeat(100) } }));
  const parts = codec.chunkDocs(docs, 350);
  check("chunkDocs trocea sin perder ni repetir documentos (y una lista vacía da una parte vacía)", parts.length > 2 && parts.flat().map((d) => d.id).join() === docs.map((d) => d.id).join() && codec.chunkDocs([], 100).length === 1);
}

// ================================================================ 2) estado, cuándo toca y nombres
{
  const DAY = 86400000, NOW = Date.parse("2026-12-17T10:00:00Z");
  const n = eng.normalizeBackupState(null);
  eq("estado por defecto: activada, cada 7 días, últimas 12, sin copias", [n.enabled, n.everyDays, n.keep, n.lastSuccessAt, n.running], [true, 7, 12, null, null]);
  eq("normalizeBackupState acota los ajustes absurdos", [eng.normalizeBackupState({ everyDays: 0 }).everyDays, eng.normalizeBackupState({ everyDays: 999 }).everyDays, eng.normalizeBackupState({ keep: 1 }).keep, eng.normalizeBackupState({ keep: 500 }).keep], [1, 60, 2, 60]);
  check("sin ninguna copia hecha toca ya", eng.isBackupDue(null, NOW));
  check("a los 6 días todavía no; a los 7 sí", !eng.isBackupDue({ lastSuccessAt: NOW - 6 * DAY }, NOW) && eng.isBackupDue({ lastSuccessAt: NOW - 7 * DAY }, NOW));
  check("con la copia automática apagada, o Drive apagado, no toca nunca", !eng.isBackupDue({ enabled: false, lastSuccessAt: null }, NOW) && !eng.isBackupDue(null, NOW, { driveEnabled: false }));
  check("si otro administrador la está haciendo (hace menos de 45 min) no se lanza; si se quedó colgada (más de 45 min), sí", !eng.isBackupDue({ lastSuccessAt: null, running: { by: "u", name: "A", since: NOW - 10 * 60000 } }, NOW) && eng.isBackupDue({ lastSuccessAt: null, running: { by: "u", name: "A", since: NOW - 50 * 60000 } }, NOW));
  check("tras un fallo se espera 6 h para reintentar", !eng.isBackupDue({ lastSuccessAt: null, lastError: "x", lastAttemptAt: NOW - 3600000 }, NOW) && eng.isBackupDue({ lastSuccessAt: null, lastError: "x", lastAttemptAt: NOW - 7 * 3600000 }, NOW));
  eq("nextBackupAt: la última + los días elegidos (o nada si está apagada)", [eng.nextBackupAt({ lastSuccessAt: NOW, everyDays: 3 }), eng.nextBackupAt({ enabled: false, lastSuccessAt: NOW })], [NOW + 3 * DAY, null]);
  eq("nombre de la carpeta de la copia (hora local): «AAAA-MM-DD HH.mm»", eng.snapshotName(new Date(2026, 11, 7, 9, 5)), "2026-12-07 09.05");
  check("metaIdsFor incluye los ajustes de siempre y los contadores de proyecto de 2026 al año que viene", ["workCalendar", "driveStorage", "projectCounter-26", "projectCounter-27"].every((i) => eng.metaIdsFor(new Date(2026, 5, 1)).includes(i)) && eng.metaIdsFor(new Date(2027, 5, 1)).includes("projectCounter-28"));
  check("taskBelongsToProject: proyecto principal o adicional", eng.taskBelongsToProject({ projectId: "P1" }, "P1") && eng.taskBelongsToProject({ projectId: "P2", extraProjectIds: ["P1"] }, "P1") && !eng.taskBelongsToProject({ projectId: "P2" }, "P1") && !eng.taskBelongsToProject({}, "P1"));
}

// ================================================================ 3) el motor con un Drive y un Firestore de mentira
const FOLDER = "application/vnd.google-apps.folder";
function memDrive({ originals = {} } = {}) {
  const files = new Map();
  let seq = 0;
  for (const [id, o] of Object.entries(originals)) files.set(id, { id, name: o.name, parent: "ROOT", mimeType: "application/octet-stream", content: o.content || "x", appProperties: { chusy: "1", role: "file" }, trashed: !!o.trashed });
  const kids = (pid) => [...files.values()].filter((f) => f.parent === pid && !f.trashed);
  const d = {
    files, log: [],
    async ensureFolderPath(path) {
      let parent = "ROOT";
      for (const seg of path) {
        let f = [...files.values()].find((x) => x.parent === parent && x.appProperties.folder === seg.key && !x.trashed);
        if (!f) { f = { id: `F${++seq}`, name: seg.name, parent, mimeType: FOLDER, appProperties: { folder: seg.key } }; files.set(f.id, f); }
        parent = f.id;
      }
      return { folderId: parent };
    },
    async uploadText(text, { name, folderPath, appProps }) {
      const { folderId } = await d.ensureFolderPath(folderPath);
      const f = { id: `U${++seq}`, name, parent: folderId, mimeType: "application/json", content: text, appProperties: { chusy: "1", role: "backup", ...(appProps || {}) } };
      files.set(f.id, f); d.log.push(`up:${name}`);
      return { driveId: f.id };
    },
    async listInFolder(id) { return { files: kids(id).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, appProperties: f.appProperties })), complete: true }; },
    async copyInto(src, { parentId, name, appProperties }) {
      const s = files.get(src);
      if (!s || s.trashed) throw new Error("El archivo no existe");
      const f = { ...s, id: `C${++seq}`, parent: parentId, name: name || s.name, appProperties: appProperties || {}, trashed: false };
      files.set(f.id, f); d.log.push(`copy:${src}`);
      return f.id;
    },
    async readText(id) { return files.get(id).content; },
    async fileState(id) { const f = files.get(id); return !f ? "missing" : f.trashed ? "trashed" : "ok"; },
    async trash(ids) { ids.forEach((id) => { const f = files.get(id); if (f) f.trashed = true; }); },
  };
  return d;
}
const T0 = { seconds: 1700000000, nanoseconds: 5, toDate() {} };
const baseData = () => ({
  projects: [{ id: "P1", data: { name: "Cabina Talgo", createdAt: T0 } }, { id: "P2", data: { name: "Otro" } }],
  tasks: [
    { id: "T1", data: { title: "Plano", projectId: "P1", due: T0, attachments: [{ kind: "drive", driveId: "A1", name: "pieza.step", size: 10 }] } },
    { id: "T2", data: { title: "Compra", projectId: "P2", extraProjectIds: ["P1"] } },
    { id: "T3", data: { title: "De otro proyecto", projectId: "P2", attachments: [{ kind: "drive", driveId: "A2", name: "falta.pdf", size: 3 }] } },
  ],
  users: [{ id: "U1", data: { name: "Ana", role: "admin" } }], tags: [{ id: "G1", data: { name: "urgente" } }], cadParts: [], cadNotes: [], quickCreateProducts: [],
  trash: [{ id: "X1", data: { kind: "task", task: { title: "Borrada", attachments: [{ kind: "drive", driveId: "A1", name: "pieza.step" }] } } }],
  comments: { T1: [{ id: "c1", data: { text: "hola", at: T0 } }, { id: "c2", data: { text: "adiós" } }] },
  meta: { workCalendar: { holidays: [{ id: "h1", date: "2026-12-25" }] }, config: { x: 1 }, bootstrap: { ok: true } },
});
const mkSource = (data, fail = {}) => ({
  async readCollection(n) { if (fail[n]) throw new Error(fail[n]); return data[n] || []; },
  async readComments(t) { if (fail.comments) throw new Error(fail.comments); return (data.comments && data.comments[t]) || []; },
  async readDoc(c, id) { if (fail[`meta/${id}`]) throw new Error(fail[`meta/${id}`]); return data.meta && data.meta[id] ? { id, data: data.meta[id] } : null; },
});
const snapshotsIn = (d) => [...d.files.values()].filter((f) => f.mimeType === FOLDER && String(f.appProperties.folder).startsWith("backup:") && !f.trashed);
const childByName = (d, folder, name) => [...d.files.values()].find((f) => f.parent === folder.id && f.name === name && !f.trashed);

{
  const drive = memDrive({ originals: { A1: { name: "pieza.step", content: "STEPDATA" } } });
  const data = baseData();
  const clock = { t: new Date(2026, 11, 17, 9, 30) };
  const engine = eng.createBackupEngine({ source: mkSource(data), drive, now: () => clock.t, appVersion: "108", by: "Ana" });
  const progress = [];
  const s1 = await engine.runBackup({ onProgress: (p) => progress.push(p.stage) });
  const snap = snapshotsIn(drive)[0];
  const manifest = JSON.parse(childByName(drive, snap, "manifest.json").content);
  eq("la copia crea su carpeta «2026-12-17 09.30» dentro de «Copias de seguridad»", [snap.name, drive.files.get(snap.parent).name], ["2026-12-17 09.30", "Copias de seguridad"]);
  eq("guarda un JSON por colección (y los comentarios y los ajustes) más el manifiesto", [...drive.files.values()].filter((f) => f.parent === snap.id).map((f) => f.name).sort(), ["cadNotes.json", "cadParts.json", "comments.json", "manifest.json", "meta.json", "projects.json", "quickCreateProducts.json", "tags.json", "tasks.json", "trash.json", "users.json"]);
  eq("el manifiesto lleva los recuentos", [manifest.counts.projects, manifest.counts.tasks, manifest.counts.comments, manifest.counts.users, manifest.counts.trash, manifest.counts.meta], [2, 3, 2, 1, 1, 3]);
  check("…la versión de Chusy, quién la hizo y que está completa", manifest.app === "108" && manifest.by === "Ana" && manifest.complete === true && manifest.format === 1);
  const tasksJson = JSON.parse(childByName(drive, snap, "tasks.json").content);
  eq("los tipos se conservan en el JSON (fecha de vencimiento como Timestamp)", tasksJson.docs.find((d) => d.id === "T1").data.due, { $t: "ts", s: 1700000000, n: 5 });
  eq("los ajustes se guardan salvo los que no existen (bootstrap y workCalendar sí; asanaUserMap no)", JSON.parse(childByName(drive, snap, "meta.json").content).docs.map((d) => d.id).sort(), ["bootstrap", "config", "workCalendar"].sort().filter((i) => i !== "none"));
  eq("los comentarios llevan el id de su tarea", JSON.parse(childByName(drive, snap, "comments.json").content).docs.map((d) => `${d.taskId}/${d.id}`), ["T1/c1", "T1/c2"]);
  eq("archivos: 2 referenciados (A1 también está en la papelera, no se cuenta dos veces); A1 se copia dentro de Drive y A2 (sin original) falla sin romper la copia", [s1.files.referenced, s1.files.copied, s1.files.failed], [2, 1, 1]);
  eq("…y el fallo queda anotado con su nombre", manifest.files.failed.map((f) => [f.id, f.name]), [["A2", "falta.pdf"]]);
  const mirror = [...drive.files.values()].find((f) => f.appProperties.backupOf === "A1");
  check("la copia del archivo está en «Copias de seguridad / Archivos», con su nombre, el rol «backup» y la marca de su original", mirror && drive.files.get(mirror.parent).name === "Archivos" && mirror.name === "pieza.step" && mirror.appProperties.role === "backup" && manifest.files.map.A1 === mirror.id && mirror.content === "STEPDATA");
  check("avisa de cada fase", ["start", "read", "comments", "files", "done"].every((s) => progress.includes(s)), progress);

  // segunda semana: no se vuelve a copiar lo ya copiado
  clock.t = new Date(2026, 11, 24, 9, 30);
  drive.log.length = 0;
  const s2 = await engine.runBackup({});
  eq("la semana siguiente los archivos ya copiados se reutilizan (no se copian otra vez)", [s2.files.copied, s2.files.reused, drive.log.filter((l) => l === "copy:A1").length], [0, 1, 0]);
  eq("…y hay dos copias de la base de datos", snapshotsIn(drive).map((f) => f.name).sort(), ["2026-12-17 09.30", "2026-12-24 09.30"]);

  // el listado
  const list = await engine.listBackups();
  eq("listBackups: la más reciente primero y con su manifiesto", [list.map((b) => b.name), list.every((b) => b.manifest && b.manifest.complete)], [["2026-12-24 09.30", "2026-12-17 09.30"], true]);
  await drive.ensureFolderPath([eng.BACKUP_ROOT, { key: "backup:2026-12-30T08:00:00.000Z", name: "2026-12-30 09.00" }]);
  const list2 = await engine.listBackups();
  eq("una carpeta sin manifiesto (copia cortada) sale como incompleta", [list2[0].name, list2[0].manifest], ["2026-12-30 09.00", null]);

  // retención: se conservan las últimas `keep`
  for (const day of [25, 26, 27]) { clock.t = new Date(2027, 0, day, 9, 30); await engine.runBackup({ keep: 3 }); }
  const alive = snapshotsIn(drive).map((f) => f.name).sort();
  eq("con keep = 3 solo quedan las 3 más recientes (por fecha de la copia; las viejas, también la incompleta, van a la papelera de Drive)", alive, ["2027-01-25 09.30", "2027-01-26 09.30", "2027-01-27 09.30"]);

  // restaurar
  clock.t = new Date(2027, 0, 28, 9, 30);
  await engine.runBackup({ keep: 12 });
  const backup = (await engine.listBackups()).find((b) => b.name === "2027-01-28 09.30");
  const memWriter = (existing = {}) => {
    const w = { existing: Object.fromEntries(Object.entries(existing).map(([k, v]) => [k, new Set(v)])), written: [], async existingIds(path) { return w.existing[path] || new Set(); }, async write(path, docs) { w.written.push({ path, docs }); return docs.length; } };
    return w;
  };
  const sum = (w, path) => (w.written.find((x) => x.path === path) || { docs: [] }).docs.map((d) => d.id);
  let w = memWriter({ projects: ["P2"], tasks: ["T2"] });
  let r = await engine.restore({ backup, collections: ["projects", "tasks"], mode: "missing", writer: w });
  eq("«solo lo que falta»: no toca lo que ya existe (P2, T2) y recupera lo demás, con los comentarios de la tarea recuperada", [sum(w, "projects"), sum(w, "tasks").sort(), sum(w, "tasks/T1/comments"), r.skippedExisting.projects, r.skippedExisting.tasks], [["P1"], ["T1", "T3"], ["c1", "c2"], 1, 1]);
  w = memWriter({ projects: ["P2"], tasks: ["T2", "T1"], "tasks/T1/comments": ["c1"] });
  r = await engine.restore({ backup, collections: ["tasks"], mode: "missing", writer: w });
  eq("si la tarea existe pero le faltan comentarios, se recuperan solo los que faltan", [sum(w, "tasks").sort(), sum(w, "tasks/T1/comments")], [["T3"], ["c2"]]);
  w = memWriter({ projects: ["P1", "P2"], tasks: ["T1", "T2", "T3"] });
  r = await engine.restore({ backup, collections: ["projects", "tasks"], mode: "overwrite", writer: w });
  eq("«volver a como estaba»: sobrescribe todo lo que hay en la copia (3 tareas, 2 proyectos y sus comentarios)", [sum(w, "tasks").sort(), sum(w, "projects").sort(), sum(w, "tasks/T1/comments")], [["T1", "T2", "T3"], ["P1", "P2"], ["c1", "c2"]]);
  w = memWriter({});
  r = await engine.restore({ backup, collections: ["projects", "tasks", "tags", "trash"], mode: "missing", projectId: "P1", writer: w });
  eq("un solo proyecto: su ficha y sus tareas (principal o adicional), con sus comentarios, y nada más (ni etiquetas ni papelera)", [sum(w, "projects"), sum(w, "tasks").sort(), sum(w, "tasks/T1/comments"), w.written.map((x) => x.path).sort()], [["P1"], ["T1", "T2"], ["c1", "c2"], ["projects", "tasks", "tasks/T1/comments"].sort()]);
  w = memWriter({});
  r = await engine.restore({ backup, collections: ["projects", "tasks", "users", "meta"], mode: "missing", writer: w });
  eq("los usuarios no se restauran (son cuentas de Firebase) y de los ajustes solo los permitidos (no bootstrap)", [w.written.some((x) => x.path === "users"), sum(w, "meta").sort()], [false, ["config", "workCalendar"]]);
  w = memWriter({});
  r = await engine.restore({ backup, collections: ["tasks"], mode: "missing", writer: w, dryRun: true });
  eq("vista previa: cuenta lo que se restauraría y no escribe nada", [r.dryRun, r.counts.tasks, r.counts.comments, w.written.length, r.files], [true, 3, 2, 0, null]);

  // archivos perdidos: el original de A1 se borra de Drive
  drive.files.get("A1").trashed = true;
  w = memWriter({});
  drive.log.length = 0;
  r = await engine.restore({ backup, collections: ["tasks"], mode: "missing", writer: w });
  const t1 = w.written.find((x) => x.path === "tasks").docs.find((d) => d.id === "T1");
  const newId = t1.data.attachments[0].driveId;
  check("si el original de un adjunto ya no existe se recupera desde la copia y la tarea restaurada apunta al nuevo archivo", newId !== "A1" && drive.files.get(newId).content === "STEPDATA" && drive.files.get(drive.files.get(newId).parent).name === "Archivos recuperados" && r.files.recovered === 1, [newId, r.files]);
  eq("un adjunto cuyo original y copia no existen se cuenta como perdido (A2), sin parar la restauración", [r.files.lost.map((l) => l.id), r.errors.length], [["A2"], 0]);
  eq("los adjuntos cuyo original sigue en Drive no se tocan", w.written.find((x) => x.path === "tasks").docs.find((d) => d.id === "T3").data.attachments[0].driveId, "A2");
  const bad = { async existingIds() { return new Set(); }, async write(path) { if (path === "tasks") throw new Error("permiso denegado"); return 1; } };
  r = await engine.restore({ backup, collections: ["projects", "tasks"], mode: "missing", writer: bad });
  eq("un error al escribir una colección se anota y se sigue con las demás", [r.errors.map((e) => `${e.path}: ${e.message}`), r.counts.projects], [["tasks: permiso denegado"], 2]);
  let msg = null; try { await engine.restore({ backup: { manifest: null }, collections: [], writer: w }); } catch (e) { msg = e.message; }
  eq("una copia incompleta no se puede restaurar", msg, "Esa copia está incompleta: no se puede restaurar.");
}

// fallos de la copia
{
  const drive = memDrive({ originals: { A1: { name: "pieza.step" } } });
  const engine = eng.createBackupEngine({ source: mkSource(baseData(), { tasks: "permission-denied" }), drive, now: () => new Date(2026, 11, 17, 9, 30) });
  let msg = null; try { await engine.runBackup({}); } catch (e) { msg = e.message; }
  check("si no se puede leer «tasks» la copia FALLA (no se da por hecha) y no deja manifiesto", /No se pudo leer «tasks»: permission-denied/.test(msg) && ![...drive.files.values()].some((f) => f.name === "manifest.json"), msg);
  const e2 = eng.createBackupEngine({ source: mkSource(baseData(), { cadNotes: "denegado", comments: "sin permiso", "meta/outlookBridge": "denegado" }), drive: memDrive({ originals: { A1: { name: "p" } } }), now: () => new Date(2026, 11, 17, 9, 30) });
  const s = await e2.runBackup({});
  eq("lo que no es crítico (notas, comentarios, un ajuste) se anota como omitido y la copia sigue", s.omitted.map((o) => o.name).sort(), ["cadNotes", "comments", "meta/outlookBridge"]);
  const ctl = new AbortController(); ctl.abort();
  let name = null; try { await eng.createBackupEngine({ source: mkSource(baseData()), drive: memDrive(), now: () => new Date() }).runBackup({ signal: ctl.signal }); } catch (e) { name = e.name; }
  eq("cancelar corta la copia (AbortError) antes de escribir el manifiesto", name, "AbortError");
}

// ================================================================ 4) el servicio: cuándo toca y un solo administrador a la vez
{
  const mkState = (init = null) => {
    const st = { doc: init, finished: [], async read() { return st.doc; }, async acquire({ uid, name, nowMs }) { const cur = eng.normalizeBackupState(st.doc); if (cur.running && nowMs - cur.running.since < eng.LEASE_MS) return { ok: false, state: cur }; st.doc = { ...(st.doc || {}), running: { by: uid, name, since: nowMs } }; return { ok: true, state: cur }; }, async finish(x) { st.finished.push(x); st.doc = { ...(st.doc || {}), running: null, ...(x.ok ? { lastSuccessAt: x.nowMs, lastError: null } : x.released ? {} : { lastError: x.error, lastAttemptAt: x.nowMs }) }; } };
    return st;
  };
  const NOW = Date.parse("2026-12-17T10:00:00Z");
  let state = mkState(), drive = memDrive({ originals: { A1: { name: "p.step" } } });
  let svc = svcMod.createBackupService({ source: mkSource(baseData()), drive, state, now: () => NOW, appVersion: "108" });
  let r = await svc.runIfDue({ uid: "U1", name: "Ana" });
  check("la primera vez toca: la hace, anota «en marcha» y al acabar la última copia buena", r.ok && r.summary.counts.tasks === 3 && state.finished.length === 1 && state.finished[0].ok && state.doc.lastSuccessAt === NOW && state.doc.running === null);
  r = await svc.runIfDue({ uid: "U1", name: "Ana" });
  eq("recién hecha, ya no toca (skipped: not-due) y no toca Drive", [r.ok, r.skipped, snapshotsIn(drive).length], [false, "not-due", 1]);
  svc = svcMod.createBackupService({ source: mkSource(baseData()), drive, state: mkState({ running: { by: "U2", name: "Berta", since: NOW - 60000 } }), now: () => NOW });
  r = await svc.runNow({ uid: "U1", name: "Ana" });
  eq("si otro administrador la está haciendo, no se pisan (skipped: running)", [r.ok, r.skipped], [false, "running"]);
  state = mkState();
  svc = svcMod.createBackupService({ source: mkSource(baseData(), { projects: "caído" }), drive: memDrive(), state, now: () => NOW });
  r = await svc.runNow({ uid: "U1", name: "Ana" });
  check("si falla se anota el error (para no reintentar en bucle y avisar en el panel) y se libera", !r.ok && /caído/.test(r.error) && state.finished[0].ok === false && /caído/.test(state.doc.lastError) && state.doc.running === null);
  svc = svcMod.createBackupService({ source: mkSource(baseData()), drive: memDrive(), state: mkState(), now: () => NOW, driveEnabled: () => false });
  r = await svc.runNow({ uid: "U1" });
  eq("con Drive apagado no se hace (y no se apunta nada)", [r.ok, /no está activado/.test(r.error)], [false, true]);
  state = mkState();
  svc = svcMod.createBackupService({ source: mkSource(baseData()), drive: memDrive(), state, now: () => NOW });
  const c = new AbortController(); c.abort();
  r = await svc.runNow({ uid: "U1", signal: c.signal });
  check("cancelar libera el «en marcha» sin contar como fallo ni como copia hecha", r.cancelled && state.finished[0].released && state.doc.lastSuccessAt === undefined && !state.doc.lastError);
}

// ================================================================ 5) el adaptador de Drive REAL (HTTP simulado) con el motor
{
  const GATEWAY = "https://script.google.com/macros/s/AKfycbTEST/exec";
  const json = (o, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, text: async () => JSON.stringify(o) });
  const db = { files: [], seq: 0, requests: [] };
  const put = (f) => { db.files.push(f); return f; };
  put({ id: "A1", name: "pieza.step", mimeType: "application/octet-stream", parents: ["ROOT"], appProperties: { chusy: "1", role: "file" }, content: "REAL-STEP" });
  const evalQuery = (q) => {
    const pairs = [...q.matchAll(/appProperties has \{ key='([^']+)' and value='((?:[^'\\]|\\.)*)' \}/g)].map((m) => [m[1], m[2].replace(/\\(.)/g, "$1")]);
    const parent = (q.match(/'([^']+)' in parents/) || [])[1];
    const notTrashed = /trashed\s*=\s*false/.test(q);
    return (f) => pairs.every(([k, v]) => f.appProperties && f.appProperties[k] === v) && (!parent || (f.parents || []).includes(parent)) && (!notTrashed || !f.trashed);
  };
  const fileIdOf = (u) => decodeURIComponent(u.pathname.split("/files/")[1].split("/")[0]);
  const fakeFetch = async (url, init = {}) => {
    if (url === GATEWAY) return json({ ok: true, token: "tok", carpetaId: "ROOT", expiraEnSegundos: 3000 });
    const u = new URL(url);
    const method = init.method || "GET";
    db.requests.push(`${method} ${u.pathname}`);
    if (method === "POST" && u.pathname.endsWith("/copy")) {
      const src = db.files.find((f) => f.id === fileIdOf(u));
      if (!src) return json({ error: { message: "File not found" } }, 404);
      const body = JSON.parse(init.body);
      const f = put({ ...src, id: `CP${++db.seq}`, name: body.name || src.name, parents: body.parents, appProperties: body.appProperties || {}, trashed: false });
      return json({ id: f.id });
    }
    if (method === "POST" && u.pathname.endsWith("/files")) { const f = put({ id: `FOLDER${++db.seq}`, ...JSON.parse(init.body) }); return json({ id: f.id }); }
    if (method === "PATCH") { const f = db.files.find((x) => x.id === fileIdOf(u)); if (!f) return json({}, 404); Object.assign(f, JSON.parse(init.body)); return json({ id: f.id }); }
    if (u.searchParams.get("alt") === "media") { const f = db.files.find((x) => x.id === fileIdOf(u)); return f && f.content !== undefined ? { ok: true, status: 200, headers: { get: () => String(f.content.length) }, blob: async () => new Blob([f.content]) } : json({}, 404); }
    if (u.pathname.endsWith("/files")) { const m = evalQuery(decodeURIComponent(u.searchParams.get("q") || "")); return json({ files: db.files.filter(m) }); }
    if (u.pathname.includes("/files/")) { const f = db.files.find((x) => x.id === fileIdOf(u)); return f ? json({ id: f.id, trashed: !!f.trashed }) : json({}, 404); }
    return json({}, 404);
  };
  class FakeXhr {
    constructor() { this.status = 0; this.responseText = ""; this.upload = {}; }
    open(m, url) { this.method = m; this.url = url; }
    setRequestHeader() {} getResponseHeader() { return null; } abort() {}
    send(body) {
      Promise.resolve(body.text()).then((text) => {
        const meta = JSON.parse(text.match(/\r\n\r\n(\{.*?\})\r\n--/s)[1]);
        const content = (text.match(/\r\n--[^\r\n]*\r\nContent-Type:[^\r\n]*\r\n\r\n(.*)\r\n--[^\r\n]*--\s*$/s) || [])[1];
        const f = put({ id: `UP${++db.seq}`, ...meta, content, createdTime: new Date().toISOString() });
        this.status = 200; this.responseText = JSON.stringify({ id: f.id, name: meta.name, mimeType: meta.mimeType }); this.onload();
      });
    }
  }
  const real = createDriveStorage({ getConfig: () => ({ enabled: true, gatewayUrl: GATEWAY }), getIdToken: async () => "id", fetchFn: fakeFetch, xhrFactory: () => new FakeXhr(), sleep: async () => {} });
  const b = real.backup;
  eq("fileState: «ok», «missing» (404) y «trashed»", [await b.fileState("A1"), await b.fileState("NOPE"), (db.files.find((f) => f.id === "A1").trashed = true, await b.fileState("A1"))], ["ok", "missing", "trashed"]);
  db.files.find((f) => f.id === "A1").trashed = false;
  const folder = await b.ensureFolderPath([{ key: "t1", name: "T1" }]);
  const up = await b.uploadText('{"hola":"mundo"}', { name: "prueba.json", folderPath: [{ key: "t1", name: "T1" }] });
  const upFile = db.files.find((f) => f.id === up.driveId);
  eq("uploadText sube un JSON con el rol «backup» dentro de la carpeta", [upFile.name, upFile.appProperties.role, upFile.parents], ["prueba.json", "backup", [folder.folderId]]);
  eq("readText lo lee de vuelta", await b.readText(up.driveId), '{"hola":"mundo"}');
  const listed = await b.listInFolder(folder.folderId);
  eq("listInFolder lista lo que hay en la carpeta (sin papelera)", listed.files.map((f) => f.name), ["prueba.json"]);
  const cp = await b.copyInto("A1", { parentId: folder.folderId, name: "copia.step", appProperties: { chusy: "1", role: "backup", backupOf: "A1" } });
  const cpFile = db.files.find((f) => f.id === cp);
  eq("copyInto copia dentro de Drive a otra carpeta, con otro nombre y marcas, sin bajar el archivo", [cpFile.parents, cpFile.name, cpFile.appProperties.backupOf, db.requests.includes("POST /drive/v3/files/A1/copy") || db.requests.some((r) => r.endsWith("/A1/copy"))], [[folder.folderId], "copia.step", "A1", true]);
  let code = null; try { await b.copyInto("NOPE", { parentId: folder.folderId }); } catch (e) { code = e.code; }
  eq("copiar un archivo que no existe da el error HTTP 404 de Drive", code, "drive_404");
  await b.trash([up.driveId]);
  check("trash manda a la papelera de Drive", db.files.find((f) => f.id === up.driveId).trashed === true);

  // el motor entero sobre el Drive «real»
  const data = baseData();
  data.tasks = data.tasks.filter((t) => t.id === "T1");
  const engine = eng.createBackupEngine({ source: mkSource(data), drive: b, now: () => new Date(2026, 11, 17, 9, 30), appVersion: "108" });
  const s = await engine.runBackup({});
  check("el motor hace una copia completa usando el adaptador real: sube los JSON, copia el adjunto dentro de Drive y escribe el manifiesto", s.files.copied === 1 && s.counts.tasks === 1 && db.files.some((f) => f.name === "manifest.json") && db.files.some((f) => f.appProperties && f.appProperties.backupOf === "A1" && f.name === "pieza.step"));
  const list = await engine.listBackups();
  eq("…y la lista sale de Drive con su manifiesto", [list.length, list[0].name, list[0].manifest.counts.tasks], [1, "2026-12-17 09.30", 1]);
  const sweep = await import("../js/cad-mesh-sweep.js");
  const plan = sweep.planMeshSweep({ files: db.files.filter((f) => f.appProperties && f.appProperties.chusy === "1").map((f) => ({ ...f, size: "10" })), now: Date.now() });
  check("el barrido de mallas ignora los archivos de la copia de seguridad (no los toma por STEP que mallar)", plan.todo.every((f) => !(f.appProperties && f.appProperties.role === "backup")));
}

// ================================================================ 6) el panel de administración
{
  if (!document.getElementById("modal-root")) { const r = document.createElement("div"); r.id = "modal-root"; document.body.appendChild(r); }
  if (!document.getElementById("toast-root")) { const r = document.createElement("div"); r.id = "toast-root"; document.body.appendChild(r); }
  const { openBackupModal } = await import("../js/components/backup-modal.js");
  const NOW = Date.now();
  let st = { lastSuccessAt: NOW - 8 * 86400000, lastSummary: { tasks: 120, projects: 9, bytes: 2 * 1048576, files: { referenced: 40, copied: 3 }, omitted: 0 } };
  const calls = [];
  const fakeBackups = [
    { folderId: "F2", name: "2026-12-24 09.30", key: "k2", manifest: { complete: true, counts: { tasks: 3, projects: 2, tags: 1 }, files: { referenced: 2 }, omitted: [] } },
    { folderId: "F1", name: "2026-12-17 09.30", key: "k1", manifest: null },
  ];
  const service = {
    readState: async () => eng.normalizeBackupState(st),
    runNow: async (o) => { calls.push(["run", o.name]); o.onProgress({ stage: "read", message: "Leyendo «tasks»…" }); st = { ...st, lastSuccessAt: NOW }; return { ok: true, summary: { name: "2026-12-31 10.00", counts: { tasks: 5, projects: 2, comments: 1 }, files: { referenced: 4, copied: 1, reused: 3, failed: 0 }, omitted: [], pruned: 0 } }; },
    listBackups: async () => fakeBackups,
    readParts: async () => [{ id: "P1", data: { name: "Cabina" } }, { id: "P2", data: { name: "Aaa" } }],
    restore: async (o) => { calls.push(["restore", o.dryRun, o.mode, o.projectId, [...o.collections].join()]); return { counts: { tasks: 3, comments: 2 }, skippedExisting: { tasks: 1 }, files: { recovered: 1, lost: [] }, errors: [] }; },
  };
  const handle = await openBackupModal({ currentUser: { uid: "U1", name: "Ana" }, deps: { service } });
  const status = $("#bk-status").textContent;
  check("el panel dice cuándo fue la última copia, qué llevaba y que toca ya (hace 8 días)", /Última copia buena/.test(status) && /120 tareas, 9 proyectos, 40 archivos \(3 nuevos\)/.test(status) && /toca ya/.test(status) && /2\.0 MB/.test(status), status);
  eq("los ajustes se muestran (activada, cada 7 días, últimas 12)", [$("#bk-enabled").checked, $("#bk-every").value, $("#bk-keep").value], [true, "7", "12"]);
  click($("#bk-run")); await tick(30);
  check("«Hacer una copia ahora» la lanza con el nombre de quien la pide y enseña el resultado y la fecha nueva", calls[0][0] === "run" && calls[0][1] === "Ana" && /Copia hecha: <b>2026-12-31 10.00<\/b>|Copia hecha/.test($("#bk-result").textContent) && /4 archivos \(1 copiados ahora, 3 ya estaban\)/.test($("#bk-result").textContent) && !/toca ya/.test($("#bk-status").textContent));
  click($("#bk-list")); await tick(20);
  eq("«Ver las copias»: la completa se puede elegir y la incompleta sale avisada", [$$("input[name=bk-pick]").length, /incompleta/.test($("#bk-backups").textContent)], [1, true]);
  $("input[name=bk-pick]").checked = true; $("input[name=bk-pick]").dispatchEvent(new window.Event("change", { bubbles: true })); await tick(20);
  const box = $("#bk-restore");
  check("al elegir una copia salen las colecciones restaurables (sin usuarios), los modos y los proyectos en orden alfabético", box.hidden === false && $$("[data-col]", box).length === 8 && !$$("[data-col]", box).some((c) => c.dataset.col === "users") && $("[name=bk-mode]:checked", box).value === "missing" && $$("#bk-project option", box).map((o) => o.textContent).join("|") === "— todos —|Aaa|Cabina");
  eq("«Ajustes (meta)» no viene marcado por defecto; lo demás sí", [$("[data-col=meta]", box).checked, $("[data-col=tasks]", box).checked], [false, true]);
  $("#bk-project").value = "P1";
  click($("#bk-preview")); await tick(20);
  eq("«Ver qué se restauraría» pide una vista previa (dryRun) del proyecto elegido y enseña los números", [calls[1].slice(0, 4), /Tareas \(con sus comentarios\): 3 \(1 ya existían\)/.test($("#bk-result").textContent)], [["restore", true, "missing", "P1"], true]);
  $("[name=bk-mode][value=overwrite]").checked = true;
  click($("#bk-do")); await tick(20);
  eq("«Restaurar» pide confirmación y restaura de verdad con el modo elegido", [calls[2].slice(0, 4), /Restaurado/.test($("#bk-result").textContent), /1 archivos recuperados/.test($("#bk-result").textContent)], [["restore", false, "overwrite", "P1"], true, true]);
  let asked = null; window.confirm = (m) => { asked = m; return false; };
  click($("#bk-do")); await tick(10);
  check("el modo «volver a como estaba» avisa de que se pierden los cambios posteriores; si se dice que no, no se restaura", /SOBRESCRIBIR/.test(asked) && calls.length === 3);
  window.confirm = () => true;
  handle.close();
  check("el panel se cierra", !$(".bk-modal"));
  const side = read("js/components/sidebar.js") + read("js/app.js");
  check("el menú del administrador tiene «Copias de seguridad» y app.js la lanza sola (un rato después de entrar, solo un admin) con runIfDue", /label: "Copias de seguridad"[^}]*onOpenBackup/.test(side) && /scheduleAutoBackup\(\);/.test(side) && /service\.runIfDue\(/.test(side));
}

// ================================================================ 7) transición suave del cubo
let THREE = null, occt = null;
try { THREE = await import("three"); occt = await createRequire(import.meta.url)("occt-import-js")(); } catch (e) { console.log("  (pruebas con STEP reales omitidas: faltan `three` y `occt-import-js`; ejecuta npm install)"); }
if (THREE && occt) {
  const viewer = await import("../js/components/cad-viewer-modal.js");
  let lastCamera = null;
  class FakeRenderer {
    constructor() { this.domElement = document.createElement("canvas"); this.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }); this.clippingPlanes = []; }
    setPixelRatio() {} setSize() {} render(scene, camera) { lastCamera = camera; } dispose() {} forceContextLoss() {}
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
  const open = async (extra = {}) => { const h = viewer.openCadViewerModal({ file: new File([readBin("tests/fixtures/ensamblaje.step")], "ensamblaje.step"), deps: { loadEngine, cacheStore: null, ...extra } }); await h.ready; await tick(80); return h; };
  const offset = () => { const t = new THREE.Vector3(); return lastCamera.position.clone().sub(t).length(); };
  const dirNow = () => { const c = new THREE.Box3().setFromObject(lastScene).getCenter(new THREE.Vector3()); return lastCamera.position.clone().sub(c).normalize(); };
  let lastScene = null;
  // el centro del modelo: se saca de la cámara de la vista inicial (target = centro)
  const mkPtr = (type, x, y) => { const ev = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 }); Object.defineProperty(ev, "pointerType", { value: "mouse" }); Object.defineProperty(ev, "pointerId", { value: 1 }); return ev; };

  // sin transición (motor de pruebas): salta al instante, como siempre
  let h = await open();
  click($('.cad-cube__face[data-cube-view="front"]')); await tick(30);
  const frontPos = lastCamera.position.clone();
  click($('.cad-cube__face[data-cube-view="side"]')); await tick(30);
  const rightPos = lastCamera.position.clone();
  check("con el motor de pruebas la vista cambia al instante (sin animación salvo que se pida)", frontPos.distanceTo(rightPos) > 1);
  h.close(); clearBody();

  // con transición
  h = await open({ viewAnimMs: 300 });
  click($('.cad-cube__face[data-cube-view="front"]')); await tick(450);
  const from = lastCamera.position.clone();
  click($('.cad-cube__face[data-cube-view="side"]'));
  await tick(25);
  const early = lastCamera.position.clone();
  await tick(110);
  const mid = lastCamera.position.clone();
  await tick(400);
  const end = lastCamera.position.clone();
  const total = from.distanceTo(end);
  check("con viewAnimMs la cámara NO salta: a los ~25 ms apenas se ha movido, a mitad va por el camino y al final llega a la vista nueva", total > 1 && early.distanceTo(from) < total * 0.5 && mid.distanceTo(from) > 0.05 * total && mid.distanceTo(end) > 0.02 * total && end.distanceTo(rightPos) < 1e-3 * Math.max(1, rightPos.length()), [total, early.distanceTo(from), mid.distanceTo(from), end.distanceTo(rightPos)]);
  check("durante el giro la cámara sigue a la misma distancia del centro (gira alrededor, no cruza por dentro)", (() => { const c = new THREE.Vector3(); const r0 = from.distanceTo(c), r1 = end.distanceTo(c); return Math.abs(mid.distanceTo(c) - r0) < 0.35 * Math.max(r0, r1); })());
  // se corta si se toca el 3D
  click($('.cad-cube__face[data-cube-view="top"]'));
  await tick(60);
  const midTop = lastCamera.position.clone();
  $(".cad-viewer-stage").dispatchEvent(mkPtr("pointerdown", 400, 300));
  await tick(450);
  const afterTouch = lastCamera.position.clone();
  check("tocar el 3D en mitad de la transición la corta: la cámara se queda donde estaba (no sigue hasta la vista)", afterTouch.distanceTo(midTop) < 0.2 * Math.max(1, midTop.length()));
  // reducir movimiento
  window.matchMedia = (q) => ({ matches: /reduce/.test(q), addEventListener() {}, removeEventListener() {} });
  click($('.cad-cube__face[data-cube-view="front"]')); await tick(30);
  const frontAgain = lastCamera.position.clone();
  click($('.cad-cube__face[data-cube-view="back"]')); await tick(30);
  check("con «reducir movimiento» en el sistema no hay transición (cambia al instante)", frontAgain.distanceTo(lastCamera.position) > 1 && lastCamera.position.z < 0);
  delete window.matchMedia;
  h.close(); clearBody();
}

// ================================================================ 8) entrega
{
  const pkg = JSON.parse(read("package.json"));
  eq("package.json: versión 108.0.0", pkg.version, "108.0.0");
  const html = read("index.html");
  check("index.html: los 15 <link> con ?v=108 y ninguno con otra versión", (html.match(/\?v=108"/g) || []).length === 15 && !/\.css\?v=(?!108)\d+/.test(html));
  const wn = read("js/whats-new.js");
  const sect = wn.slice(wn.indexOf("id: 108,"), wn.indexOf("id: 107,"));
  check("Novedades: entrada id 108 (la más reciente) con la copia de seguridad y la transición del cubo", wn.indexOf("id: 108,") > 0 && wn.indexOf("id: 108,") < wn.indexOf("id: 107,") && /copia de seguridad/i.test(sect) && /transición/i.test(sect));
  const readme = read("README.md");
  check("README: sección 3.42, historial v107 → v108 y los módulos nuevos", /### 3\.42 [^\n]*\(v108\)/.test(readme) && /v107 → v108 \(Chusy-108\.zip\)/.test(readme) && ["backup-codec.js", "backup-engine.js", "backup-service.js", "data/backup.js", "backup-modal.js", "meta/backup", "viewAnimMs", "Archivos recuperados"].every((t) => readme.includes(t)));
  const rules = read("firestore.rules");
  check("firestore.rules: meta/backup solo admin y el admin puede recrear piezas, notas y papelera al restaurar", /match \/meta\/backup \{\s*allow read, write: if isAdmin\(\);/.test(rules) && /createdBy == request\.auth\.uid \|\| isAdmin\(\)\)/.test(rules) && /authorId == request\.auth\.uid \|\| isAdmin\(\)\)/.test(rules) && /deletedBy == request\.auth\.uid \|\| isAdmin\(\)\)/.test(rules));
  check("tests/run-all.mjs menciona la v108", /v108/.test(read("tests/run-all.mjs")));
  const r = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs pasa", r.status === 0, (r.stdout + r.stderr).slice(-300));
}

done("v108 · Copia de seguridad semanal en Drive (motor, restauración, panel) y transición suave del cubo");
