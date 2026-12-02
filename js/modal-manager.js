// ============================================================================
// Gestor común de ventanas modales (v97): accesibilidad y foco.
//
// Chusy abre sus ventanas (tarea, proyecto, propiedades, ofertas, buscador…)
// cada una con su propio código: un <div class="modal-overlay"> dentro de
// #modal-root. Funciona, pero ninguna se anunciaba como diálogo, el Tab se
// escapaba a la página de detrás y, al cerrarla, el foco se perdía (volvía a
// <body>). En vez de tocar las ~25 ventanas una a una, este gestor las vigila
// desde fuera —sin cambiar cómo se abren ni cómo se cierran— y les da lo común:
//   · role="dialog" + aria-modal="true" + aria-labelledby (con su título; la ventana de tarea,
//     que no tiene título de texto sino un campo editable, se nombra con el texto guía de ese campo);
//   · si la ventana no ha puesto el foco dentro, lo recibe la propia ventana
//     (no un campo: así no salta el teclado en pantalla de la tablet);
//   · el Tab da la vuelta dentro de la ventana de arriba (no escapa a la
//     página de detrás);
//   · al cerrar la última, el foco vuelve al elemento que la abrió (si sigue
//     en pantalla y nadie ha puesto el foco en otro sitio).
//
// Lo que NO hace, a propósito: no toca Escape ni el clic en el fondo (cada
// ventana ya los gestiona a su manera — la de tarea, por ejemplo, avisa de
// cambios sin guardar), ni usa `inert` sobre la página (un .focus() de la app
// justo al cerrar una ventana se perdería hasta que el navegador lo quitase).
// Las ventanas que ya traen su propio role="dialog" solo reciben foco y Tab:
// no se les duplica el rol.
//
// Camino futuro: migrar cada ventana a <dialog> + showModal(), que da todo esto
// de serie. Se deja para hacerlo ventana a ventana, con su propio cierre.
// ============================================================================

export const OVERLAY_SELECTOR = ".modal-overlay, .fp-overlay, .cad-viewer-overlay";
const FOCUSABLE_SELECTOR = "a[href], button, summary, input:not([type=\"hidden\"]), select, textarea, [contenteditable=\"\"], [contenteditable=\"true\"], [tabindex]";
const HEADING_SELECTOR = ".modal__header h1, .modal__header h2, .modal__header h3, .modal__header h4, h1, h2, h3, h4";
const DIALOG_ROLE_SELECTOR = "[role=\"dialog\"], [role=\"alertdialog\"]";
const TITLE_FIELD_SELECTOR = ".modal__title-input";

let titleSeq = 0;

/**
 * Instala el gestor. Devuelve `{ uninstall, refresh }` (útiles en las pruebas).
 * @param {{doc?: Document}} [options]
 */
