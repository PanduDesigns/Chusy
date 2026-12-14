// ============================================================================
// Cierres por falta de memoria al leer un STEP (v102). Lógica pura con el almacenamiento inyectado (localStorage en el visor).
//
// En un iPad o una tablet, leer un ensamblaje grande agota la memoria de WebAssembly y el navegador CIERRA la pestaña y la recarga sin avisar ni dejar un error
// que se pueda capturar. Lo único que se puede hacer es dejar una marca antes de leer y quitarla al terminar: si al volver a abrir la misma pieza la marca sigue
// ahí, la lectura anterior murió → esta vez se abre con un teselado MÁS GRUESO (cad-engine.js, CAD_TESSELLATION_LADDER), y así hasta que cabe.
//
//   markReading(storage, id, tess)        marca «leyendo» (antes de ReadStepFile)
//   clearReading(storage)                 la lectura terminó (bien, mal o cancelada) o la página se cierra a propósito (pagehide)
//   interruptedReading(storage, id, now)  la marca de una lectura anterior de ESTA pieza que no llegó a terminar, o null
// ============================================================================
export const CAD_READING_KEY = "chusy_cad_reading";
export const CAD_READING_MAX_AGE_MS = 24 * 60 * 60 * 1000; // una marca más vieja no cuenta (el aparato se pudo apagar, etc.)

export const readingId = (name, size) => `${String(name || "").toLowerCase()}|${Number(size) || 0}`;

export function markReading(storage, id, tess, now = Date.now()) {
  try { storage.setItem(CAD_READING_KEY, JSON.stringify({ id, tess, t: now })); } catch (e) { /* sin almacenamiento: no se puede detectar el cierre */ }
}

export function clearReading(storage) {
  try { storage.removeItem(CAD_READING_KEY); } catch (e) { /* sin almacenamiento */ }
}

export function interruptedReading(storage, id, now = Date.now()) {
  try {
    const m = JSON.parse(storage.getItem(CAD_READING_KEY) || "null");
    if (!m || m.id !== id || !m.tess || now - Number(m.t) > CAD_READING_MAX_AGE_MS) return null;
    return m;
  } catch (e) { return null; }
}
