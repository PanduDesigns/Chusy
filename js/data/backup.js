// ============================================================================
// Copia de seguridad (v108) — el lado de FIRESTORE: leer todo para guardarlo, escribirlo al restaurar y el estado de las copias.
// El motor (backup-engine.js) no sabe nada de Firebase: recibe estas piezas por inyección.
//
// El estado vive en `meta/backup` (solo admin, firestore.rules): enabled, everyDays, keep, lastSuccessAt, lastAttemptAt, lastError,
// lastSummary y `running` (quién está haciendo la copia ahora: evita que dos administradores la lancen a la vez; caduca a los 45 min).
// ============================================================================
import { db } from "../firebase-init.js";
import { collection, getDocs, getDoc, doc, setDoc, writeBatch, runTransaction, onSnapshot, Timestamp, GeoPoint, Bytes } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-firestore.js";
import { decodeValue } from "../backup-codec.js";
import { normalizeBackupState, LEASE_MS } from "../backup-engine.js";

const stateRef = () => doc(db, "meta", "backup");
const BATCH_SIZE = 400;

export function subscribeToBackupState(callback) {
  return onSnapshot(stateRef(), (snap) => callback(normalizeBackupState(snap.exists() ? snap.data() : null)), (err) => {
    console.error("subscribeToBackupState:", err);
    callback(normalizeBackupState(null));
  });
}

export async function readBackupState() {
  const snap = await getDoc(stateRef());
  return normalizeBackupState(snap.exists() ? snap.data() : null);
}

export function saveBackupSettings({ enabled, everyDays, keep }, uid) {
  return setDoc(stateRef(), { enabled: !!enabled, everyDays: Number(everyDays), keep: Number(keep), updatedBy: uid || null }, { merge: true });
}

/** Se apunta como «en marcha» si nadie más la está haciendo. Devuelve `{ ok, state }`. */
export function acquireBackupLease({ uid, name, nowMs }) {
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(stateRef());
    const state = normalizeBackupState(snap.exists() ? snap.data() : null);
    if (state.running && nowMs - state.running.since < LEASE_MS) return { ok: false, state };
    tx.set(stateRef(), { running: { by: uid || "", name: name || "", since: nowMs }, lastAttemptAt: nowMs }, { merge: true });
    return { ok: true, state };
  });
}

/** Cierra la copia: bien hecha (`summary`), fallida (`error`) o cancelada (`released`: solo se libera el «en marcha»). */
export function finishBackupRun({ ok, summary = null, error = null, released = false, nowMs }) {
  if (released) return setDoc(stateRef(), { running: null }, { merge: true });
  if (ok) {
    const s = summary || {};
    return setDoc(stateRef(), {
      running: null, lastSuccessAt: nowMs, lastAttemptAt: nowMs, lastError: null,
      lastSummary: {
        name: s.name || "", createdAt: s.createdAt || "", durationMs: s.durationMs || 0, bytes: s.bytes || 0,
        tasks: (s.counts && s.counts.tasks) || 0, projects: (s.counts && s.counts.projects) || 0, comments: (s.counts && s.counts.comments) || 0,
        files: s.files || null, omitted: (s.omitted || []).length,
      },
    }, { merge: true });
  }
  return setDoc(stateRef(), { running: null, lastAttemptAt: nowMs, lastError: String(error || "Error desconocido").slice(0, 300) }, { merge: true });
}

/** Lo que la copia lee: con la cuenta del administrador (las reglas le dejan leer todo esto). */
export function createFirestoreSource() {
  return {
    async readCollection(name) {
      const snap = await getDocs(collection(db, name));
      return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    },
    async readComments(taskId) {
      const snap = await getDocs(collection(db, `tasks/${taskId}/comments`));
      return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
    },
    async readDoc(col, id) {
      const snap = await getDoc(doc(db, col, id));
      return snap.exists() ? { id, data: snap.data() } : null;
    },
  };
}

/** Lo que escribe la restauración. `ctx` (para pruebas) sustituye los constructores de Firestore. */
export function createFirestoreWriter({ ctx = null } = {}) {
  const decodeCtx = ctx || { Timestamp, GeoPoint, ref: (path) => doc(db, path), bytes: (b64) => Bytes.fromBase64String(b64) };
  return {
    async existingIds(path) {
      const snap = await getDocs(collection(db, path));
      return new Set(snap.docs.map((d) => d.id));
    },
    async write(path, docs) {
      for (let i = 0; i < docs.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        docs.slice(i, i + BATCH_SIZE).forEach((d) => batch.set(doc(db, path, d.id), decodeValue(d.data, decodeCtx)));
        await batch.commit();
      }
      return docs.length;
    },
  };
}
