// ============================================================================
// Selector de personas por departamento (v97).
//
// Con un equipo grande, una lista de responsables seguida (chips o menú) se
// hace inmanejable. Aquí está lo común para enseñar a las personas en grupos
// por departamento (la clasificación sale de `groupMembersByDepartment()`,
// departments.js):
//   · `peopleGroupsHtml()`   — grupos desplegables (<details>) con la gente
//     dentro: modal de tarea (Responsables) y asignación rápida de Creación
//     Rápida. Cada cabecera lleva el nombre del departamento y «elegidas/total».
//   · `memberOptionsHtml()`  — las mismas personas como <optgroup> dentro de un
//     <select> (relevo de etapa, responsable de cada etapa, calendario laboral…).
//   · `openPeoplePopover()`  — popover agrupado para la barra de selección
//     múltiple: «Asignar a…» (un clic elige) y «Añadir colaboradores» (casillas).
//
// Reglas comunes:
//   · Si todas las personas caen en UN solo grupo (nadie tiene departamento, o
//     todas el mismo) no se agrupa: sale la lista plana de siempre.
//   · Arranca ABIERTO un grupo si hay pocas personas (≤ AUTO_OPEN_MAX_PEOPLE),
//     si tiene a alguien ya elegido o si es el departamento de quien está
//     usando Chusy (`focusDepartment`); el resto, plegado. Lo que la persona
//     abra o cierre a mano se recuerda en `openState` (un Map que guarda quien
//     llama) para que un repintado no se lo deshaga.
//   · Los elementos de cada persona (chips, casillas) los pinta quien llama con
//     `itemHtml`: así conservan sus clases y atributos `data-*` de siempre.
// ============================================================================
import { escapeHtml, colorFromString, initials } from "../utils.js";
import { groupMembersByDepartment } from "../departments.js";

/** Hasta este nº de personas no hace falta plegar nada: todos los grupos salen abiertos. */
export const AUTO_OPEN_MAX_PEOPLE = 8;

const countText = (selected, total) => (selected > 0 ? `${selected}/${total}` : String(total));

/**
 * HTML de los grupos desplegables (o la lista plana si solo hay un grupo).
 * @param {object[]} members  personas ya filtradas (las que se pueden elegir)
 * @param {{selectedUids?: Iterable<string>, focusDepartment?: string, openState?: Map<string, boolean>|null,
 *          itemHtml: (member: object, selected: boolean) => string}} opts
 */
export function peopleGroupsHtml(members, { selectedUids = [], focusDepartment = "", openState = null, itemHtml } = {}) {
  const selected = selectedUids instanceof Set ? selectedUids : new Set(selectedUids);
  const list = (members || []).filter(Boolean);
  const groups = groupMembersByDepartment(list);
  if (groups.length <= 1) return list.map((m) => itemHtml(m, selected.has(m.uid))).join("");
  return groups
    .map((g) => {
      const key = g.value || "none";
      const selectedCount = g.members.filter((m) => selected.has(m.uid)).length;
      const defaultOpen = list.length <= AUTO_OPEN_MAX_PEOPLE || selectedCount > 0 || (!!focusDepartment && g.value === focusDepartment);
      const open = openState && openState.has(key) ? openState.get(key) : defaultOpen;
      return `<details class="people-group" data-group="${escapeHtml(key)}"${open ? " open" : ""}>
  <summary class="people-group__head"><span class="people-group__name">${escapeHtml(g.label)}</span><span class="people-group__count${selectedCount > 0 ? " has-selection" : ""}">${countText(selectedCount, g.members.length)}</span></summary>
  <div class="people-group__body">${g.members.map((m) => itemHtml(m, selected.has(m.uid))).join("")}</div>
</details>`;
    })
    .join("");
}

/**
 * Recalcula «elegidas/total» de cada cabecera tras marcar o desmarcar a alguien (sin repintar).
 * @param {{itemSelector?: string, isSelected?: (el: Element) => boolean}} [opts]
 */
export function refreshPeopleGroupCounts(container, { itemSelector = ".chip", isSelected = (el) => el.classList.contains("is-selected") } = {}) {
  if (!container) return;
  container.querySelectorAll(".people-group").forEach((group) => {
    const items = [...group.querySelectorAll(itemSelector)];
    const selected = items.filter(isSelected).length;
    const badge = group.querySelector(".people-group__count");
    if (!badge) return;
    badge.textContent = countText(selected, items.length);
    badge.classList.toggle("has-selection", selected > 0);
  });
}

