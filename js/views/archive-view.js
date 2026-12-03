// ============================================================================
// Vista de Archivo: proyectos archivados (no aparecen en la lista principal
// pero no se han borrado). Clic para abrirlos y consultarlos; clic derecho
// para ver sus Propiedades (nombre, icono y datos, v98), desarchivarlos (vuelven a la lista de proyectos activos) o
// eliminarlos (van a la Papelera, v67) — mismo patrón que el menú contextual de
// los proyectos activos en la barra lateral.
//
// v98: arriba hay un cuadro de texto para filtrar (nombre, ID, comercial, ubicación…; ver archive-search.js). Lo escrito se recuerda mientras
// la lista se repinta (llegan cambios de Firestore) y al volver a entrar en Archivo.
// ============================================================================
import { escapeHtml, projectBadgeHtml } from "../utils.js";
import { openContextMenu } from "../components/context-menu.js";
import { openLocation } from "../components/open-location.js";
import { hasLocation, projectLocation, OPEN_LOCATION_TEXT, OPEN_LOCATION_ICON } from "../location.js";
import { filterArchivedProjects } from "../archive-search.js";

let archiveQuery = ""; // lo escrito en el filtro (sobrevive a los repintados)

export function renderArchiveView(container, { archivedProjects, onOpenProject, onOpenProperties, onUnarchive, onDelete }) {
  if (!archivedProjects.length) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="empty-state__eyebrow">— ARCHIVO —</span>
        <h2>No hay proyectos archivados</h2>
        <p>Cuando un proyecto termine, archívalo desde el menú (clic derecho) en la barra lateral. Se queda guardado aquí, fuera de la lista principal.</p>
      </div>`;
    return;
  }

  container.innerHTML = `
    <div class="archive-tools">
      <input type="search" class="archive-search" id="archive-search" placeholder="Filtrar proyectos archivados (nombre, ID, comercial, ubicación…)" aria-label="Filtrar proyectos archivados" autocomplete="off" value="${escapeHtml(archiveQuery)}">
      <span class="archive-tools__count" id="archive-count" aria-live="polite"></span>
    </div>
    <div class="archive-list" id="archive-list"></div>
  `;
  const input = container.querySelector("#archive-search");
  const listEl = container.querySelector("#archive-list");
  const countEl = container.querySelector("#archive-count");

  /** Pinta solo la lista (el cuadro de texto no se toca: así no pierde el foco al escribir). */
  function renderList() {
    const shown = filterArchivedProjects(archivedProjects, archiveQuery);
    countEl.textContent = archiveQuery.trim() ? `${shown.length} de ${archivedProjects.length}` : "";
    listEl.innerHTML = shown.length
      ? shown
        .map(
          (p) => `
        <div class="archive-row" data-project-id="${escapeHtml(p.id)}">
          ${projectBadgeHtml(p)}
          <span class="archive-row__name" data-open="${escapeHtml(p.id)}">${escapeHtml(p.name)}</span>${p.code ? `<span class="archive-row__code">${escapeHtml(p.code)}</span>` : ""}
        </div>`
        )
        .join("")
      : `<p class="archive-empty">Ningún proyecto archivado coincide con «${escapeHtml(archiveQuery.trim())}».</p>`;
    listEl.querySelectorAll("[data-open]").forEach((elx) => {
      elx.addEventListener("click", () => onOpenProject(elx.dataset.open));
    });
    listEl.querySelectorAll(".archive-row").forEach((row) => {
      row.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const project = archivedProjects.find((p) => p.id === row.dataset.projectId);
        if (!project) return;
        openContextMenu({
          x: e.clientX, y: e.clientY,
          items: [
            // v98: igual que en la barra lateral — una sola ventana con el nombre, el icono y las propiedades.
            ...(onOpenProperties ? [{ label: "Propiedades del proyecto", icon: "ⓘ", onClick: () => onOpenProperties(project) }] : []),
            { label: "Desarchivar proyecto", icon: "🗄️", onClick: () => onUnarchive(project.id) },
            // v61: igual que en la barra lateral — solo si tiene Ubicación.
            ...(hasLocation(projectLocation(project)) ? [{ label: OPEN_LOCATION_TEXT, icon: OPEN_LOCATION_ICON, onClick: () => openLocation(projectLocation(project)) }] : []),
            { divider: true },
            { label: "Eliminar proyecto", icon: "🗑", danger: true, onClick: () => {
              if (confirm(`¿Eliminar "${project.name}" y TODAS sus tareas? Se guardará 30 días en la Papelera.`)) {
                onDelete(project.id);
              }
            } },
          ],
        });
      });
    });
  }

  input.addEventListener("input", () => { archiveQuery = input.value; renderList(); });
  input.addEventListener("keydown", (e) => { if (e.key === "Escape" && input.value) { e.stopPropagation(); input.value = ""; archiveQuery = ""; renderList(); } });
  renderList();
}
