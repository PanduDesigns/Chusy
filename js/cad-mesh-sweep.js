// ============================================================================
// Barrido de mallas 3D (v103): comprueba qué STEP de Drive aún no tienen su malla precalculada (cad-mesh-file.js), la calcula en este ordenador y la sube.
// Lo lanza el administrador al entrar (js/mesh-service.js) o a mano desde «Archivos en Google Drive».
//
// SIN Firestore: se trabaja solo con Drive (lista de archivos de Chusy + lista de mallas), así que repasar miles de archivos no gasta ni una lectura del cupo
// de Firestore y no hay que tocar los adjuntos de ninguna tarea. Cada malla lleva en Drive `appProperties { role: "mesh", src: <id del STEP>, srcSize, mv }`:
// el visor la encuentra preguntando por `src` y una malla de un formato viejo (`mv` distinto) cuenta como «falta».
//
//   planMeshSweep({ files, complete, now, failed })   → { todo, upToDate, tooBig, recentlyFailed, trash } (puro)
//   runMeshSweep({ storage, bake, … })                → resumen; un STEP a la vez, de mayor a menor (los pesados son los que tumban la tablet)
//   createFailureStore(localStorage)                  recuerda los STEP que no se pudieron mallar para no reintentarlos en cada entrada
//
// Limpieza (solo si la lista de Drive llegó ENTERA, para no borrar nada por un listado cortado): mallas cuyo STEP ya no existe (con 24 h de margen) y mallas
// repetidas o de formato viejo cuando ya hay otra buena (con 1 h de margen, por si dos administradores calcularon la misma a la vez).
// ============================================================================
import { MESH_FILE_VERSION, MESH_FILE_ROLE } from "./cad-mesh-file.js";
import { isBakeableStepName } from "./cad-mesh-bake.js";
import { CAD_MAX_FILE_BYTES } from "./cad-engine.js";

export const MESH_ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;
export const MESH_DUPLICATE_MIN_AGE_MS = 60 * 60 * 1000;
export const MESH_FAILURE_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
export const MESH_FAILED_KEY = "chusy_mesh_failed";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const IGNORED_ROLES = new Set(["thumb", "test", "folder", "backup"]); // v108: las copias de seguridad (JSON y copias de archivos) no son STEP que haya que mallar

const roleOf = (f) => (f && f.appProperties && f.appProperties.role) || "file";
const srcOf = (f) => (f && f.appProperties && f.appProperties.src) || "";
const isCurrentMesh = (f, version = MESH_FILE_VERSION) => !!f && f.appProperties && String(f.appProperties.mv) === String(version);
const ageOf = (f, now) => { const t = Date.parse(f && f.createdTime); return Number.isFinite(t) ? now - t : 0; }; // sin fecha: «recién creado» (no se toca)

// v104: `wantInfo` = además exige la marca `inf` (la malla se calculó leyendo las descripciones y subconjuntos del STEP). Las mallas anteriores SIGUEN valiendo para
// el visor (la tablet no se queda sin malla); el barrido, con `wantInfo`, las recalcula poco a poco y la limpieza retira después la vieja.
const isFullMesh = (f, version, wantInfo) => isCurrentMesh(f, version) && (!wantInfo || String(f.appProperties.inf) === "1");

/** ¿Una malla vale para este STEP? (existe y es del formato actual). Lo usa el ejecutor y el visor. */
export const hasCurrentMesh = (meshFiles, version = MESH_FILE_VERSION, wantInfo = false) => (meshFiles || []).some((f) => isFullMesh(f, version, wantInfo));

/**
 * Qué hacer con lo que hay en Drive. `files` = todos los archivos de Chusy (STEP, miniaturas, mallas…); `failed` = `{ idDelSTEP: { t, m } }`.
 * `todo` sale ordenado de mayor a menor tamaño.
 */
