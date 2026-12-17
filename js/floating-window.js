// ============================================================================
// Ventanas flotantes que se mueven y se redimensionan (v106): la lista de materiales del visor 3D.
//
// Lógica pura (sin DOM):
//   defaultWindowRect(bounds, { width, height, margin })  →  { left, top, width, height } pegada a la derecha, como estaba antes
//   clampWindowRect(rect, bounds, { minW, minH })         →  la misma ventana, con tamaño mínimo y sin salirse de `bounds` ({ width, height })
//   resizeWindowRect(rect, edge, dx, dy, bounds, opts)    →  el rectángulo tras arrastrar un borde o esquina (`n`, `s`, `e`, `w`, `ne`, `nw`, `se`, `sw`)
//   parseWindowRect(text)                                 →  lo guardado en localStorage (JSON) o null si no vale
// Con DOM:
//   attachFloatingWindow(box, { handle, bounds, storageKey, onChange, ignore, defaultRect })  →  { reset, fit, dispose }
//       `box` es la ventana (position: fixed; v107: se mueve por toda la pantalla, `bounds()` es la ventana del navegador), `handle` la barra por la que se agarra.
//       `defaultRect()` (opcional) da el sitio de partida, en las mismas coordenadas. Añade los ocho agarres de tamaño.
//       Se recuerda la posición y el tamaño (en localStorage) y se reencajan al cambiar el tamaño del visor. Llama a `fit()` al enseñarla (aún no se ha colocado).
//       Doble clic en la barra: vuelve a su sitio de siempre.
// ============================================================================
export const WINDOW_MIN_W = 320;
export const WINDOW_MIN_H = 180;
export const WINDOW_EDGES = Object.freeze(["n", "s", "e", "w", "ne", "nw", "se", "sw"]);

const num = (v, d) => (Number.isFinite(v) ? v : d);

export function defaultWindowRect(bounds, { width = 860, height = Infinity, margin = 14, fraction = 0.66 } = {}) {
  const bw = num(bounds && bounds.width, 1000), bh = num(bounds && bounds.height, 700);
  if (bw <= 820) { margin = 8; fraction = 1; } // en una pantalla estrecha ocupa todo el visor, como siempre
  const w = Math.max(WINDOW_MIN_W, Math.min(width, Math.round(bw * fraction), bw - 2 * margin));
  const h = Math.max(WINDOW_MIN_H, Math.min(height, bh - 2 * margin));
  return clampWindowRect({ left: bw - w - margin, top: margin, width: w, height: h }, bounds);
}

export function clampWindowRect(rect, bounds, { minW = WINDOW_MIN_W, minH = WINDOW_MIN_H } = {}) {
  const bw = num(bounds && bounds.width, 1000), bh = num(bounds && bounds.height, 700);
  const w = Math.min(Math.max(num(rect.width, minW), Math.min(minW, bw)), bw);
  const h = Math.min(Math.max(num(rect.height, minH), Math.min(minH, bh)), bh);
  const left = Math.min(Math.max(num(rect.left, 0), 0), Math.max(0, bw - w));
  const top = Math.min(Math.max(num(rect.top, 0), 0), Math.max(0, bh - h));
  return { left: Math.round(left), top: Math.round(top), width: Math.round(w), height: Math.round(h) };
}

export function resizeWindowRect(rect, edge, dx, dy, bounds, { minW = WINDOW_MIN_W, minH = WINDOW_MIN_H } = {}) {
  const bw = num(bounds && bounds.width, 1000), bh = num(bounds && bounds.height, 700);
  let left = rect.left, top = rect.top, right = rect.left + rect.width, bottom = rect.top + rect.height;
  const e = String(edge || "");
  if (e.includes("w")) left = Math.min(Math.max(0, left + dx), right - minW);
  if (e.includes("e")) right = Math.max(Math.min(bw, right + dx), left + minW);
  if (e.includes("n")) top = Math.min(Math.max(0, top + dy), bottom - minH);
  if (e.includes("s")) bottom = Math.max(Math.min(bh, bottom + dy), top + minH);
  return clampWindowRect({ left, top, width: right - left, height: bottom - top }, bounds, { minW, minH });
}

