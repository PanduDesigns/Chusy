// ============================================================================
// Copia de seguridad semanal en Drive (v108) — el MOTOR. Sin Firebase ni DOM: todo lo de fuera se le inyecta (como drive-storage.js)
// y así se prueba en Node con un Firestore y un Drive de mentira. El enlace con el Firestore real está en data/backup.js y con el
// Drive real en drive-service.js (`driveService.backup`).
//
// Qué guarda cada copia (una carpeta `Copias de seguridad / AAAA-MM-DD HH.mm` dentro de «Chusy - archivos» en Drive):
//   · la base de datos: projects, tasks, users, tags, cadParts, cadNotes, quickCreateProducts, trash, los comentarios de cada tarea
//     (`comments`) y los documentos de ajustes de `meta` — un JSON por colección (troceado en partes de ~3,5 MB si es grande) con los
//     tipos de Firestore conservados (backup-codec.js);
//   · `manifest.json`, lo ÚLTIMO que se escribe: sin él la copia está incompleta y no se ofrece para restaurar. Lleva los recuentos, las
//     partes, lo que no se pudo leer y el mapa de archivos;
//   · los archivos (adjuntos de Drive): se COPIAN dentro de Drive (sin bajarlos) a `Copias de seguridad / Archivos`, una sola vez cada
//     uno — los de las semanas siguientes se reutilizan — y NUNCA se borran solos: son la red de seguridad si alguien borra el original.
// Se conservan las últimas `keep` copias de la base de datos (las más viejas van a la papelera de Drive).
//
// Restaurar (`restore`): elige colecciones, «solo lo que falta» o «volver a como estaba», y opcionalmente un solo proyecto. Los archivos
// cuyo original ya no existe se vuelven a copiar desde la copia y se actualizan los adjuntos de lo que se restaura.
//
// Dependencias inyectadas:
//   source  { readCollection(name) → [{id,data}], readComments(taskId) → [{id,data}], readDoc(collection, id) → {id,data} | null }
//   drive   { ensureFolderPath(path) → {folderId}, uploadText(text,{name,folderPath,appProps}) → {driveId}, listInFolder(folderId) → {files,complete},
//             copyInto(srcId,{parentId,name,appProperties}) → id, readText(id) → string, fileState(id) → "ok"|"trashed"|"missing", trash(ids) }
//   writer  (solo restaurar) { existingIds(path) → Set, write(path, docs) → n }   con `path` = «tasks», «tasks/<id>/comments», «meta»…
// ============================================================================
import { encodeValue, collectDriveAttachments, remapDriveIds, chunkDocs, CODEC_VERSION } from "./backup-codec.js";

export const BACKUP_ROOT = { key: "backups", name: "Copias de seguridad" };
export const BACKUP_FILES_FOLDER = { key: "backups:files", name: "Archivos" };
export const BACKUP_RECOVERED_FOLDER = { key: "backups:recovered", name: "Archivos recuperados" };
export const SNAPSHOT_KEY_PREFIX = "backup:";

export const BACKUP_COLLECTIONS = ["projects", "tasks", "users", "tags", "cadParts", "cadNotes", "quickCreateProducts", "trash"];
/** Sin estas dos no hay copia: si no se pueden leer, la copia falla (y no cuenta como hecha). */
export const CRITICAL_COLLECTIONS = ["projects", "tasks"];
export const BACKUP_META_IDS = ["bootstrap", "config", "asanaUserMap", "asanaImportIndex", "quickCreate", "driveStorage", "workCalendar", "ordersAccess", "partsViewerAccess", "outlookBridge"];
/** Qué se puede restaurar: `users` no (las cuentas son de Firebase Authentication y las reglas no dejan crear perfiles ajenos) ni los contadores de ID. */
export const RESTORABLE_COLLECTIONS = ["projects", "tasks", "tags", "cadParts", "cadNotes", "quickCreateProducts", "trash", "meta"];
export const RESTORABLE_META_IDS = ["config", "asanaUserMap", "asanaImportIndex", "quickCreate", "driveStorage", "workCalendar", "ordersAccess", "partsViewerAccess"];
export const COLLECTION_LABELS = {
  projects: "Proyectos", tasks: "Tareas (con sus comentarios)", users: "Usuarios", tags: "Etiquetas", cadParts: "Piezas del visor", cadNotes: "Notas del visor 3D",
  quickCreateProducts: "Productos de Creación Rápida", trash: "Papelera", meta: "Ajustes (calendario laboral, accesos, Drive…)", comments: "Comentarios",
};

