// ============================================================================
// Lista de piezas (despiece) de un ensamblaje (v102): agrupa las piezas iguales y la exporta (copiar / CSV para Excel). Lógica pura (sin DOM ni Three.js).
//
//   buildBomRows(tree, getInfo, { onlyVisible, isHidden, density })  →  [{ n, name, qty, dims: [L, A, H], volumeCm3, unitKg, totalKg, reliable }]
//       Una fila por (nombre base + medidas): «Tornillo M8:1 … :40» con la misma caja salen como «Tornillo M8 × 40». `getInfo(nodo)` devuelve
//       `{ size: [x, y, z], volume (mm³), reliable }` de una pieza. Las medidas son la caja envolvente ORDENADA (largo ≥ ancho ≥ alto).
//   bomToText(rows, { sep, withWeight })  →  texto con cabecera (decimales con coma, listo para el Excel en español: separador «;» o tabulador)
// ============================================================================
import { baseInstanceName } from "./cad-assembly.js";
import { fmtNum } from "./cad-mass.js";

const r1 = (n) => Math.round(n * 10) / 10;

export function buildBomRows(tree, getInfo, { onlyVisible = false, isHidden = () => false, density = null } = {}) {
  const groups = new Map();
  for (const node of tree.nodes) {
    if (node.kind !== "part") continue;
    if (onlyVisible && node.all.every((m) => isHidden(m))) continue;
    const info = getInfo(node);
    if (!info || !info.size) continue;
    const dims = info.size.map(r1).sort((a, b) => b - a);
    const base = baseInstanceName(node.name) || node.name;
    const key = `${base}|${dims.join("x")}`;
    let g = groups.get(key);
    if (!g) { g = { name: base, dims, qty: 0, volume: 0, reliable: true }; groups.set(key, g); }
    g.qty++;
    g.volume = info.volume || 0;
    g.reliable = g.reliable && !!info.reliable;
  }
  const rows = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true, sensitivity: "base" }) || b.dims[0] - a.dims[0]);
  return rows.map((g, i) => {
    const volumeCm3 = g.reliable ? g.volume / 1000 : null;
    const unitKg = g.reliable && density ? (g.volume / 1e6) * density : null; // mm³ → cm³ (÷1000) × g/cm³ ÷ 1000 = kg
    return { n: i + 1, name: g.name, qty: g.qty, dims: g.dims, volumeCm3, unitKg, totalKg: unitKg === null ? null : unitKg * g.qty, reliable: g.reliable };
  });
}

export function bomTotals(rows) {
  const pieces = rows.reduce((n, r) => n + r.qty, 0);
  const kg = rows.reduce((n, r) => n + (r.totalKg || 0), 0);
  return { lines: rows.length, pieces, kg, incomplete: rows.some((r) => r.totalKg === null) };
}

export function bomToText(rows, { sep = ";", withWeight = true } = {}) {
  const head = ["Nº", "Pieza", "Cantidad", "Largo (mm)", "Ancho (mm)", "Alto (mm)"];
  if (withWeight) head.push("Volumen (cm³)", "Peso unitario (kg)", "Peso total (kg)");
  const esc = (v) => { const s = String(v ?? ""); return s.includes(sep) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [head.map(esc).join(sep)];
  for (const r of rows) {
    const cells = [r.n, r.name, r.qty, fmtNum(r.dims[0], 1), fmtNum(r.dims[1], 1), fmtNum(r.dims[2], 1)];
    if (withWeight) cells.push(r.volumeCm3 === null ? "" : fmtNum(r.volumeCm3, 2), r.unitKg === null ? "" : fmtNum(r.unitKg, 3), r.totalKg === null ? "" : fmtNum(r.totalKg, 3));
    lines.push(cells.map(esc).join(sep));
  }
  return lines.join("\r\n");
}
