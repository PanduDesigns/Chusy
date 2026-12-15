// ============================================================================
// Servicio de mallas 3D (v103): quien calcula las mallas precalculadas (cad-mesh-file.js) y las sube a Drive. Solo trabaja un ORDENADOR (una tablet no tiene
// memoria para leer un STEP: justo lo que se quiere evitar). Hace dos cosas:
//   · al subir un STEP (evento de mesh-events.js), calcula su malla en segundo plano con el propio archivo que acaba de subirse;
//   · el administrador, al entrar (o desde «Archivos en Google Drive»), repasa TODO lo ya subido y calcula lo que falta (cad-mesh-sweep.js).
// Todo se calcula de uno en uno (un candado alrededor del cálculo): una subida nueva se cuela entre dos piezas del barrido en vez de esperar a que acabe.
// Sin DOM ni Firebase: Drive, el almacenamiento y el reloj se inyectan (js/mesh-service.js lo conecta con la app real).
//
//   getState() / subscribe(fn)       estado para el indicador y el panel: { busy, kind, text, index, total, name, loaded, bytes, last, queued }
//   sweep({ manual, retryFailed })   repasa Drive y calcula lo que falta; devuelve el resumen (o `{ skipped }` si no toca)
//   startForUser({ isAdmin })        al iniciar sesión: el administrador lanza el barrido solo, pasados unos segundos
//   attachUploadListener(target)     escucha «se subió un STEP»; devuelve la función para dejar de escuchar
//   stop() / dispose()               parar lo que hay (y vaciar la cola) / soltarlo todo al cerrar sesión
// ============================================================================
import { bakeStepBuffer, isBakeableStepName } from "./cad-mesh-bake.js";
import { runMeshSweep, createFailureStore, hasCurrentMesh } from "./cad-mesh-sweep.js";
import { STEP_UPLOADED_EVENT } from "./mesh-events.js";
import { CAD_MAX_FILE_BYTES } from "./cad-engine.js";
import { MESH_FILE_VERSION } from "./cad-mesh-file.js";

export const MESH_AUTO_KEY = "chusy_mesh_auto"; // «off» = el administrador no quiere el barrido automático (en este navegador)
export const MESH_LAST_KEY = "chusy_mesh_sweep"; // { t, pending, w }: cuándo terminó el último barrido completo (w = revisión del barrido: el de la v103, sin `w`, no vale para saltarse el de la v104)
export const MESH_SWEEP_REV = 1; // v104: el barrido también recalcula las mallas sin `info` (descripciones y subconjuntos)
export const MESH_LOCK_KEY = "chusy_mesh_lock"; // otra pestaña de este navegador está barriendo ahora
export const MESH_AUTO_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const MESH_LOCK_STALE_MS = 2 * 60 * 1000;
export const MESH_AUTO_DELAY_MS = 12 * 1000;

const isAbort = (e) => !!e && (e.name === "AbortError" || e.code === "aborted");