export const DEFAULT_EVERY_DAYS = 7;
export const DEFAULT_KEEP = 12;
export const LEASE_MS = 45 * 60 * 1000; // una copia «en marcha» que no da señales en 45 min se da por muerta (se cerró la pestaña)
export const RETRY_AFTER_ERROR_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const noop = () => {};
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const reasonOf = (e) => (e && e.message ? String(e.message) : String(e || "error"));

// ---------------------------------------------------------------- estado y cuándo toca
export function normalizeBackupState(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);
  const running = r.running && typeof r.running === "object" && num(r.running.since) !== null ? { by: String(r.running.by || ""), name: String(r.running.name || ""), since: Number(r.running.since) } : null;
  return {
    enabled: r.enabled !== false,
    everyDays: clamp(Math.round(num(r.everyDays) ?? DEFAULT_EVERY_DAYS), 1, 60),
    keep: clamp(Math.round(num(r.keep) ?? DEFAULT_KEEP), 2, 60),
    lastSuccessAt: num(r.lastSuccessAt),
    lastAttemptAt: num(r.lastAttemptAt),
    lastError: typeof r.lastError === "string" && r.lastError ? r.lastError : null,
    lastSummary: r.lastSummary && typeof r.lastSummary === "object" ? r.lastSummary : null,
    running,
  };
}

/** ¿Toca hacer la copia ahora? Cada `everyDays` días desde la última buena; tras un fallo se espera 6 h antes de reintentar; nunca dos a la vez. */
export function isBackupDue(state, nowMs, { driveEnabled = true } = {}) {
  const s = normalizeBackupState(state);
  if (!driveEnabled || !s.enabled) return false;
  if (s.running && nowMs - s.running.since < LEASE_MS) return false;
  if (s.lastError && s.lastAttemptAt !== null && nowMs - s.lastAttemptAt < RETRY_AFTER_ERROR_MS) return false;
  if (s.lastSuccessAt === null) return true;
  return nowMs - s.lastSuccessAt >= s.everyDays * DAY_MS;
}

/** Cuándo toca la próxima (ms), o null si está apagada. */
export function nextBackupAt(state) {
  const s = normalizeBackupState(state);
  if (!s.enabled) return null;
  return s.lastSuccessAt === null ? null : s.lastSuccessAt + s.everyDays * DAY_MS;
}

const pad = (n) => String(n).padStart(2, "0");
/** «2026-12-17 09.30» (hora local): el nombre de la carpeta de la copia. */
export function snapshotName(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
}

/** Los documentos `meta/projectCounter-YY` de los años 2026 … el que viene. */
export function metaIdsFor(date) {
  const year = (date instanceof Date ? date : new Date(date)).getFullYear();
  const ids = [...BACKUP_META_IDS];
  for (let y = 2026; y <= year + 1; y++) ids.push(`projectCounter-${String(y % 100).padStart(2, "0")}`);
  return ids;
}

async function pool(items, limit, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; await fn(items[i], i); }
  });
  await Promise.all(workers);
}

/** ¿Esta tarea es del proyecto (principal o adicional)? Sobre datos ya codificados. */
export function taskBelongsToProject(data, projectId) {
  if (!data || !projectId) return false;
  return data.projectId === projectId || (Array.isArray(data.extraProjectIds) && data.extraProjectIds.includes(projectId));
}