export function parseWindowRect(text) {
  try {
    const r = JSON.parse(text);
    if (r && ["left", "top", "width", "height"].every((k) => Number.isFinite(r[k]))) return { left: r.left, top: r.top, width: r.width, height: r.height };
  } catch { /* nada guardado */ }
  return null;
}

export function attachFloatingWindow(box, { handle, bounds, storageKey = null, onChange = null, ignore = "button, select, input, label, a, textarea", defaults = {}, defaultRect = null } = {}) {
  const read = () => { const b = bounds ? bounds() : null; return b && b.width > 0 && b.height > 0 ? { width: b.width, height: b.height } : { width: 1000, height: 700 }; };
  let rect = null, custom = false; // `custom`: la persona la ha movido o redimensionado (si no, sigue pegada a la derecha aunque cambie el visor)
  const apply = (r) => {
    rect = r;
    box.style.inset = "auto";
    box.style.left = `${r.left}px`; box.style.top = `${r.top}px`; box.style.width = `${r.width}px`; box.style.height = `${r.height}px`;
    box.style.right = "auto"; box.style.bottom = "auto";
    if (onChange) onChange(r);
  };
  const save = () => { if (storageKey && rect) { try { localStorage.setItem(storageKey, JSON.stringify(rect)); } catch { /* sin almacenamiento */ } } };
  const initial = () => {
    let saved = null;
    if (storageKey) { try { saved = parseWindowRect(localStorage.getItem(storageKey)); } catch { /* sin almacenamiento */ } }
    custom = !!saved;
    return saved ? clampWindowRect(saved, read()) : home();
  };
  // v107: el sitio «de siempre» puede venir de fuera (`defaultRect`): la ventana se mueve por TODA la pantalla, pero sale pegada al borde del visor
  const home = () => clampWindowRect(defaultRect ? defaultRect() : defaultWindowRect(read(), defaults), read());
  const fit = () => { if (!rect) apply(initial()); else apply(custom ? clampWindowRect(rect, read()) : home()); };
  const reset = () => { custom = false; if (storageKey) { try { localStorage.removeItem(storageKey); } catch { /* sin almacenamiento */ } } apply(home()); };

  box.classList.add("is-floating");
  WINDOW_EDGES.forEach((edge) => {
    const g = document.createElement("span");
    g.className = `cad-win__grip cad-win__grip--${edge}`;
    g.dataset.edge = edge;
    box.appendChild(g);
  });

  let drag = null;
  const onMove = (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (drag.edge) apply(resizeWindowRect(drag.rect, drag.edge, dx, dy, read()));
    else apply(clampWindowRect({ ...drag.rect, left: drag.rect.left + dx, top: drag.rect.top + dy }, read()));
  };
  const onUp = () => {
    if (!drag) return;
    drag = null;
    box.classList.remove("is-dragging");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    custom = true;
    save();
  };
  const start = (ev, edge) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    if (!rect) fit();
    drag = { x: ev.clientX, y: ev.clientY, rect: { ...rect }, edge };
    box.classList.add("is-dragging");
    ev.preventDefault();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  const onDown = (ev) => {
    const grip = ev.target.closest && ev.target.closest(".cad-win__grip");
    if (grip && box.contains(grip)) { start(ev, grip.dataset.edge); return; }
    if (handle && handle.contains(ev.target) && !(ev.target.closest && ev.target.closest(ignore))) start(ev, null);
  };
  box.addEventListener("pointerdown", onDown);
  if (handle) handle.addEventListener("dblclick", (ev) => { if (!(ev.target.closest && ev.target.closest(ignore))) reset(); });
  return { reset, fit, rect: () => rect, dispose() { onUp(); box.removeEventListener("pointerdown", onDown); } };
}
