// ============================================================================
// Repintado agrupado (v97).
//
// Al iniciar sesión Chusy abre una decena de escuchas de Firestore (personas,
// etiquetas, avisos, calendario laboral, permisos, «Mis tareas», proyectos…) y
// cada una, al llegar, repintaba TODA la interfaz: barra lateral, barra
// superior y contenido. Con la caché local llegan casi a la vez, así que se
// repintaba ~10 veces seguidas para acabar en la misma pantalla; con la línea
// de tiempo global (una escucha por proyecto) pasaba igual. Aquí se agrupan:
// pedir el repintado varias veces antes del siguiente fotograma hace UN solo
// repintado, justo antes de pintar.
//
// Solo es para los avisos que llegan de los DATOS (Firestore). Lo que hace la
// persona (abrir un proyecto, cambiar de vista…) sigue repintando en el acto.
// Y si algo repinta directamente mientras hay uno pendiente, el pendiente se
// descarta con `cancel()` (ya no hace falta): app.js lo hace al empezar
// renderShell().
//
// Módulo puro (sin Firebase ni elementos propios): recibe QUÉ repintar y,
// opcionalmente, CÓMO programarlo, para poder probarlo sin navegador.
// ============================================================================

/**
 * Programa `fn` para el próximo fotograma. Con la pestaña oculta los navegadores
 * pausan requestAnimationFrame, así que ahí se usa un temporizador corto: la
 * pantalla sigue al día cuando se vuelve a ella. Devuelve la función que lo cancela.
 */
export function defaultSchedule(fn) {
  const hidden = typeof document !== "undefined" && document.hidden;
  if (hidden || typeof requestAnimationFrame !== "function") {
    const id = setTimeout(fn, 50);
    return () => clearTimeout(id);
  }
  const id = requestAnimationFrame(fn);
  return () => { if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id); };
}

/**
 * @param {() => void} render  lo que hay que repintar (en Chusy, renderShell)
 * @param {{schedule?: (fn: () => void) => (() => void)}} [options]  cómo programarlo (por defecto, el próximo fotograma)
 * @returns {{request: () => boolean, cancel: () => boolean, flush: () => boolean, isPending: () => boolean}}
 */
export function createRenderScheduler(render, { schedule = defaultSchedule } = {}) {
  let pending = false;
  let cancelScheduled = null;

  /** Pide un repintado. Si ya hay uno pendiente no hace nada. Devuelve true si ha programado uno nuevo. */
  function request() {
    if (pending) return false;
    pending = true;
    const cancelFn = schedule(() => {
      if (!pending) return;
      pending = false;
      cancelScheduled = null;
      render();
    });
    // Un programador síncrono (en las pruebas) ya habrá repintado: entonces no queda nada que cancelar.
    if (pending) cancelScheduled = cancelFn;
    return true;
  }

  /** Descarta el repintado pendiente, si lo hay (porque se acaba de repintar a mano). */
  function cancel() {
    if (!pending) return false;
    pending = false;
    const c = cancelScheduled;
    cancelScheduled = null;
    if (typeof c === "function") c();
    return true;
  }

  /** Repinta ya, y solo si había uno pendiente. */
  function flush() {
    if (!cancel()) return false;
    render();
    return true;
  }

  return { request, cancel, flush, isPending: () => pending };
}
