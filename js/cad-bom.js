// ============================================================================
// Lista de piezas / lista de materiales de un ensamblaje (v102, jerárquica y con descripción en la v103). Lógica pura (sin DOM ni Three.js).
//
// DOS formas de verla (la misma información):
//   · PLANA  (v102)  buildBomRows(tree, getInfo, opts)  →  una fila por (nombre base + medidas) con TODAS las piezas sumadas, vengan del subconjunto que vengan.
//   · POR NIVELES (v103)  buildBomTree(tree, getInfo, opts)  →  el árbol del ensamblaje: cada subconjunto es una fila con sus piezas debajo (y sus
//                         sub-subconjuntos), con la cantidad DENTRO de su padre, y el peso de un subconjunto es la suma de lo que lleva.
// `getInfo(nodo)` devuelve `{ size: [x, y, z], volume (mm³), reliable }` de una pieza o de un subconjunto entero (o `null`).
// Cada fila lleva la `description` que viaja en el STEP (cad-step-info.js) y los `nodes` del árbol que representa (para elegirlos en el 3D).
// ============================================================================
import { baseInstanceName } from "./cad-assembly.js";
import { fmtNum } from "./cad-mass.js";

const r1 = (n) => Math.round(n * 10) / 10;
const sortedDims = (size) => size.map(r1).sort((a, b) => b - a);

// ------------------------------------------------------------------------------------------------------------------------------ plana

export function buildBomRows(tree, getInfo, { onlyVisible = false, isHidden = () => false, density = null } = {}) {
  const groups = new Map();
  for (const node of tree.nodes) {
    if (node.kind !== "part") continue;
    if (onlyVisible && node.all.every((m) => isHidden(m))) continue;
    const info = getInfo(node);
    if (!info || !info.size) continue;
    const dims = sortedDims(info.size);
    const base = baseInstanceName(node.name) || node.name;
    const key = `${base}|${dims.join("x")}`;
    let g = groups.get(key);
    if (!g) { g = { name: base, description: "", dims, qty: 0, volume: 0, reliable: true, nodes: [] }; groups.set(key, g); }
    g.qty++;
    g.nodes.push(node);
    if (!g.description && node.description) g.description = node.description;
    g.volume = info.volume || 0;
    g.reliable = g.reliable && !!info.reliable;
  }
  const rows = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }) || b.dims[0] - a.dims[0]);
  return rows.map((g, i) => {
    const volumeCm3 = g.reliable ? g.volume / 1000 : null;
    const unitKg = g.reliable && density ? (g.volume / 1e6) * density : null; // mm³ → cm³ (÷1000) × g/cm³ ÷ 1000 = kg
    return { n: i + 1, name: g.name, description: g.description, qty: g.qty, dims: g.dims, volumeCm3, unitKg, totalKg: unitKg === null ? null : unitKg * g.qty, reliable: g.reliable, nodes: g.nodes };
  });
}

export function bomTotals(rows) {
  const pieces = rows.reduce((n, r) => n + r.qty, 0);
  const kg = rows.reduce((n, r) => n + (r.totalKg || 0), 0);
  return { lines: rows.length, pieces, kg, incomplete: rows.some((r) => r.totalKg === null) };
}