export function createBackupEngine({ source, drive, now = () => new Date(), appVersion = "", by = "" } = {}) {
  const abortIf = (signal) => { if (signal && signal.aborted) { const e = new Error("Copia cancelada."); e.name = "AbortError"; throw e; } };

  // ------------------------------------------------------------ hacer la copia
  async function runBackup({ onProgress = noop, signal = null, keep = DEFAULT_KEEP } = {}) {
    const started = now() instanceof Date ? now() : new Date(now());
    const t0 = started.getTime();
    const snapName = snapshotName(started);
    const snapPath = [BACKUP_ROOT, { key: `${SNAPSHOT_KEY_PREFIX}${started.toISOString()}`, name: snapName }];
    onProgress({ stage: "start", message: "Preparando la carpeta de la copia en Drive…" });
    const snap = await drive.ensureFolderPath(snapPath);
    abortIf(signal);

    const parts = {}, counts = {}, omitted = [];
    const attachments = new Map();
    let bytes = 0;

    const putParts = async (name, docs) => {
      const chunks = chunkDocs(docs);
      const out = [];
      for (let i = 0; i < chunks.length; i++) {
        abortIf(signal);
        const fileName = chunks.length === 1 ? `${name}.json` : `${name}.${String(i + 1).padStart(3, "0")}.json`;
        const text = JSON.stringify({ format: 1, collection: name, docs: chunks[i] });
        const up = await drive.uploadText(text, { name: fileName, folderPath: snapPath, appProps: { kind: "backup-part" } });
        bytes += text.length;
        out.push({ name: fileName, id: up.driveId, docs: chunks[i].length });
      }
      return out;
    };

    let taskIds = [];
    for (const name of BACKUP_COLLECTIONS) {
      abortIf(signal);
      onProgress({ stage: "read", message: `Leyendo «${name}»…`, collection: name });
      let raw;
      try { raw = await source.readCollection(name); } catch (e) {
        if (CRITICAL_COLLECTIONS.includes(name)) throw new Error(`No se pudo leer «${name}»: ${reasonOf(e)}`);
        omitted.push({ name, reason: reasonOf(e) });
        continue;
      }
      const docs = raw.map((d) => ({ id: d.id, data: encodeValue(d.data) }));
      counts[name] = docs.length;
      docs.forEach((d) => collectDriveAttachments(d.data, attachments));
      if (name === "tasks") taskIds = docs.map((d) => d.id);
      parts[name] = await putParts(name, docs);
    }

    // comentarios: una subcolección por tarea
    const comments = [];
    let commentFailures = 0;
    await pool(taskIds, 6, async (taskId, i) => {
      abortIf(signal);
      try { (await source.readComments(taskId)).forEach((c) => comments.push({ taskId, id: c.id, data: encodeValue(c.data) })); } catch (e) { commentFailures++; }
      if (i % 40 === 0) onProgress({ stage: "comments", message: `Leyendo comentarios (${i + 1}/${taskIds.length})…`, done: i + 1, total: taskIds.length });
    });
    if (commentFailures) omitted.push({ name: "comments", reason: `${commentFailures} tareas sin poder leer sus comentarios` });
    comments.sort((a, b) => (a.taskId + a.id < b.taskId + b.id ? -1 : 1));
    counts.comments = comments.length;
    parts.comments = await putParts("comments", comments);

    // ajustes (meta)
    onProgress({ stage: "read", message: "Leyendo los ajustes…", collection: "meta" });
    const metaDocs = [];
    for (const id of metaIdsFor(started)) {
      abortIf(signal);
      try { const d = await source.readDoc("meta", id); if (d) metaDocs.push({ id, data: encodeValue(d.data) }); } catch (e) { omitted.push({ name: `meta/${id}`, reason: reasonOf(e) }); }
    }
    counts.meta = metaDocs.length;
    parts.meta = await putParts("meta", metaDocs);

    // archivos: copia dentro de Drive, una vez cada uno
    const referenced = [...attachments.values()];
    onProgress({ stage: "files", message: `Comprobando ${referenced.length} archivos…`, done: 0, total: referenced.length });
    const mirror = await drive.ensureFolderPath([BACKUP_ROOT, BACKUP_FILES_FOLDER]);
    const listing = await drive.listInFolder(mirror.folderId);
    const mirrored = new Map();
    for (const f of listing.files || []) { const o = f.appProperties && f.appProperties.backupOf; if (o) mirrored.set(o, f.id); }
    const fileMap = {};
    referenced.forEach((a) => { if (mirrored.has(a.id)) fileMap[a.id] = mirrored.get(a.id); });
    const todo = referenced.filter((a) => !mirrored.has(a.id));
    const failed = [];
    let copied = 0;
    await pool(todo, 4, async (a) => {
      abortIf(signal);
      try {
        fileMap[a.id] = await drive.copyInto(a.id, { parentId: mirror.folderId, name: a.name || undefined, appProperties: { chusy: "1", role: "backup", backupOf: a.id, backupAt: started.toISOString() } });
        copied++;
      } catch (e) { failed.push({ id: a.id, name: a.name, reason: reasonOf(e) }); }
      onProgress({ stage: "files", message: `Copiando archivos (${copied + failed.length}/${todo.length})…`, done: copied + failed.length, total: todo.length });
    });

    const finished = now() instanceof Date ? now() : new Date(now());
    const manifest = {
      format: 1, codec: CODEC_VERSION, app: String(appVersion || ""), name: snapName, createdAt: started.toISOString(), finishedAt: finished.toISOString(), by: String(by || ""),
      counts, parts, omitted,
      files: { referenced: referenced.length, copied, reused: referenced.length - todo.length, failed, map: fileMap },
      bytes, complete: true,
    };
    abortIf(signal);
    await drive.uploadText(JSON.stringify(manifest), { name: "manifest.json", folderPath: snapPath, appProps: { kind: "backup-manifest" } });

    // retención: las últimas `keep` copias
    let pruned = 0;
    try {
      const list = await listSnapshotFolders();
      if (list.complete) {
        const old = list.folders.slice(Math.max(2, keep));
        if (old.length) { await drive.trash(old.map((f) => f.id)); pruned = old.length; }
      }
    } catch (e) { omitted.push({ name: "limpieza", reason: reasonOf(e) }); }

    onProgress({ stage: "done", message: "Copia terminada." });
    return {
      name: snapName, folderId: snap.folderId, createdAt: manifest.createdAt, durationMs: finished.getTime() - t0, bytes, pruned,
      counts, omitted, files: { referenced: referenced.length, copied, reused: manifest.files.reused, failed: failed.length },
    };
  }

  // ------------------------------------------------------------ listar y leer copias
  async function listSnapshotFolders() {
    const root = await drive.ensureFolderPath([BACKUP_ROOT]);
    const res = await drive.listInFolder(root.folderId);
    const folders = (res.files || [])
      .filter((f) => f.mimeType === "application/vnd.google-apps.folder" && f.appProperties && String(f.appProperties.folder || "").startsWith(SNAPSHOT_KEY_PREFIX))
      .map((f) => ({ id: f.id, name: f.name, key: f.appProperties.folder }))
      .sort((a, b) => (a.key < b.key ? 1 : -1)); // la más reciente primero
    return { folders, complete: res.complete !== false };
  }

  /** Las copias que hay en Drive (la más reciente primero): `{ folderId, name, key, manifest | null }` — sin manifiesto = incompleta. */
  async function listBackups() {
    const { folders } = await listSnapshotFolders();
    const out = [];
    await pool(folders, 4, async (f, i) => {
      let manifest = null;
      try {
        const inside = await drive.listInFolder(f.id);
        const m = (inside.files || []).find((x) => x.name === "manifest.json");
        if (m) manifest = JSON.parse(await drive.readText(m.id));
      } catch (e) { manifest = null; }
      out[i] = { folderId: f.id, name: f.name, key: f.key, manifest: manifest && manifest.complete ? manifest : null };
    });
    return out;
  }

  async function readParts(backup, name) {
    const docs = [];
    for (const p of (backup.manifest && backup.manifest.parts && backup.manifest.parts[name]) || []) {
      const json = JSON.parse(await drive.readText(p.id));
      docs.push(...(json.docs || []));
    }
    return docs;
  }

  // ------------------------------------------------------------ restaurar
  /**
   * `collections`: lo que se restaura (de RESTORABLE_COLLECTIONS). `mode`: «missing» (solo lo que ahora no existe) | «overwrite» (vuelve a como estaba en la copia;
   * no borra lo creado después). `projectId`: solo ese proyecto y sus tareas (con sus comentarios). `dryRun`: cuenta sin escribir ni copiar archivos.
   */
  async function restore({ backup, collections = [], mode = "missing", projectId = null, writer, dryRun = false, onProgress = noop, signal = null } = {}) {
    if (!backup || !backup.manifest) throw new Error("Esa copia está incompleta: no se puede restaurar.");
    const want = new Set(collections);
    const plan = []; // { path, docs }
    const counts = {}, skippedExisting = {};
    const addPlan = async (path, label, docs) => {
      let todo = docs;
      if (mode === "missing") {
        const existing = await writer.existingIds(path);
        todo = docs.filter((d) => !existing.has(d.id));
        skippedExisting[label] = (skippedExisting[label] || 0) + docs.length - todo.length;
      }
      counts[label] = (counts[label] || 0) + todo.length;
      if (todo.length) plan.push({ path, docs: todo });
      return todo;
    };

    for (const name of ["projects", "tasks", "tags", "cadParts", "cadNotes", "quickCreateProducts", "trash"]) {
      if (!want.has(name)) continue;
      abortIf(signal);
      if (projectId && name !== "projects" && name !== "tasks") continue;
      onProgress({ stage: "plan", message: `Leyendo «${name}» de la copia…` });
      let docs = await readParts(backup, name);
      if (projectId) docs = name === "projects" ? docs.filter((d) => d.id === projectId) : docs.filter((d) => taskBelongsToProject(d.data, projectId));
      const toWrite = await addPlan(name, name, docs);
      if (name === "tasks") {
        const scope = new Set(docs.map((d) => d.id));
        const all = (await readParts(backup, "comments")).filter((c) => scope.has(c.taskId));
        const byTask = new Map();
        all.forEach((c) => { if (!byTask.has(c.taskId)) byTask.set(c.taskId, []); byTask.get(c.taskId).push({ id: c.id, data: c.data }); });
        const written = new Set(toWrite.map((d) => d.id));
        for (const [taskId, list] of byTask) {
          // tarea nueva: todos sus comentarios; tarea que ya existía: los que falten (o todos, al sobrescribir)
          if (mode === "missing" && written.has(taskId)) { counts.comments = (counts.comments || 0) + list.length; plan.push({ path: `tasks/${taskId}/comments`, docs: list }); }
          else await addPlan(`tasks/${taskId}/comments`, "comments", list);
        }
      }
    }
    if (want.has("meta") && !projectId) {
      const docs = (await readParts(backup, "meta")).filter((d) => RESTORABLE_META_IDS.includes(d.id));
      await addPlan("meta", "meta", docs);
    }

    const result = { dryRun: !!dryRun, mode, counts, skippedExisting, files: null, errors: [] };
    if (dryRun) return result;

    // archivos cuyo original ya no está: se vuelven a copiar desde la copia
    const refs = new Map();
    plan.forEach((p) => p.docs.forEach((d) => collectDriveAttachments(d.data, refs)));
    const idMap = new Map();
    const filesInfo = { checked: refs.size, recovered: 0, lost: [] };
    const map = (backup.manifest.files && backup.manifest.files.map) || {};
    let recoveredFolderId = null;
    const ids = [...refs.values()];
    await pool(ids, 6, async (a, i) => {
      abortIf(signal);
      let state = "ok";
      try { state = await drive.fileState(a.id); } catch (e) { state = "ok"; } // sin poder comprobarlo no se toca
      if (state === "ok") return;
      const mirrorId = map[a.id];
      if (!mirrorId) { filesInfo.lost.push({ id: a.id, name: a.name, reason: "no estaba en la copia" }); return; }
      try {
        if (!recoveredFolderId) recoveredFolderId = (await drive.ensureFolderPath([BACKUP_ROOT, BACKUP_RECOVERED_FOLDER])).folderId;
        const newId = await drive.copyInto(mirrorId, { parentId: recoveredFolderId, name: a.name || undefined, appProperties: { chusy: "1", role: "file", recoveredFrom: a.id } });
        idMap.set(a.id, newId); filesInfo.recovered++;
      } catch (e) { filesInfo.lost.push({ id: a.id, name: a.name, reason: reasonOf(e) }); }
      if (i % 10 === 0) onProgress({ stage: "files", message: `Recuperando archivos (${i + 1}/${ids.length})…`, done: i + 1, total: ids.length });
    });
    result.files = filesInfo;

    let n = 0;
    const total = plan.reduce((s, p) => s + p.docs.length, 0);
    for (const p of plan) {
      abortIf(signal);
      try {
        const docs = idMap.size ? p.docs.map((d) => ({ id: d.id, data: remapDriveIds(d.data, idMap) })) : p.docs;
        await writer.write(p.path, docs);
      } catch (e) { result.errors.push({ path: p.path, message: reasonOf(e) }); }
      n += p.docs.length;
      onProgress({ stage: "write", message: `Escribiendo ${n}/${total}…`, done: n, total });
    }
    onProgress({ stage: "done", message: "Restauración terminada." });
    return result;
  }

  return { runBackup, listBackups, readParts, restore };
}
