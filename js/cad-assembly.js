// ============================================================================
// Piezas de un ensamblaje (v98): el árbol que trae el STEP (conjuntos → subconjuntos → piezas) y la lógica de qué piezas se ven.
//
// Lógica pura (sin DOM ni Three.js). El visor (components/cad-viewer-modal.js) pinta el panel «Piezas» con esto y le pasa a
// cad-model.js (`setCadMeshesHidden`) el conjunto de mallas ocultas.
//
//   buildAssemblyTree(root, { meshCount, meshNames })  →  { nodes, root, partCount, hasNames }
//       `root` es el `root` de occt-import-js: `{ name, meshes: [índice de malla], children: [...] }`. Sin `root` (caché antigua, STEP sin
//       estructura) sale una lista plana con una pieza por malla.
//       Un nodo: `{ id, name, depth, kind: 'assembly'|'group'|'part', meshes: [mallas propias], all: [todas las de debajo], children, parent }`.
//       Los envoltorios sin nombre y con un solo hijo se saltan; los hermanos con el mismo nombre base («Tornillo:1», «Tornillo:2»…) se
//       agrupan en un nodo «Tornillo ×40» para poder ocultarlos de una vez.
//   nodeVisibility(node, hidden, built?)  →  'all' | 'none' | 'some'     (`hidden`: Set de índices de malla; `built`: Set de las ya dibujadas)
//   toggledHidden(node, hidden)           →  Set nuevo con el nodo entero oculto (si se veía algo) o entero visible (si estaba todo oculto)
//   isolatedHidden(tree, node)            →  Set nuevo con todo oculto salvo ese nodo
//   filterAssemblyNodes(tree, query)      →  Set de ids de nodos que se enseñan (coincidencias, sus ascendientes y sus descendientes)
// ============================================================================

