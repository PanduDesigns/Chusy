// ============================================================================
// Copia de seguridad (v108) — el SERVICIO: junta el motor, el Firestore y el Drive reales y decide cuándo toca.
//
//   createBackupService({ source, drive, state, writer, now, appVersion, driveEnabled })
//     · runNow({ uid, name, onProgress, signal })  → { ok, summary } | { ok:false, error } | { ok:false, skipped:"running" }
//     · runIfDue({ uid, name, ... })               → igual, o { ok:false, skipped:"not-due" } si todavía no toca
//     · listBackups() · restore({...}) · readState()
//   getBackupService()  → el de verdad (Firestore + driveService.backup), creado la primera vez que se pide.
//
// «Automática» sin servidor: la hace el primer administrador que abre Chusy cuando han pasado `everyDays` días desde la última copia buena
// (app.js llama a `runIfDue` un rato después de entrar). Un administrador que no abra Chusy esa semana no la dispara: la hará el siguiente.
// ============================================================================
import { createBackupEngine, isBackupDue, normalizeBackupState } from "./backup-engine.js";

export function createBackupService({ source, drive, state, writer = null, now = () => Date.now(), appVersion = "", driveEnabled = () => true } = {}) {
  const readState = async () => normalizeBackupState(await state.read());

  async function runNow({ uid = "", name = "", onProgress, signal } = {}) {
    if (!driveEnabled()) return { ok: false, error: "El almacenamiento en Google Drive no está activado." };
    const nowMs = now();
    const lease = await state.acquire({ uid, name, nowMs });
    if (!lease.ok) return { ok: false, skipped: "running" };
    const engine = createBackupEngine({ source, drive, now: () => new Date(now()), appVersion, by: name || uid });
    try {
      const summary = await engine.runBackup({ onProgress, signal, keep: lease.state.keep });
      await state.finish({ ok: true, summary, nowMs: now() });
      return { ok: true, summary };
    } catch (e) {
      if (e && e.name === "AbortError") { await state.finish({ released: true }).catch(() => {}); return { ok: false, error: "Copia cancelada.", cancelled: true }; }
      const message = e && e.message ? e.message : String(e);
      await state.finish({ ok: false, error: message, nowMs: now() }).catch(() => {});
      return { ok: false, error: message };
    }
  }

  async function runIfDue(opts = {}) {
    const st = await readState();
    if (!isBackupDue(st, now(), { driveEnabled: driveEnabled() })) return { ok: false, skipped: "not-due" };
    return runNow(opts);
  }

  const engineFor = () => createBackupEngine({ source, drive, now: () => new Date(now()), appVersion });
  return {
    readState, runNow, runIfDue,
    listBackups: () => engineFor().listBackups(),
    readParts: (backup, name) => engineFor().readParts(backup, name),
    restore: (opts) => engineFor().restore({ writer, ...opts }),
  };
}

let real = null;
/** El servicio real. Se importa por dentro para que los tests del motor no arrastren Firebase. */
export async function getBackupService() {
  if (real) return real;
  const [{ driveService }, data, { RELEASES }] = await Promise.all([import("./drive-service.js"), import("./data/backup.js"), import("./whats-new.js")]);
  real = createBackupService({
    source: data.createFirestoreSource(),
    drive: driveService.backup,
    state: { read: data.readBackupState, acquire: data.acquireBackupLease, finish: data.finishBackupRun },
    writer: data.createFirestoreWriter(),
    appVersion: String(RELEASES[0].id), // la versión de Chusy que hizo la copia
    driveEnabled: () => driveService.isEnabled(),
  });
  return real;
}
