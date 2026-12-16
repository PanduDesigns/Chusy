// ============================================================================
// Atajos de teclado del visor 3D (v102). Lógica pura.
//
//   SHORTCUTS                  la tabla: tecla, acción y texto de la ayuda
//   actionForKey(ev)           la acción de una pulsación (`null` si no es un atajo: con Ctrl/Alt/⌘ solo Ctrl+Z y Ctrl+K)
//   isTypingTarget(el)         ¿se está escribiendo en un campo? (entonces los atajos no actúan)
//   GESTURES                   (v106) la tabla de gestos con los dedos para tablets: icono, gesto y qué hace
//   prefersGestureHelp(opts)   (v106) ¿el botón de ayuda enseña los gestos (tablet) en vez de los atajos de teclado?
// ============================================================================
export const SHORTCUTS = Object.freeze([
  { keys: "F", key: "f", action: "fit", label: "Ajustar la vista al modelo", group: "Vista" },
  { keys: "0", key: "0", action: "view:iso", label: "Vista isométrica", group: "Vista" },
  { keys: "1", key: "1", action: "view:front", label: "Vista frontal", group: "Vista" },
  { keys: "2", key: "2", action: "view:back", label: "Vista trasera", group: "Vista" },
  { keys: "3", key: "3", action: "view:top", label: "Vista planta", group: "Vista" },
  { keys: "4", key: "4", action: "view:bottom", label: "Vista inferior", group: "Vista" },
  { keys: "5", key: "5", action: "view:side", label: "Vista derecha", group: "Vista" },
  { keys: "6", key: "6", action: "view:left", label: "Vista izquierda", group: "Vista" },
  { keys: "O", key: "o", action: "projection", label: "Perspectiva / ortográfica", group: "Vista" },
  { keys: "B", key: "b", action: "edges", label: "Aristas", group: "Vista" },
  { keys: "W", key: "w", action: "wireframe", label: "Alámbrico", group: "Vista" },
  { keys: "S", key: "s", action: "section", label: "Sección: activar / quitar", group: "Vista" },
  { keys: "C", key: "c", action: "capture", label: "Captura de imagen", group: "Vista" },
  { keys: "/  o  Ctrl+K", key: "/", action: "find", label: "Buscar una pieza y ver cuál es", group: "Piezas" },
  { keys: "H", key: "h", action: "hide-selected", label: "Ocultar la pieza elegida", group: "Piezas" },
  { keys: "Mayús+H", key: "H", action: "show-all", label: "Mostrar todo", group: "Piezas" },
  { keys: "G", key: "g", action: "ghost-selected", label: "Pieza elegida transparente / opaca", group: "Piezas" },
  { keys: "I", key: "i", action: "solo-selected", label: "Ver solo la pieza elegida", group: "Piezas" },
  { keys: "U", key: "u", action: "up-selected", label: "Elegir el subconjunto al que pertenece la pieza elegida", group: "Piezas" },
  { keys: "E", key: "e", action: "move-selected", label: "Separar (mover) solo la pieza o el subconjunto elegido", group: "Piezas" },
  { keys: "Ctrl+Z", key: "z", ctrl: true, action: "undo", label: "Deshacer (ocultar / transparentar)", group: "Piezas" },
  { keys: "M", key: "m", action: "measure", label: "Medir punto a punto", group: "Herramientas" },
  { keys: "N", key: "n", action: "note", label: "Añadir una nota en el 3D", group: "Herramientas" },
  { keys: "L", key: "l", action: "bom", label: "Lista de materiales (despiece por niveles)", group: "Herramientas" },
  { keys: "?", key: "?", action: "help", label: "Esta ayuda", group: "Herramientas" },
  { keys: "Esc", key: "Escape", action: "escape", label: "Quitar la selección / salir del modo / cerrar", group: "Herramientas" },
]);

export function actionForKey(ev) {
  if (!ev || typeof ev.key !== "string") return null;
  const mod = ev.ctrlKey || ev.metaKey;
  if (ev.altKey) return null;
  if (mod) {
    const k = ev.key.toLowerCase();
    if (k === "z" && !ev.shiftKey) return "undo";
    if (k === "k") return "find";
    return null;
  }
  const hit = SHORTCUTS.find((s) => !s.ctrl && s.key === ev.key);
  if (hit) return hit.action;
  const lower = SHORTCUTS.find((s) => !s.ctrl && s.key === ev.key.toLowerCase() && s.key === s.key.toLowerCase());
  return lower ? lower.action : null;
}

export function isTypingTarget(el) {
  if (!el || !el.tagName) return false;
  const t = el.tagName.toLowerCase();
  return t === "input" || t === "textarea" || t === "select" || !!el.isContentEditable;
}

export const GESTURES = Object.freeze([
  { icon: "☝", gesture: "Un dedo y arrastrar", label: "Gira la pieza", group: "Mover la vista" },
  { icon: "✌", gesture: "Dos dedos juntos o separados (pellizco)", label: "Aleja o acerca", group: "Mover la vista" },
  { icon: "✌", gesture: "Dos dedos arrastrando a la vez", label: "Desplaza la vista", group: "Mover la vista" },
  { icon: "👆👆", gesture: "Doble toque en el vacío", label: "Ajusta la vista a la pantalla", group: "Mover la vista" },
  { icon: "👆", gesture: "Tocar el cubo (cara, arista o esquina)", label: "Va a esa vista; las esquinas dan la vista diagonal", group: "Cubo de vistas" },
  { icon: "☝", gesture: "Arrastrar sobre el cubo", label: "Gira la vista con el cubo", group: "Cubo de vistas" },
  { icon: "▲▼◀▶", gesture: "Tocar una flecha del cubo", label: "Pasa a la cara contigua; ↺ ↻ giran la vista 90º", group: "Cubo de vistas" },
  { icon: "👆", gesture: "Tocar una pieza", label: "La elige (nombre y medidas); otro toque la quita", group: "Piezas" },
  { icon: "☝", gesture: "Arrastrar una flecha de color de la pieza elegida", label: "La separa del resto en esa dirección (↔ Separar)", group: "Piezas" },
  { icon: "👆", gesture: "Tocar una fila de la lista de materiales", label: "Elige esa pieza o subconjunto en el 3D", group: "Piezas" },
  { icon: "☝", gesture: "Arrastrar la cabecera de la lista; los bordes la redimensionan", label: "Mueve y cambia el tamaño de la ventana", group: "Piezas" },
  { icon: "👆", gesture: "Tocar el punto (con una medida activa)", label: "Mide: el toque se ajusta al vértice o borde más cercano", group: "Medir y cortar" },
  { icon: "☝", gesture: "Arrastrar la bolita naranja del corte", label: "Mueve el plano de sección", group: "Medir y cortar" },
]);

/** El botón de ayuda enseña los gestos si el aparato es táctil (puntero «grueso») o el último contacto fue un dedo. */
export function prefersGestureHelp({ coarse = false, lastPointerType = null } = {}) {
  if (lastPointerType === "touch") return true;
  if (lastPointerType === "mouse") return false;
  return !!coarse;
}
