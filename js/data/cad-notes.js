// ============================================================================
// Acceso a datos: notas clavadas en el visor 3D (v102). Colección de nivel superior `cadNotes`: una nota por documento, ligada al archivo STEP que se está viendo
// (`fileKey` = id del archivo en Drive) y a la tarea/proyecto desde donde se abrió. La posición es el punto 3D de la pieza EN SU SITIO (mm, sin explosionar).
//
//   subscribeCadNotes(fileKey, callback)       las notas del archivo, ordenadas por fecha (en vivo)
//   addCadNote(note)                           crea una nota (`authorId` = la persona que está conectada)
//   setCadNoteResolved(id, resolved, user)     marcar / reabrir (cualquier cuenta activa)
//   deleteCadNote(id)                          la borra su autora o un admin (lo decide firestore.rules)
//   defaultCadNotesStore()                     lo anterior con el usuario de Firebase Auth, con la forma que usa el visor
// ============================================================================
import { db, auth } from "../firebase-init.js";
import {
  collection, addDoc, doc, updateDoc, deleteDoc, query, where, onSnapshot, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-firestore.js";

export const CAD_NOTE_MAX_CHARS = 2000;

export function subscribeCadNotes(fileKey, callback, onError = () => {}) {
  const q = query(collection(db, "cadNotes"), where("fileKey", "==", fileKey));
  return onSnapshot(q, (snap) => {
    const notes = [];
    snap.forEach((d) => notes.push({ id: d.id, ...d.data() }));
    notes.sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0) || String(a.id).localeCompare(String(b.id)));
    callback(notes);
  }, onError);
}

export function addCadNote({ fileKey, text, point, partName = "", taskId = "", projectId = "", authorId, authorName }) {
  return addDoc(collection(db, "cadNotes"), {
    fileKey, text: String(text).slice(0, CAD_NOTE_MAX_CHARS), point, partName, taskId, projectId,
    authorId, authorName, resolved: false, createdAt: serverTimestamp(),
  });
}

export function setCadNoteResolved(id, resolved, user = {}) {
  return updateDoc(doc(db, "cadNotes", id), resolved
    ? { resolved: true, resolvedBy: user.uid || "", resolvedByName: user.name || "", resolvedAt: serverTimestamp() }
    : { resolved: false, resolvedBy: "", resolvedByName: "", resolvedAt: null });
}

export const deleteCadNote = (id) => deleteDoc(doc(db, "cadNotes", id));

/** El almacén de notas con la forma que usa el visor (el visor recibe uno falso en las pruebas). */
export function defaultCadNotesStore() {
  return {
    subscribe: subscribeCadNotes,
    add: addCadNote,
    setResolved: setCadNoteResolved,
    remove: deleteCadNote,
    currentUser: () => (auth && auth.currentUser ? { uid: auth.currentUser.uid, name: auth.currentUser.displayName || auth.currentUser.email || "Alguien" } : null),
  };
}
