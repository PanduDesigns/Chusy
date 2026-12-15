// ============================================================================
// Atajos de teclado del visor 3D (v102). Lógica pura.
//
//   SHORTCUTS                  la tabla: tecla, acción y texto de la ayuda
//   actionForKey(ev)           la acción de una pulsación (`null` si no es un atajo: con Ctrl/Alt/⌘ solo Ctrl+Z y Ctrl+K)
//   isTypingTarget(el)         ¿se está escribiendo en un campo? (entonces los atajos no actúan)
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