const makeEsc = (sep) => (v) => { const s = String(v ?? ""); return s.includes(sep) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export function bomToText(rows, { sep = ";", withWeight = true, withDescription = true } = {}) {
  const head = ["Nº", "Pieza"];
  if (withDescription) head.push("Descripción");
  head.push("Cantidad", "Largo (mm)", "Ancho (mm)", "Alto (mm)");
  if (withWeight) head.push("Volumen (cm³)", "Peso unitario (kg)", "Peso total (kg)");
  const esc = makeEsc(sep);
  const lines = [head.map(esc).join(sep)];
  for (const r of rows) {
    const cells = [r.n, r.name];
    if (withDescription) cells.push(r.description || "");
    cells.push(r.qty, fmtNum(r.dims[0], 1), fmtNum(r.dims[1], 1), fmtNum(r.dims[2], 1));
    if (withWeight) cells.push(r.volumeCm3 === null ? "" : fmtNum(r.volumeCm3, 2), r.unitKg === null ? "" : fmtNum(r.unitKg, 3), r.totalKg === null ? "" : fmtNum(r.totalKg, 3));
    lines.push(cells.map(esc).join(sep));
  }
  return lines.join("\r\n");
}

// ------------------------------------------------------------------------------------------------------------------------------ por niveles

/**
 * El despiece por niveles. Devuelve las filas del PRIMER nivel, cada una con `children` (las filas de su subconjunto). Una fila:
 *   `{ key, pos, level, kind: 'part'|'assembly', name, description, qty, dims, volumeCm3, unitKg, totalKg, reliable, incomplete, pieces, nodes, children }`
 *   · `qty` = cuántas veces está DENTRO de su padre; `unitKg`/`volumeCm3` = una unidad (en un subconjunto, la suma de lo que lleva); `totalKg` = unidad × qty.
 *   · `pieces` = piezas sueltas que lleva UNA unidad (1 en una pieza).
 * Los grupos «Tornillo ×40» del árbol no son un nivel: sus piezas se sueltan en su sitio y se vuelven a sumar por nombre y medidas.
 * Subconjuntos iguales (mismo nombre base, medidas y número de piezas) se suman como una sola fila.
 */
export function buildBomTree(tree, getInfo, { onlyVisible = false, isHidden = () => false, density = null } = {}) {
  const infoOf = (node) => {
    if (!onlyVisible) return getInfo(node);
    const all = node.all.filter((m) => !isHidden(m));
    return all.length ? getInfo({ ...node, all, meshes: node.meshes.filter((m) => !isHidden(m)) }) : null;
  };
  const baseOf = (node) => baseInstanceName(node.name) || node.name;
  const liveChildren = (node) => node.children.flatMap((c) => (c.kind === "group" ? liveChildren(c) : [c]));

  const build = (node) => {
    const items = new Map();
    for (const c of liveChildren(node)) {
      if (onlyVisible && c.all.every((m) => isHidden(m))) continue;
      let item;
      if (c.kind === "assembly") {
        const sub = build(c);
        if (!sub.rows.length) continue;
        const info = infoOf(c);
        const dims = info && info.size ? sortedDims(info.size) : [0, 0, 0];
        item = { kind: "assembly", name: baseOf(c), dims, children: sub.rows, sig: `A|${baseOf(c)}|${dims.join("x")}|${sub.pieces}`, volume: sub.volume, kg: sub.kg, reliable: sub.reliable, incomplete: sub.incomplete, pieces: sub.pieces };
      } else {
        const info = infoOf(c);
        if (!info || !info.size) continue;
        const dims = sortedDims(info.size);
        const reliable = !!info.reliable;
        item = { kind: "part", name: baseOf(c), dims, children: [], sig: `P|${baseOf(c)}|${dims.join("x")}`, volume: reliable ? info.volume || 0 : null, kg: reliable && density ? ((info.volume || 0) / 1e6) * density : null, reliable, incomplete: !reliable || !density, pieces: 1 };
      }
      const prev = items.get(item.sig);
      if (prev) { prev.qty++; prev.nodes.push(c); if (!prev.description && c.description) prev.description = c.description; }
      else items.set(item.sig, { ...item, qty: 1, nodes: [c], description: c.description || "" });
    }
    const list = [...items.values()].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "assembly" ? -1 : 1) || a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }) || b.dims[0] - a.dims[0]);
    let volume = 0, kg = 0, reliable = true, incomplete = false, pieces = 0;
    for (const it of list) {
      pieces += it.pieces * it.qty;
      reliable = reliable && it.reliable !== false;
      incomplete = incomplete || it.incomplete;
      if (it.volume !== null) volume += it.volume * it.qty;
      if (it.kg !== null) kg += it.kg * it.qty;
    }
    return { rows: list, volume, kg, reliable, incomplete, pieces };
  };

  const finish = (list, level, prefix) => list.map((it, i) => {
    const pos = prefix ? `${prefix}.${i + 1}` : String(i + 1);
    const unitKg = it.kind === "part" ? it.kg : (density ? it.kg : null);
    const volumeCm3 = it.volume === null ? null : it.volume / 1000;
    return {
      key: `${pos}|${it.sig}`, pos, level, kind: it.kind, name: it.name, description: it.description, qty: it.qty, dims: it.dims,
      volumeCm3, unitKg, totalKg: unitKg === null ? null : unitKg * it.qty,
      reliable: it.reliable !== false, incomplete: !!it.incomplete, pieces: it.pieces, nodes: it.nodes, children: finish(it.children, level + 1, pos),
    };
  });
  return finish(build(tree.root).rows, 0, "");
}

/** Las filas en orden de despiece (cada subconjunto seguido de sus piezas). `isOpen(fila)` decide si se baja a los hijos de un subconjunto (por defecto, todos). */
export function flattenBomTree(rows, isOpen = () => true) {
  const out = [];
  const walk = (list) => list.forEach((r) => { out.push(r); if (r.children.length && isOpen(r)) walk(r.children); });
  walk(rows);
  return out;
}

/** Totales de un despiece por niveles: líneas (todas las filas), subconjuntos, piezas sueltas y kg del conjunto. */
export function bomTreeTotals(rows) {
  let lines = 0, assemblies = 0;
  const walk = (list) => list.forEach((r) => { lines++; if (r.kind === "assembly") assemblies++; walk(r.children); });
  walk(rows);
  const pieces = rows.reduce((n, r) => n + r.pieces * r.qty, 0);
  const kg = rows.reduce((n, r) => n + (r.totalKg || 0), 0);
  return { lines, assemblies, pieces, kg, incomplete: rows.some((r) => r.incomplete || r.totalKg === null) };
}

export function bomTreeToText(rows, { sep = ";", withWeight = true } = {}) {
  const head = ["Pos.", "Nivel", "Tipo", "Pieza", "Descripción", "Cantidad", "Largo (mm)", "Ancho (mm)", "Alto (mm)"];
  if (withWeight) head.push("Volumen (cm³)", "Peso unitario (kg)", "Peso total (kg)");
  const esc = makeEsc(sep);
  const lines = [head.map(esc).join(sep)];
  for (const r of flattenBomTree(rows)) {
    const cells = [r.pos, r.level + 1, r.kind === "assembly" ? "Subconjunto" : "Pieza", r.name, r.description || "", r.qty, fmtNum(r.dims[0], 1), fmtNum(r.dims[1], 1), fmtNum(r.dims[2], 1)];
    if (withWeight) cells.push(r.volumeCm3 === null ? "" : fmtNum(r.volumeCm3, 2), r.unitKg === null ? "" : fmtNum(r.unitKg, 3), r.totalKg === null ? "" : fmtNum(r.totalKg, 3));
    lines.push(cells.map(esc).join(sep));
  }
  return lines.join("\r\n");
}