const normalizeName = (s) => String(s || "").trim();
const fold = (s) => normalizeName(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** El nombre sin el sufijo de instancia: «Tornillo M8:12» → «Tornillo M8», «Perfil<3>» → «Perfil», «Eje (2)» → «Eje». */
export function baseInstanceName(name) {
  return normalizeName(name).replace(/\s*(?::\s*\d+|<\s*\d+\s*>|\(\s*\d+\s*\))\s*$/, "").trim();
}

/** ¿El nombre es de los genéricos del lector de STEP («Open CASCADE STEP translator 8.0 1.12»)? No dice nada útil al usuario. */
export function isGenericPartName(name) {
  const n = normalizeName(name);
  return !n || /^open cascade step translator/i.test(n);
}

function collectMeshes(node, out = []) {
  (node.meshes || []).forEach((m) => out.push(m));
  (node.children || []).forEach((c) => collectMeshes(c, out));
  return out;
}

export function buildAssemblyTree(root, { meshCount = 0, meshNames = [] } = {}) {
  const nodes = [];
  let seq = 0;
  const seen = new Set();
  const valid = (i) => Number.isInteger(i) && i >= 0 && i < meshCount && !seen.has(i);
  const mk = (data) => { const n = { id: seq++, name: "", depth: 0, kind: "part", meshes: [], all: [], children: [], parent: null, ...data }; nodes.push(n); return n; };

  // 1) El árbol del STEP, con las mallas inválidas o repetidas fuera.
  function convert(src) {
    const own = (src.meshes || []).filter(valid);
    own.forEach((i) => seen.add(i));
    const kids = (src.children || []).map(convert).filter(Boolean);
    if (!own.length && !kids.length) return null;
    return { name: normalizeName(src.name), own, kids };
  }
  let raw = root && (root.children || root.meshes) ? convert(root) : null;
  if (!raw || (!raw.own.length && !raw.kids.length)) {
    // Sin estructura: una pieza por malla.
    const kids = [];
    for (let i = 0; i < meshCount; i++) kids.push({ name: normalizeName(meshNames[i]), own: [i], kids: [] });
    raw = { name: "", own: [], kids };
  } else {
    // Mallas que el árbol no menciona (no debería pasar): cuelgan del raíz para que no se pierdan.
    const missing = [];
    for (let i = 0; i < meshCount; i++) if (!seen.has(i)) missing.push(i);
    missing.forEach((i) => raw.kids.push({ name: normalizeName(meshNames[i]), own: [i], kids: [] }));
  }

  // 2) Se saltan los envoltorios (sin mallas propias y con un solo hijo).
  const skip = (r) => {
    let cur = r;
    while (!cur.own.length && cur.kids.length === 1) {
      const child = cur.kids[0];
      cur = { ...child, name: isGenericPartName(child.name) ? cur.name : child.name };
    }
    return cur;
  };

  // 3) Construcción con nombres legibles y agrupación de instancias.
  let anon = 0;
  function build(r, depth, parent) {
    r = skip(r);
    const isLeaf = !r.kids.length;
    const node = mk({ depth, parent, kind: isLeaf ? "part" : "assembly", name: isGenericPartName(r.name) ? "" : r.name, meshes: r.own.slice() });
    if (!node.name) node.name = depth === 0 ? "Ensamblaje" : isLeaf ? `Pieza ${++anon}` : `Subconjunto ${++anon}`;
    // Agrupar hermanos con el mismo nombre base (solo hojas con nombre propio).
    const byBase = new Map();
    r.kids.forEach((k) => {
      const kk = skip(k);
      if (kk.kids.length || isGenericPartName(kk.name)) return;
      const base = baseInstanceName(kk.name);
      if (!base) return;
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push(k);
    });
    const grouped = new Set();
    const order = [];
    r.kids.forEach((k) => {
      const kk = skip(k);
      const base = !kk.kids.length && !isGenericPartName(kk.name) ? baseInstanceName(kk.name) : "";
      const list = base ? byBase.get(base) : null;
      if (list && list.length >= 2) {
        if (grouped.has(base)) return;
        grouped.add(base);
        order.push({ group: base, items: list });
      } else order.push({ one: k });
    });
    order.forEach((o) => {
      if (o.one) { node.children.push(build(o.one, depth + 1, node)); return; }
      const g = mk({ depth: depth + 1, parent: node, kind: "group", name: `${o.group} ×${o.items.length}` });
      g.baseName = o.group;
      o.items.forEach((it) => g.children.push(build(it, depth + 2, g)));
      g.all = collectMeshes(g);
      node.children.push(g);
    });
    node.all = collectMeshes(node);
    return node;
  }
  const top = build(raw, 0, null);
  const partCount = nodes.filter((n) => n.kind === "part").length;
  const hasNames = nodes.some((n) => n.kind === "part" && !/^Pieza \d+$/.test(n.name));
  return { nodes, root: top, partCount, hasNames };
}

/** Estado de visibilidad de un nodo: `hidden` = Set de mallas ocultas; `built` (opcional) = Set de las dibujadas (las demás no cuentan). */
export function nodeVisibility(node, hidden, built = null) {
  let shown = 0, off = 0;
  for (const m of node.all) {
    if (built && !built.has(m)) continue;
    if (hidden.has(m)) off++; else shown++;
  }
  if (!shown && !off) return "all";
  if (!off) return "all";
  if (!shown) return "none";
  return "some";
}

/** Un clic en el ojo de un nodo: si se veía algo, todo el nodo se oculta; si estaba todo oculto, todo se muestra. */
export function toggledHidden(node, hidden, built = null) {
  const next = new Set(hidden);
  const hide = nodeVisibility(node, hidden, built) !== "none";
  node.all.forEach((m) => { if (hide) next.add(m); else next.delete(m); });
  return next;
}

/** Todo oculto salvo este nodo («Solo esta»). */
export function isolatedHidden(tree, node) {
  const keep = new Set(node.all);
  const next = new Set();
  tree.root.all.forEach((m) => { if (!keep.has(m)) next.add(m); });
  return next;
}

/** Los ids de los nodos que se enseñan con un filtro de texto (todas las palabras, sin mayúsculas ni tildes): coincidencias, ascendientes y descendientes. */
export function filterAssemblyNodes(tree, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return null; // null = sin filtro
  const show = new Set();
  const matches = (n) => { const f = fold(n.name); return words.every((w) => f.includes(w)); };
  const visit = (n, forced) => {
    const self = forced || matches(n);
    let any = self;
    n.children.forEach((c) => { if (visit(c, self)) any = true; });
    if (any) show.add(n.id);
    return any;
  };
  visit(tree.root, false);
  return show;
}

// ---- v101 · piezas transparentes («fantasma»): el estado de visibilidad es `{ hidden: Set, ghost: Set }` (mallas de origen). Oculto manda sobre transparente. ----

/** ¿Está todo el nodo transparente (`all`), nada (`none`) o a medias (`some`)? Las mallas sin construir (`built`) no cuentan. */
export function nodeGhost(node, ghost, built = null) {
  let on = 0, off = 0;
  for (const m of node.all) { if (built && !built.has(m)) continue; if (ghost.has(m)) on++; else off++; }
  if (!on) return "none";
  return off ? "some" : "all";
}

const copyState = (st) => ({ hidden: new Set(st.hidden), ghost: new Set(st.ghost) });

/** El ojo: oculta el nodo (y lo saca de transparente) o, si estaba todo oculto, lo muestra. */
export function hideToggled(node, state, built = null) {
  const next = copyState(state);
  const hide = nodeVisibility(node, state.hidden, built) !== "none";
  node.all.forEach((m) => { if (hide) { next.hidden.add(m); next.ghost.delete(m); } else next.hidden.delete(m); });
  return next;
}

/** El fantasma: pone el nodo transparente (y lo muestra), o, si ya estaba todo transparente, lo vuelve a su estado normal. */
export function ghostToggled(node, state, built = null) {
  const next = copyState(state);
  const on = nodeGhost(node, state.ghost, built) !== "all" || node.all.some((m) => state.hidden.has(m));
  node.all.forEach((m) => { if (on) { next.ghost.add(m); next.hidden.delete(m); } else next.ghost.delete(m); });
  return next;
}

/** «Solo esto»: el nodo normal y el resto oculto (`others = "hidden"`) o transparente (`"ghost"`). */
export function isolatedState(tree, node, others = "ghost") {
  const keep = new Set(node.all);
  const next = { hidden: new Set(), ghost: new Set() };
  tree.root.all.forEach((m) => { if (!keep.has(m)) (others === "hidden" ? next.hidden : next.ghost).add(m); });
  return next;
}

/** ¿Está el resto aislado ahora mismo (el nodo normal y todo lo demás en `others`)? Sirve para que «◎» deshaga el aislamiento. */
export function isIsolated(tree, node, state, others = "ghost") {
  const target = isolatedState(tree, node, others);
  const same = (a, b) => a.size === b.size && [...a].every((m) => b.has(m));
  return same(state.hidden, target.hidden) && same(state.ghost, target.ghost);
}

/**
 * Busca piezas y conjuntos por nombre (v102: el buscador del 3D). Todas las palabras, sin mayúsculas ni tildes; primero los que EMPIEZAN por lo escrito, luego los
 * que lo contienen, y a igualdad las piezas antes que los conjuntos. Máximo `limit` resultados.
 */
export function findAssemblyNodes(tree, query, limit = 10) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = [];
  for (const n of tree.nodes) {
    const f = fold(n.name);
    if (!words.every((w) => f.includes(w))) continue;
    const starts = f.startsWith(words[0]) ? 0 : 1;
    scored.push({ n, score: starts * 2 + (n.kind === "part" ? 0 : 1) });
  }
  scored.sort((a, b) => a.score - b.score || a.n.name.localeCompare(b.n.name, "es", { numeric: true }));
  return scored.slice(0, limit).map((x) => x.n);
}
