// ============================================================================
// Búsqueda de proyectos archivados (v98): el cuadro de texto de la parte de arriba de «Archivo». Lógica pura (sin DOM).
//
//   filterArchivedProjects(projects, query)  →  los proyectos que cumplen TODAS las palabras de `query` (sin mayúsculas ni tildes)
//   archiveSearchText(project)               →  el texto en el que se busca: nombre, ID, comercial, ubicación, sector y versión aprobada
// ============================================================================
const fold = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function archiveSearchText(project) {
  const p = project || {};
  const props = p.properties || {};
  return fold([p.name, p.code, props.comercial, props.ubicacion, props.sector, props.approvedVersion].filter(Boolean).join(" "));
}

export function filterArchivedProjects(projects, query) {
  const list = Array.isArray(projects) ? projects : [];
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((p) => { const text = archiveSearchText(p); return words.every((w) => text.includes(w)); });
}