/** Recuerda en `openState` qué grupos abre o cierra la persona (el evento `toggle` no burbujea: se escucha en captura). Idempotente. */
export function wirePeopleGroups(container, openState) {
  if (!container || !openState || container.__peopleOpenState === openState) return;
  container.__peopleOpenState = openState;
  container.addEventListener(
    "toggle",
    (e) => {
      const group = e.target;
      if (group && group.classList && group.classList.contains("people-group")) openState.set(group.dataset.group, group.open);
    },
    true
  );
}

/**
 * Las personas como opciones de un <select>: <optgroup> por departamento (o plano si solo hay un grupo).
 * @param {{labelOf?: (member: object) => string}} [opts]
 */
export function memberOptionsHtml(members, selectedUid, { labelOf } = {}) {
  const label = labelOf || ((m) => m.name || "Sin nombre");
  const option = (m) => `<option value="${escapeHtml(m.uid)}"${m.uid === selectedUid ? " selected" : ""}>${escapeHtml(label(m))}</option>`;
  const list = (members || []).filter(Boolean);
  const groups = groupMembersByDepartment(list);
  if (groups.length <= 1) return list.map(option).join("");
  return groups.map((g) => `<optgroup label="${escapeHtml(g.label)}">${g.members.map(option).join("")}</optgroup>`).join("");
}

const avatarHtml = (m) => `<span class="avatar avatar--sm" style="background:${colorFromString(m.uid)}">${initials(m.name)}</span>`;

/**
 * Popover agrupado junto a un botón (la barra de selección múltiple está abajo, así que crece hacia arriba).
 *   mode "pick":  un clic en una persona la elige y cierra → onPick(member)
 *   mode "check": casillas que se aplican al momento y no cierran → onToggle(uid, checked)
 * @returns {{close: () => void, element: HTMLElement}}
 */
export function openPeoplePopover(anchorRect, { className = "", title = "", members = [], mode = "pick", selectedUids = [], focusDepartment = "", onPick, onToggle } = {}) {
  document.querySelectorAll(".people-popover").forEach((p) => p.remove());

  const byUid = new Map((members || []).filter(Boolean).map((m) => [m.uid, m]));
  const itemHtml =
    mode === "check"
      ? (m, sel) => `
      <label class="filter-popover__item">
        <input type="checkbox" data-uid="${escapeHtml(m.uid)}"${sel ? " checked" : ""}>
        ${avatarHtml(m)}
        <span>${escapeHtml(m.name)}</span>
      </label>`
      : (m) => `
      <button type="button" class="filter-popover__item people-pick" data-uid="${escapeHtml(m.uid)}">
        ${avatarHtml(m)}
        <span>${escapeHtml(m.name)}</span>
      </button>`;

  const openState = new Map();
  const pop = document.createElement("div");
  pop.className = `people-popover filter-popover ${className}`.trim();
  pop.innerHTML = `<div class="columns-menu__title">${escapeHtml(title)}</div>${peopleGroupsHtml(members, { selectedUids, focusDepartment, openState, itemHtml })}`;
  document.body.appendChild(pop);
  wirePeopleGroups(pop, openState);

  const left = Math.min(anchorRect.left, window.innerWidth - pop.offsetWidth - 12);
  pop.style.left = `${Math.max(8, left)}px`;
  pop.style.bottom = `${Math.max(8, window.innerHeight - anchorRect.top + 8)}px`;

  function close() {
    document.removeEventListener("click", onOutside);
    document.removeEventListener("keydown", onKeydown);
    pop.remove();
  }
  function onOutside(e) { if (!pop.contains(e.target)) close(); }
  function onKeydown(e) { if (e.key === "Escape") close(); }

  if (mode === "check") {
    pop.querySelectorAll("input[type=\"checkbox\"][data-uid]").forEach((cb) => {
      cb.addEventListener("change", () => {
        refreshPeopleGroupCounts(pop, { itemSelector: "input[type=\"checkbox\"][data-uid]", isSelected: (el) => el.checked });
        if (onToggle) onToggle(cb.dataset.uid, cb.checked);
      });
    });
  } else {
    pop.querySelectorAll(".people-pick").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const member = byUid.get(btn.dataset.uid);
        close();
        if (member && onPick) onPick(member);
      });
    });
  }

  // setTimeout: que el mismo clic que abre el popover no lo cierre al instante.
  setTimeout(() => {
    document.addEventListener("click", onOutside);
    document.addEventListener("keydown", onKeydown);
  }, 0);

  return { close, element: pop };
}