export function installModalManager({ doc = document } = {}) {
  const win = doc.defaultView;
  const root = doc.getElementById("modal-root");
  const hosts = [...new Set([root, doc.body].filter(Boolean))];
  if (!win || hosts.length === 0 || typeof win.MutationObserver !== "function") return { uninstall() {}, refresh() {} };

  const layers = new Map(); // ventana → { opener, ownsRole }
  let lastFocus = null;
  let prevFocus = null;

  const raf = (fn) => (typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : win.setTimeout(fn, 0));
  const allOverlays = () => [...doc.querySelectorAll(OVERLAY_SELECTOR)];
  const topOverlay = () => { const list = allOverlays(); return list.length ? list[list.length - 1] : null; };
  const focusLost = () => { const a = doc.activeElement; return !a || a === doc.body || a === doc.documentElement; };
  const dialogEl = (layer) => (layer.getAttribute("role") === "dialog" ? layer : layer.querySelector(DIALOG_ROLE_SELECTOR) || layer);

  function focusEl(el) {
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
  }

  function focusDialog(layer) {
    const target = dialogEl(layer);
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    focusEl(target);
  }

  function isHidden(el, layer) {
    for (let n = el; n; n = n.parentElement) {
      if (n.hidden || (n.classList && n.classList.contains("hidden"))) return true;
      // El contenido de un <details> plegado (p. ej. los departamentos del selector de personas) no se puede enfocar; su <summary>, sí.
      if (n.parentElement && n.parentElement.tagName === "DETAILS" && !n.parentElement.open && n.tagName !== "SUMMARY") return true;
      const cs = win.getComputedStyle(n);
      if (cs.display === "none" || (n === el && cs.visibility === "hidden")) return true;
      if (n === layer) break;
    }
    return false;
  }

  function tabbables(layer) {
    return [...layer.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
      if (el.matches(":disabled")) return false;
      const ti = el.getAttribute("tabindex");
      if (ti !== null && Number(ti) < 0) return false;
      return !isHidden(el, layer);
    });
  }

  /** Enlaza la ventana con su título (si la ventana lo trae tarde, se reintenta). */
  function nameLayer(layer) {
    const info = layers.get(layer);
    if (!info || !info.ownsRole || layer.hasAttribute("aria-label")) return;
    const current = layer.getAttribute("aria-labelledby");
    if (current && doc.getElementById(current)) return;
    const heading = layer.querySelector(HEADING_SELECTOR);
    if (heading && heading.textContent.trim()) {
      if (!heading.id) heading.id = `modal-title-${++titleSeq}`;
      layer.setAttribute("aria-labelledby", heading.id);
      return;
    }
    // Sin título de texto (la ventana de tarea u oferta abre con el campo de título editable): se nombra con el texto guía de ese campo.
    const field = layer.querySelector(TITLE_FIELD_SELECTOR);
    const hint = field && (field.getAttribute("placeholder") || field.getAttribute("aria-label"));
    if (hint) layer.setAttribute("aria-label", hint);
  }

  /** Si la ventana no puso el foco dentro, lo recibe ella (solo si sigue siendo la de arriba). */
  function settleFocus(layer) {
    if (!layer.isConnected || topOverlay() !== layer) return;
    const active = doc.activeElement;
    if (active && active !== doc.body && layer.contains(active)) return;
    focusDialog(layer);
  }

  function adopt(layer) {
    if (layers.has(layer) || !layer.isConnected) return;
    const candidate = layer.contains(lastFocus) ? prevFocus : lastFocus; // si la ventana ya enfocó algo propio, el anterior es quien la abrió
    const info = { opener: candidate && !layer.contains(candidate) ? candidate : null, ownsRole: false };
    layers.set(layer, info);
    if (!layer.hasAttribute("role") && !layer.querySelector(DIALOG_ROLE_SELECTOR)) {
      layer.setAttribute("role", "dialog");
      layer.setAttribute("aria-modal", "true");
      info.ownsRole = true;
    }
    nameLayer(layer);
    raf(() => { nameLayer(layer); settleFocus(layer); });
  }

  function release(layer) {
    const info = layers.get(layer);
    if (!info || layer.isConnected) return;
    layers.delete(layer);
    const top = topOverlay();
    if (top) { if (focusLost()) focusDialog(top); return; }
    const opener = info.opener;
    if (focusLost() && opener && opener.isConnected && typeof opener.focus === "function") focusEl(opener);
  }

  const overlaysIn = (node) => (node.nodeType !== 1 ? [] : node.matches(OVERLAY_SELECTOR) ? [node] : [...node.querySelectorAll(OVERLAY_SELECTOR)]);

  const observer = new win.MutationObserver((records) => {
    for (const rec of records) for (const node of rec.addedNodes) for (const layer of overlaysIn(node)) adopt(layer);
    for (const layer of [...layers.keys()]) if (!layer.isConnected) release(layer); // cerradas (o envueltas y quitadas con su contenedor)
  });
  for (const host of hosts) observer.observe(host, { childList: true });

  function onFocusIn(e) {
    const t = e.target;
    if (!t || t === lastFocus || t === doc.body) return;
    prevFocus = lastFocus;
    lastFocus = t;
  }

  function onKeydown(e) {
    if (e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const top = topOverlay();
    if (!top) return;
    nameLayer(top);
    const active = doc.activeElement;
    const lost = focusLost();
    if (!lost && !top.contains(active)) return; // el foco está en otra capa flotante (menú, aviso…): no se le quita
    const items = tabbables(top);
    if (items.length === 0) { e.preventDefault(); focusDialog(top); return; }
    const first = items[0];
    const last = items[items.length - 1];
    if (lost || active === top || active === dialogEl(top)) { e.preventDefault(); focusEl(e.shiftKey ? last : first); return; }
    if (e.shiftKey && active === first) { e.preventDefault(); focusEl(last); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); focusEl(first); }
  }

  doc.addEventListener("focusin", onFocusIn, true);
  doc.addEventListener("keydown", onKeydown);

  function refresh() { for (const layer of allOverlays()) adopt(layer); }
  refresh();

  return {
    refresh,
    uninstall() {
      observer.disconnect();
      doc.removeEventListener("focusin", onFocusIn, true);
      doc.removeEventListener("keydown", onKeydown);
      layers.clear();
    },
  };
}