export function planMeshSweep({ files = [], complete = true, now = Date.now(), failed = {}, maxBytes = CAD_MAX_FILE_BYTES, version = MESH_FILE_VERSION, wantInfo = false } = {}) {
  const steps = [];
  const meshes = [];
  for (const f of files) {
    if (!f || !f.id || f.mimeType === FOLDER_MIME) continue;
    const role = roleOf(f);
    if (role === MESH_FILE_ROLE) { meshes.push(f); continue; }
    if (IGNORED_ROLES.has(role)) continue;
    if (isBakeableStepName(f.name)) steps.push(f);
  }
  const live = new Set(steps.map((f) => f.id));
  const meshesBySrc = new Map();
  for (const m of meshes) {
    const src = srcOf(m);
    if (!meshesBySrc.has(src)) meshesBySrc.set(src, []);
    meshesBySrc.get(src).push(m);
  }
  const out = { todo: [], upToDate: 0, tooBig: [], recentlyFailed: [], trash: [], steps: steps.length, meshes: meshes.length, complete: !!complete };
  for (const step of steps) {
    if (hasCurrentMesh(meshesBySrc.get(step.id), version, wantInfo)) { out.upToDate++; continue; }
    if ((Number(step.size) || 0) > maxBytes) { out.tooBig.push(step); continue; }
    const fail = failed && failed[step.id];
    if (fail && now - Number(fail.t) < MESH_FAILURE_RETRY_MS) { out.recentlyFailed.push(step); continue; }
    out.todo.push(step);
  }
  out.todo.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
  if (complete) {
    for (const [src, list] of meshesBySrc) {
      if (!live.has(src)) { // su STEP ya no existe
        for (const m of list) if (ageOf(m, now) >= MESH_ORPHAN_MIN_AGE_MS) out.trash.push(m);
        continue;
      }
      const sorted = [...list].sort((a, b) => (Date.parse(b.createdTime) || 0) - (Date.parse(a.createdTime) || 0));
      const keep = sorted.find((m) => isFullMesh(m, version, wantInfo));
      if (!keep) continue; // aún no hay una buena: lo viejo se queda hasta que la haya
      for (const m of sorted) if (m !== keep && ageOf(m, now) >= MESH_DUPLICATE_MIN_AGE_MS) out.trash.push(m);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- los STEP que no se pudieron mallar

/** Memoria de fallos sobre un `localStorage` (o parecido). Todo fallo del almacenamiento se ignora. */
export function createFailureStore(store, now = () => Date.now()) {
  const read = () => {
    try { const v = JSON.parse(store.getItem(MESH_FAILED_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  };
  const write = (m) => { try { store.setItem(MESH_FAILED_KEY, JSON.stringify(m)); } catch (e) { /* sin almacenamiento */ } };
  return {
    load: () => read(),
    add(id, message) {
      const m = read();
      m[id] = { t: now(), m: String(message || "").slice(0, 160) };
      const keys = Object.keys(m);
      if (keys.length > 400) keys.sort((a, b) => m[a].t - m[b].t).slice(0, keys.length - 400).forEach((k) => delete m[k]);
      write(m);
    },
    clear(id) { const m = read(); if (id in m) { delete m[id]; write(m); } },
    clearAll() { write({}); },
    count: () => Object.keys(read()).length,
  };
}

// ---------------------------------------------------------------------------------------------- el ejecutor

const isAbort = (e) => !!e && (e.name === "AbortError" || e.code === "aborted");
const msgOf = (e) => (e && e.message) || String(e || "error");

/**
 * Recorre lo que falta. `storage` = el motor de Drive (`listChusyFiles`, `findMeshes`, `downloadBlob`, `uploadMesh`, `trashFiles`); `bake(buffer, { name, size, id,
 * signal, onStatus })` → `{ bytes }` (cad-mesh-bake.js). `onProgress({ phase, index, total, name, text, loaded, bytes })` avisa de cada paso.
 * Un fallo de UN STEP (no se pudo mallar) se apunta y se sigue; un fallo de Drive (sin red, sin permiso, sin espacio) para el barrido.
 */
export async function runMeshSweep({ storage, bake, failedStore = null, signal, onProgress, uid = "", now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), limit = Infinity, retryFailed = false, wantInfo = false } = {}) {
  const report = (p) => { if (onProgress) { try { onProgress(p); } catch (e) { /* un fallo al pintar no para el barrido */ } } };
  const summary = { steps: 0, upToDate: 0, todo: 0, baked: 0, failed: 0, skipped: 0, tooBig: 0, recentlyFailed: 0, trashed: 0, stopped: false, complete: true, error: null };
  const stop = () => !!(signal && signal.aborted);
  if (retryFailed && failedStore) failedStore.clearAll();

  report({ phase: "list", text: "Comprobando los archivos 3D de Drive…" });
  let listing;
  try { listing = await storage.listChusyFiles({ signal }); } catch (e) {
    if (isAbort(e)) { summary.stopped = true; return summary; }
    summary.error = msgOf(e);
    return summary;
  }
  const plan = planMeshSweep({ files: listing.files, complete: listing.complete, now: now(), failed: failedStore ? failedStore.load() : {}, wantInfo });
  Object.assign(summary, { steps: plan.steps, upToDate: plan.upToDate, todo: plan.todo.length, tooBig: plan.tooBig.length, recentlyFailed: plan.recentlyFailed.length, complete: plan.complete });
  report({ phase: "plan", total: plan.todo.length, text: plan.todo.length ? `Faltan ${plan.todo.length} mallas por calcular.` : "Todas las piezas 3D tienen su malla." });

  let index = 0;
  for (const step of plan.todo.slice(0, limit)) {
    if (stop()) { summary.stopped = true; break; }
    index++;
    const size = Number(step.size) || 0;
    const base = { index, total: Math.min(plan.todo.length, limit), name: step.name };
    report({ ...base, phase: "check", text: "Comprobando…" });
    try { // otro administrador pudo adelantarse mientras tanto
      if (hasCurrentMesh(await storage.findMeshes(step.id, { signal }), MESH_FILE_VERSION, wantInfo)) { summary.skipped++; continue; }
    } catch (e) {
      if (isAbort(e)) { summary.stopped = true; break; }
      // si no se pudo comprobar se calcula igual: lo peor que pasa es una malla repetida, y la limpieza la quita
    }
    let buffer;
    try {
      report({ ...base, phase: "download", text: "Descargando el STEP…" });
      const blob = await storage.downloadBlob({ driveId: step.id, size }, { signal, onProgress: ({ loaded }) => report({ ...base, phase: "download", loaded, bytes: size, text: "Descargando el STEP…" }) });
      buffer = await blob.arrayBuffer();
    } catch (e) {
      if (isAbort(e) || stop()) { summary.stopped = true; break; }
      if (e && e.code === "drive_notFound") { summary.skipped++; continue; } // lo borraron desde que se hizo la lista
      summary.error = msgOf(e); summary.stopped = true; break;
    }
    let baked;
    try {
      baked = await bake(buffer, { name: step.name, size, id: step.id, signal, onStatus: (text) => report({ ...base, phase: "bake", text }) });
    } catch (e) {
      if (isAbort(e) || stop()) { summary.stopped = true; break; }
      summary.failed++;
      if (failedStore) failedStore.add(step.id, msgOf(e));
      continue;
    } finally {
      buffer = null; // se suelta ya: el siguiente STEP puede ser enorme
    }
    try {
      report({ ...base, phase: "upload", text: "Subiendo la malla…" });
      await storage.uploadMesh(new Blob([baked.bytes], { type: "application/octet-stream" }), { srcId: step.id, srcName: step.name, srcSize: size, uid, signal });
      summary.baked++;
      if (failedStore) failedStore.clear(step.id);
    } catch (e) {
      if (isAbort(e) || stop()) { summary.stopped = true; break; }
      summary.error = msgOf(e); summary.stopped = true; break;
    }
    await sleep(0); // deja respirar a la interfaz entre una pieza y otra
  }

  if (!summary.stopped && !summary.error && plan.trash.length) {
    report({ phase: "clean", text: "Quitando mallas que ya no sirven…" });
    try { const r = await storage.trashFiles(plan.trash.map((f) => f.id)); summary.trashed = (r && r.ok) || 0; } catch (e) { /* la limpieza es un extra: se repite en el próximo barrido */ }
  }
  report({ phase: "done", text: summaryText(summary) });
  return summary;
}

/** Una frase para el aviso final. */
export function summaryText(s) {
  if (s.error) return `Se detuvo: ${s.error}`;
  if (s.stopped) return `Detenido. Mallas calculadas: ${s.baked}.`;
  const parts = [];
  if (s.baked) parts.push(`${s.baked} ${s.baked === 1 ? "malla calculada" : "mallas calculadas"}`);
  if (s.failed) parts.push(`${s.failed} no se ${s.failed === 1 ? "pudo" : "pudieron"} calcular`);
  if (s.trashed) parts.push(`${s.trashed} ${s.trashed === 1 ? "sobrante retirada" : "sobrantes retiradas"}`);
  if (s.tooBig) parts.push(`${s.tooBig} ${s.tooBig === 1 ? "es demasiado grande" : "son demasiado grandes"}`);
  return parts.length ? `${parts.join(" · ")}.` : "Todas las piezas 3D tienen su malla.";
}