export function createMeshService({
  storage,
  bake = bakeStepBuffer,
  store = null, // localStorage (o parecido): ajustes, último barrido, fallos y candado entre pestañas
  constrained = false, // ¿es una tablet o un móvil? (isMemoryConstrainedDevice) → nunca calcula
  getUid = () => "",
  whenReady = async () => true, // espera a la configuración de Drive del equipo
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  autoDelayMs = MESH_AUTO_DELAY_MS,
  tabId = Math.random().toString(36).slice(2),
} = {}) {
  const listeners = new Set();
  const failedStore = store ? createFailureStore(store, now) : null;
  // Dos trabajos distintos con su propio estado: el barrido (largo) y la malla de un STEP recién subido (que se cuela entre dos piezas del barrido).
  const sweepInfo = { text: "", index: 0, total: 0, name: "", loaded: 0, bytes: 0 };
  const uploadInfo = { text: "", name: "" };
  let lastSummary = null;
  let sweeping = false;
  let controller = null;
  let jobController = null;
  let autoTimer = null;
  let disposed = false;
  const uploads = [];
  let pumping = false;

  // -------- almacenamiento
  const get = (k) => { try { return store ? store.getItem(k) : null; } catch (e) { return null; } };
  const set = (k, v) => { try { if (store) store.setItem(k, v); } catch (e) { /* sin almacenamiento */ } };
  const del = (k) => { try { if (store) store.removeItem(k); } catch (e) { /* sin almacenamiento */ } };
  const readJson = (k) => { try { const v = JSON.parse(get(k) || "null"); return v && typeof v === "object" ? v : null; } catch (e) { return null; } };

  const isAuto = () => get(MESH_AUTO_KEY) !== "off";
  const setAuto = (on) => { if (on) del(MESH_AUTO_KEY); else set(MESH_AUTO_KEY, "off"); emit(); };
  const lastSweep = () => readJson(MESH_LAST_KEY);

  // -------- estado
  function getState() {
    const base = { last: lastSummary, queued: uploads.length, available: canWork(), failures: failedStore ? failedStore.count() : 0, auto: isAuto() };
    if (pumping) return { ...base, busy: true, kind: "upload", text: uploadInfo.text, name: uploadInfo.name, index: 0, total: 0, loaded: 0, bytes: 0 };
    if (sweeping) return { ...base, busy: true, kind: "sweep", ...sweepInfo };
    return { ...base, busy: false, kind: null, text: "", name: "", index: 0, total: 0, loaded: 0, bytes: 0 };
  }
  function emit() {
    for (const fn of [...listeners]) { try { fn(getState()); } catch (e) { /* un oyente roto no para a los demás */ } }
  }
  function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  const canWork = () => !disposed && !constrained && !!storage && typeof storage.isEnabled === "function" && storage.isEnabled();

  // -------- candado de cálculo: una malla a la vez (memoria del ordenador y del Worker)
  let bakeChain = Promise.resolve();
  function lockedBake(buffer, opts) {
    const run = () => bake(buffer, opts);
    const p = bakeChain.then(run, run);
    bakeChain = p.catch(() => {});
    return p;
  }

  // -------- candado entre pestañas del mismo navegador (el barrido es de uno)
  function acquireTabLock() {
    const cur = readJson(MESH_LOCK_KEY);
    if (cur && cur.id !== tabId && now() - Number(cur.t) < MESH_LOCK_STALE_MS) return false;
    set(MESH_LOCK_KEY, JSON.stringify({ id: tabId, t: now() }));
    return true;
  }
  const releaseTabLock = () => { const cur = readJson(MESH_LOCK_KEY); if (cur && cur.id === tabId) del(MESH_LOCK_KEY); };

  // -------- el barrido
  async function sweep({ manual = false, retryFailed = false } = {}) {
    if (!canWork()) return { skipped: constrained ? "tablet" : "drive" };
    if (sweeping) return { skipped: "en_curso" };
    if (!manual) {
      const last = lastSweep();
      if (last && Number(last.w) === MESH_SWEEP_REV && now() - Number(last.t) < MESH_AUTO_INTERVAL_MS && !Number(last.pending)) return { skipped: "reciente" };
    }
    if (!acquireTabLock()) return { skipped: "otra_pestana" };
    sweeping = true;
    controller = new AbortController();
    Object.assign(sweepInfo, { text: "Comprobando los archivos 3D de Drive…", index: 0, total: 0, name: "", loaded: 0, bytes: 0 });
    emit();
    const beat = setInterval(() => { if (sweeping) set(MESH_LOCK_KEY, JSON.stringify({ id: tabId, t: now() })); }, 30 * 1000);
    let summary = null;
    try {
      summary = await runMeshSweep({
        storage, bake: lockedBake, failedStore, signal: controller.signal, uid: getUid(), now, sleep, retryFailed, wantInfo: true,
        onProgress: (p) => {
          Object.assign(sweepInfo, { text: p.text || sweepInfo.text, index: p.index ?? sweepInfo.index, total: p.total ?? sweepInfo.total, name: p.name ?? sweepInfo.name, loaded: p.loaded ?? 0, bytes: p.bytes ?? 0 });
          emit();
        },
      });
      if (!summary.stopped && !summary.error && summary.complete) set(MESH_LAST_KEY, JSON.stringify({ t: now(), pending: summary.failed, w: MESH_SWEEP_REV }));
    } catch (e) {
      summary = { error: (e && e.message) || String(e), stopped: false, baked: 0, failed: 0, trashed: 0 };
    } finally {
      clearInterval(beat);
      sweeping = false;
      controller = null;
      releaseTabLock();
      lastSummary = summary;
      emit();
    }
    return summary;
  }

  // -------- mallas de los STEP que se acaban de subir
  function scheduleUpload({ file = null, driveId, name, size, fetch = false } = {}) {
    if (!canWork() || (!file && !fetch) || !driveId || !isBakeableStepName(name || (file && file.name))) return false;
    const bytes = Number(size) || (file && Number(file.size)) || 0;
    if (!bytes || bytes > CAD_MAX_FILE_BYTES) return false;
    uploads.push({ file, driveId: String(driveId), name: String(name || (file && file.name)), size: bytes });
    emit();
    pump();
    return true;
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (uploads.length && !disposed) {
        const job = uploads.shift();
        Object.assign(uploadInfo, { text: "Preparando la malla 3D…", name: job.name });
        emit();
        jobController = new AbortController();
        const signal = jobController.signal;
        try {
          if (hasCurrentMesh(await storage.findMeshes(job.driveId, { signal }), MESH_FILE_VERSION, true)) continue; // v105: una malla sin `info` (de la v103) no cuenta
          const buffer = job.file ? await job.file.arrayBuffer() : await (await storage.downloadBlob({ driveId: job.driveId, size: job.size }, { type: "application/octet-stream", signal })).arrayBuffer();
          const out = await lockedBake(buffer, { name: job.name, size: job.size, id: job.driveId, signal, onStatus: (text) => { uploadInfo.text = text; emit(); } });
          await storage.uploadMesh(new Blob([out.bytes], { type: "application/octet-stream" }), { srcId: job.driveId, srcName: job.name, srcSize: job.size, uid: getUid(), signal });
        } catch (e) {
          if (!isAbort(e)) console.warn("Malla 3D de un STEP recién subido:", e); // no pasa nada: el barrido del administrador la calculará
        }
      }
    } finally {
      pumping = false;
      jobController = null;
      emit();
    }
  }

  function attachUploadListener(target = typeof window !== "undefined" ? window : null) {
    if (!target || typeof target.addEventListener !== "function") return () => {};
    const handler = (ev) => { if (ev && ev.detail) scheduleUpload(ev.detail); };
    target.addEventListener(STEP_UPLOADED_EVENT, handler);
    return () => target.removeEventListener(STEP_UPLOADED_EVENT, handler);
  }

  // -------- al iniciar sesión
  function startForUser({ isAdmin = false } = {}) {
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (!isAdmin || constrained || !isAuto()) return;
    autoTimer = setTimeout(async () => {
      autoTimer = null;
      try { await whenReady(); if (!disposed) await sweep({ manual: false }); } catch (e) { console.warn("Barrido de mallas 3D:", e); }
    }, autoDelayMs);
  }

  function stop() {
    uploads.length = 0;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (controller) controller.abort();
    if (jobController) jobController.abort();
    emit();
  }

  function dispose() {
    disposed = true;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    stop();
    listeners.clear();
  }

  return { getState, subscribe, sweep, scheduleUpload, attachUploadListener, startForUser, stop, dispose, isAuto, setAuto, lastSweep, failureCount: () => (failedStore ? failedStore.count() : 0) };
}
