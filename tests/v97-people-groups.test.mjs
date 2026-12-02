// v97 · Selector de personas por departamento (desplegables clasificados al asignar tareas).
//  1) groupMembersByDepartment (departments.js, puro): orden, etiquetas, nombres, «Sin departamento», «Diseño» antiguo.
//  2) people-picker.js: peopleGroupsHtml (plano si un solo grupo, abierto/cerrado), contadores, memoria de lo abierto,
//     memberOptionsHtml (<optgroup>) y openPeoplePopover («pick» y «check»), todo en jsdom.
//  3) Integración (jsdom, código real): Responsables del modal de tarea, desplegables de etapa, relevo de etapa y
//     barra de selección múltiple («Asignar a…» y «Añadir colaboradores»); equipos sin departamentos = lista plana de siempre.
//  4) Cableado en los demás sitios, CSS y entrega.
import fs from "node:fs";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
globalThis.MutationObserver = window.MutationObserver;
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
const change = (el, props = {}) => { Object.assign(el, props); el.dispatchEvent(new window.Event("change", { bubbles: true })); };

const members = [
  { uid: "u1", name: "Álvaro Gil", department: "diseno-industria" },
  { uid: "u2", name: "Beatriz Soto", department: "diseno-industria" },
  { uid: "u3", name: "Carlos Ruiz", department: "diseno-automocion" },
  { uid: "u4", name: "Diana Pérez", department: "tecnicos" },
  { uid: "u5", name: "Elena Mora", department: "tecnicos" },
  { uid: "u6", name: "Fran Lara", department: "produccion" },
  { uid: "u7", name: "Gema Ortiz", department: "almacen" },
  { uid: "u8", name: "Hugo Vega", department: "diseno" }, // el «Diseño» antiguo, sin sector
  { uid: "u9", name: "Irene Sanz" }, // sin departamento
  { uid: "u10", name: "Jorge Díaz", department: "ya-no-existe" }, // valor que ya no existe → «Sin departamento»
  { uid: "u11", name: "Ángela Ríos", department: "diseno-industria" }, // la tilde no la manda al final
];
const noDept = members.map(({ department, ...m }) => m);
const names = (list) => list.map((m) => m.name);

// ---------------------------------------------------------------- 1) agrupación (puro)
const { groupMembersByDepartment } = await import("../js/departments.js");
{
  const original = members.map((m) => m.uid);
  const groups = groupMembersByDepartment(members);
  eq("los grupos salen en el orden de DEPARTMENTS, luego el «Diseño» antiguo y al final «Sin departamento»", groups.map((g) => g.value), ["diseno-industria", "diseno-automocion", "tecnicos", "produccion", "almacen", "diseno", ""]);
  eq("…con sus etiquetas", groups.map((g) => g.label), ["Diseño - Industria", "Diseño - Automoción", "Técnicos", "Producción", "Almacén", "Diseño (sin sector)", "Sin departamento"]);
  eq("dentro de cada grupo se ordena por nombre sin distinguir tildes (Álvaro, Ángela, Beatriz)", names(groups[0].members), ["Álvaro Gil", "Ángela Ríos", "Beatriz Soto"]);
  eq("«Sin departamento» recoge a quien no tiene y a quien tiene un valor que ya no existe", names(groups[6].members), ["Irene Sanz", "Jorge Díaz"]);
  eq("no se pierde ni se repite nadie", groups.flatMap((g) => g.members.map((m) => m.uid)).sort(), [...original].sort());
  eq("no altera el orden de la lista que recibe", members.map((m) => m.uid), original);
  eq("los grupos vacíos no salen", groupMembersByDepartment([members[3]]).map((g) => g.value), ["tecnicos"]);
  eq("sin personas, ni grupos (también con null)", [groupMembersByDepartment([]), groupMembersByDepartment(null), groupMembersByDepartment([null, undefined])], [[], [], []]);
  eq("sin ningún departamento, un único grupo «Sin departamento»", groupMembersByDepartment(noDept).map((g) => g.value), [""]);
  eq("un nombre ausente no rompe el orden", groupMembersByDepartment([{ uid: "a", department: "tecnicos" }, { uid: "b", name: "Ana", department: "tecnicos" }])[0].members.map((m) => m.uid), ["a", "b"]);
  eq("«Almacén» (v94) tiene grupo propio", groups.find((g) => g.value === "almacen").label, "Almacén");
}

// ---------------------------------------------------------------- 2) componente (jsdom)
const { peopleGroupsHtml, refreshPeopleGroupCounts, wirePeopleGroups, memberOptionsHtml, openPeoplePopover, AUTO_OPEN_MAX_PEOPLE } = await import("../js/components/people-picker.js");
const chipHtml = (m, sel) => `<button type="button" class="chip${sel ? " is-selected" : ""}" data-uid="${m.uid}">${m.name}</button>`;
const render = (list, opts = {}) => { const host = document.createElement("div"); host.className = "chip-select"; host.innerHTML = peopleGroupsHtml(list, { itemHtml: chipHtml, ...opts }); document.body.appendChild(host); return host; };
const groupEl = (host, key) => $(`details.people-group[data-group="${key}"]`, host);
{
  const host = render(members);
  eq("con ≥ 2 departamentos salen 7 grupos desplegables con todas las personas dentro", [$$("details.people-group", host).length, $$(".chip", host).length], [7, 11]);
  eq("cada grupo lleva su nombre y cuántas personas tiene en la cabecera", $$("summary.people-group__head", host).map((s) => `${$(".people-group__name", s).textContent}|${$(".people-group__count", s).textContent}`), ["Diseño - Industria|3", "Diseño - Automoción|1", "Técnicos|2", "Producción|1", "Almacén|1", "Diseño (sin sector)|1", "Sin departamento|2"]);
  eq("con más de 8 personas arrancan plegados (ninguno abierto)", [AUTO_OPEN_MAX_PEOPLE, $$("details[open]", host).length], [8, 0]);
  eq("la clave de «Sin departamento» es none", $$("details.people-group", host).map((d) => d.dataset.group), ["diseno-industria", "diseno-automocion", "tecnicos", "produccion", "almacen", "diseno", "none"]);
  host.remove();

  const withSel = render(members, { selectedUids: ["u4", "u9"] });
  eq("se abre el grupo que tiene a alguien elegido y su contador dice «elegidas/total»", [groupEl(withSel, "tecnicos").open, groupEl(withSel, "none").open, groupEl(withSel, "produccion").open, $(".people-group__count", groupEl(withSel, "tecnicos")).textContent, $(".people-group__count", groupEl(withSel, "tecnicos")).classList.contains("has-selection")], [true, true, false, "1/2", true]);
  eq("las personas elegidas llegan marcadas a quien pinta el elemento (itemHtml)", $$(".chip.is-selected", withSel).map((c) => c.dataset.uid).sort(), ["u4", "u9"]);
  withSel.remove();

  const focus = render(members, { focusDepartment: "produccion" });
  eq("se abre el departamento de quien usa Chusy (y solo ese)", $$("details[open]", focus).map((d) => d.dataset.group), ["produccion"]);
  focus.remove();

  const memo = render(members, { selectedUids: ["u4"], openState: new Map([["tecnicos", false], ["almacen", true]]) });
  eq("lo que la persona abrió o cerró a mano manda sobre las reglas (aunque haya alguien elegido)", [groupEl(memo, "tecnicos").open, groupEl(memo, "almacen").open], [false, true]);
  memo.remove();

  const small = render(members.slice(0, 5)); // 5 personas en 3 departamentos
  eq("con pocas personas (≤ 8) no hay nada que plegar: todos los grupos salen abiertos", [$$("details.people-group", small).length, $$("details[open]", small).length], [3, 3]);
  small.remove();

  const one = render(members.filter((m) => m.department === "diseno-industria"));
  eq("con un solo departamento no se agrupa: lista plana, en el orden recibido", [$$("details", one).length, $$(".chip", one).map((c) => c.dataset.uid)], [0, ["u1", "u2", "u11"]]);
  one.remove();
  const flat = render(noDept);
  eq("sin departamentos (equipo sin clasificar) todo sigue como antes: 11 chips planos", [$$("details", flat).length, $$(".chip", flat).length, $$(".chip", flat).map((c) => c.dataset.uid)], [0, 11, noDept.map((m) => m.uid)]);
  flat.remove();
  eq("sin personas, nada", peopleGroupsHtml([], { itemHtml: chipHtml }), "");

  // contadores en vivo
  const live = render(members);
  const tec = groupEl(live, "tecnicos");
  $$(".chip", tec).forEach((c) => c.classList.add("is-selected"));
  refreshPeopleGroupCounts(live);
  eq("refreshPeopleGroupCounts: marcar a las dos personas de Técnicos → «2/2» y resaltado", [$(".people-group__count", tec).textContent, $(".people-group__count", tec).classList.contains("has-selection")], ["2/2", true]);
  $$(".chip", tec).forEach((c) => c.classList.remove("is-selected"));
  refreshPeopleGroupCounts(live);
  eq("…y al desmarcar, otra vez solo el total y sin resaltado", [$(".people-group__count", tec).textContent, $(".people-group__count", tec).classList.contains("has-selection")], ["2", false]);
  eq("los demás grupos no se tocan", $$(".people-group__count", live).map((c) => c.textContent), ["3", "1", "2", "1", "1", "1", "2"]);
  refreshPeopleGroupCounts(null);

  // memoria de lo abierto
  class CountingMap extends Map { constructor() { super(); this.sets = 0; } set(k, v) { this.sets++; return super.set(k, v); } }
  const state = new CountingMap();
  wirePeopleGroups(live, state);
  wirePeopleGroups(live, state); // idempotente: no duplica el oyente
  const alm = groupEl(live, "almacen");
  alm.open = true;
  alm.dispatchEvent(new window.Event("toggle"));
  eq("wirePeopleGroups anota lo que se abre (una sola vez aunque se cablee dos veces)", [state.get("almacen"), state.sets], [true, 1]);
  alm.open = false;
  alm.dispatchEvent(new window.Event("toggle"));
  eq("…y lo que se cierra", state.get("almacen"), false);
  wirePeopleGroups(null, state);
  wirePeopleGroups(live, null);
  live.remove();
}
{
  const sel = document.createElement("select");
  sel.innerHTML = `<option value="">—</option>${memberOptionsHtml(members, "u5")}`;
  document.body.appendChild(sel);
  eq("memberOptionsHtml: un <optgroup> por departamento, en el mismo orden", $$("optgroup", sel).map((g) => g.label), ["Diseño - Industria", "Diseño - Automoción", "Técnicos", "Producción", "Almacén", "Diseño (sin sector)", "Sin departamento"]);
  eq("…con todas las personas y la elegida seleccionada (el valor de <select> no cambia de significado)", [$$("option[value^=\"u\"]", sel).length, sel.value, $("optgroup[label=\"Técnicos\"]", sel).textContent.replace(/\s+/g, " ").trim()], [11, "u5", "Diana PérezElena Mora"]);
  sel.remove();
  const flatSel = document.createElement("select");
  flatSel.innerHTML = memberOptionsHtml(noDept, "u2", { labelOf: (m) => `${m.name}!` });
  eq("sin departamentos, opciones planas (sin <optgroup>) y con la etiqueta que pida quien llama", [$$("optgroup", flatSel).length, $$("option", flatSel).length, flatSel.value, $("option", flatSel).textContent], [0, 11, "u2", "Álvaro Gil!"]);
  eq("sin nombre, «Sin nombre»; los nombres con HTML se escapan", memberOptionsHtml([{ uid: "x" }, { uid: "y", name: "<b>Tina</b>" }], ""), "<option value=\"x\">Sin nombre</option><option value=\"y\">&lt;b&gt;Tina&lt;/b&gt;</option>");
}

// popover
{
  const picks = [];
  const handle = openPeoplePopover({ left: 100, top: 500 }, { className: "x-test", title: "Asignar a…", members, mode: "pick", focusDepartment: "tecnicos", onPick: (m) => picks.push(m.uid) });
  const pop = $(".people-popover");
  check("«pick»: popover con la clase pedida, el título y los grupos", !!pop && pop.classList.contains("x-test") && pop.classList.contains("filter-popover") && $(".columns-menu__title", pop).textContent === "Asignar a…" && $$("details.people-group", pop).length === 7);
  eq("…con un botón por persona y abierto el departamento de quien usa Chusy", [$$(".people-pick", pop).length, $$("details[open]", pop).map((d) => d.dataset.group)], [11, ["tecnicos"]]);
  eq("…y crece hacia arriba (anclado por abajo, junto al botón de la barra)", [pop.style.bottom, pop.style.left], [`${window.innerHeight - 500 + 8}px`, "100px"]);
  const second = openPeoplePopover({ left: 10, top: 300 }, { members, mode: "pick", title: "Otra", onPick() {} });
  eq("abrir otro popover quita el anterior (solo hay uno, y es el nuevo)", [$$(".people-popover").length, $(".columns-menu__title").textContent, handle.element.isConnected], [1, "Otra", false]);
  second.close();
  eq("close() lo quita", $$(".people-popover").length, 0);

  const h2 = openPeoplePopover({ left: 100, top: 500 }, { members, mode: "pick", title: "Asignar a…", onPick: (m) => picks.push(m.uid) });
  click($(".people-pick[data-uid=\"u5\"]", h2.element));
  eq("elegir a una persona llama a onPick con ella y cierra el popover", [picks, $$(".people-popover").length], [["u5"], 0]);

  openPeoplePopover({ left: 100, top: 500 }, { members, mode: "pick", title: "Asignar a…", onPick: (m) => picks.push(m.uid) });
  await tick(5);
  click(document.body);
  eq("un clic fuera lo cierra", $$(".people-popover").length, 0);
  openPeoplePopover({ left: 100, top: 500 }, { members, mode: "pick", title: "Asignar a…", onPick() {} });
  await tick(5);
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  eq("Escape lo cierra", $$(".people-popover").length, 0);
  openPeoplePopover({ left: 100, top: 500 }, { members, mode: "pick", title: "Asignar a…", onPick() {} });
  click($(".people-popover .columns-menu__title"));
  eq("un clic dentro del popover (en el título, en una cabecera) no lo cierra", $$(".people-popover").length, 1);
  $$(".people-popover").forEach((p) => p.remove());

  const toggles = [];
  const h3 = openPeoplePopover({ left: 100, top: 500 }, { className: "bulk-collab-popover", members, mode: "check", title: "Añadir colaboradores", selectedUids: ["u4"], onToggle: (uid, checked) => toggles.push([uid, checked]) });
  const cp = h3.element;
  eq("«check»: casillas por persona (la ya asignada, marcada) y se abre el grupo que la tiene", [$$("input[type=\"checkbox\"][data-uid]", cp).length, $$("input:checked", cp).map((c) => c.dataset.uid), $$("details[open]", cp).map((d) => d.dataset.group)], [11, ["u4"], ["tecnicos"]]);
  eq("…la cabecera del grupo ya dice «1/2»", $(".people-group__count", $("details[data-group=\"tecnicos\"]", cp)).textContent, "1/2");
  const cb5 = $("input[data-uid=\"u5\"]", cp);
  cb5.click();
  eq("marcar una casilla llama a onToggle(uid, true), actualiza el contador y NO cierra el popover", [toggles, $(".people-group__count", $("details[data-group=\"tecnicos\"]", cp)).textContent, $$(".people-popover").length], [[["u5", true]], "2/2", 1]);
  cb5.click();
  eq("desmarcar llama a onToggle(uid, false) y baja el contador", [toggles[1], $(".people-group__count", $("details[data-group=\"tecnicos\"]", cp)).textContent], [["u5", false], "1/2"]);
  h3.close();

  const hf = openPeoplePopover({ left: 5, top: 100 }, { members: noDept, mode: "pick", title: "Asignar a…", onPick() {} });
  eq("sin departamentos el popover es una lista plana de siempre (sin desplegables)", [$$("details", hf.element).length, $$(".people-pick", hf.element).length], [0, 11]);
  hf.close();
}

// ---------------------------------------------------------------- 3) integración con el código real
document.body.innerHTML = "<div id=\"modal-root\"></div><div class=\"main-col\"></div>";
const clear = () => { $$(".modal-overlay, .people-popover, .context-menu, .bulk-toolbar-anchor").forEach((n) => n.remove()); };
{
  const { openTaskModal } = await import("../js/components/task-modal.js");
  const project = { id: "P", name: "Proyecto", sections: [{ id: "s1", name: "S", order: 0 }] };
  const me = { uid: "u4", name: "Diana", role: "member", department: "tecnicos" };
  openTaskModal({ project, teamMembers: members, allProjects: [project], tagsRegistry: [], currentUserProfile: me, onSaved() {}, onClosed() {} });
  await tick(30);
  const box = $("#t-assignees");
  eq("modal de tarea: Responsables en 7 grupos de departamento con las 11 personas", [$$("details.people-group", box).length, $$(".chip[data-uid]", box).length], [7, 11]);
  eq("…abierto el departamento de quien crea la tarea y plegados los demás", $$("details[open]", box).map((d) => d.dataset.group), ["tecnicos"]);
  const u6 = $(".chip[data-uid=\"u6\"]", box);
  click(u6);
  const prod = $("details[data-group=\"produccion\"]", box);
  eq("elegir a alguien marca su chip y actualiza «elegidas/total» de su departamento", [u6.classList.contains("is-selected"), $(".people-group__count", prod).textContent, $(".people-group__count", prod).classList.contains("has-selection")], [true, "1/1", true]);
  click(u6);
  eq("…y desmarcarlo lo deja como estaba", [u6.classList.contains("is-selected"), $(".people-group__count", prod).textContent], [false, "1"]);

  const wfSelect = $("select[data-wf-who=\"design\"]");
  eq("los desplegables de responsable de cada etapa también van por departamento (<optgroup>)", [!!wfSelect, wfSelect && $$("optgroup", wfSelect).length, wfSelect && $$("option[value^=\"u\"]", wfSelect).length], [true, 7, 11]);
  change(wfSelect, { value: "u7" });
  eq("elegir a alguien en el desplegable de una etapa lo marca también en Responsables, con su contador", [$(".chip[data-uid=\"u7\"]", box).classList.contains("is-selected"), $(".people-group__count", $("details[data-group=\"almacen\"]", box)).textContent], [true, "1/1"]);
  clear();

  // equipo sin departamentos: igual que antes (sin grupos, sin <optgroup>)
  openTaskModal({ project, teamMembers: noDept, allProjects: [project], tagsRegistry: [], currentUserProfile: { uid: "u4", name: "Diana", role: "member" }, onSaved() {}, onClosed() {} });
  await tick(30);
  const flatBox = $("#t-assignees");
  eq("equipo sin departamentos: Responsables sigue siendo la lista plana de chips (sin grupos) y el modal funciona igual", [$$(".people-group", flatBox).length, $$(".chip[data-uid]", flatBox).length, $$("select[data-wf-who] optgroup").length], [0, 11, 0]);
  click($(".chip[data-uid=\"u3\"]", flatBox));
  eq("…y se puede elegir a alguien", $(".chip[data-uid=\"u3\"]", flatBox).classList.contains("is-selected"), true);
  clear();
}

{
  const ws = await import("../js/workflow-stages.js");
  const wc = await import("../js/work-calendar.js");
  const { openStageHandoffDialog } = await import("../js/components/stage-handoff.js");
  const cfg = wc.normalizeWorkCalendar({ holidays: [], absences: [] });
  const p = openStageHandoffDialog({ workflow: ws.updateStage(ws.defaultWorkflow(), "purchase", { assigneeId: "u5" }), from: "design", to: "purchase", taskTitle: "T", teamMembers: members, cfg, today: "2026-11-03" });
  const who = $("#sh-who");
  eq("relevo de etapa: el desplegable de responsable va por departamento y conserva el preseleccionado", [!!who, who && $$("optgroup", who).length, who && who.value], [true, 7, "u5"]);
  click($("#sh-cancel"));
  await p;
  clear();
  const p2 = openStageHandoffDialog({ workflow: ws.updateStage(ws.defaultWorkflow(), "purchase", { assigneeId: "u2" }), from: "design", to: "purchase", taskTitle: "T", teamMembers: noDept, cfg, today: "2026-11-03" });
  eq("relevo de etapa sin departamentos: opciones planas como siempre", [$$("#sh-who optgroup").length, $("#sh-who").value], [0, "u2"]);
  click($("#sh-cancel"));
  await p2;
  clear();
}

{
  const { renderBulkToolbar, removeBulkToolbar } = await import("../js/components/bulk-toolbar.js");
  globalThis.__fb = { collections: {}, sets: [], updates: [] };
  const tasks = [{ id: "A", title: "Uno", projectId: "P", assigneeIds: ["u1"] }, { id: "B", title: "Dos", projectId: "P", assigneeIds: [] }];
  const toolbar = (list) => renderBulkToolbar({ selectedTasks: tasks, teamMembers: list, project: { id: "P", name: "P", sections: [] }, projects: [{ id: "P", name: "P" }], currentUser: { uid: "u4", name: "Diana", department: "tecnicos" }, onClearSelection() {} });
  toolbar(members);
  click($("[data-action=\"assign\"]"));
  const pop = $(".people-popover.bulk-assign-popover");
  eq("barra de selección: «Asignar a alguien» abre un popover agrupado por departamento (ya no un menú plano)", [!!pop, pop && $$("details.people-group", pop).length, pop && $$(".people-pick", pop).length, $$(".context-menu").length], [true, 7, 11, 0]);
  eq("…con abierto el departamento de quien está usando Chusy", $$("details[open]", pop).map((d) => d.dataset.group), ["tecnicos"]);
  click($(".people-pick[data-uid=\"u6\"]", pop));
  await tick(20);
  const assigned = (globalThis.__fb.updates || []).filter((u) => u.fields && Array.isArray(u.fields.assigneeIds));
  eq("elegir a una persona asigna las dos tareas seleccionadas solo a ella (misma lógica de siempre) y cierra el popover", [assigned.map((u) => u.fields.assigneeIds.join(",")), $$(".people-popover").length], [["u6", "u6"], 0]);

  // «Añadir colaboradores» (desde «···»): casillas agrupadas
  click($("[data-action=\"more\"]"));
  await tick(5);
  const item = $$(".context-menu__item").find((b) => /colaboradores/i.test(b.textContent));
  check("«···» ofrece «Agregar colaboradores…»", !!item);
  if (item) {
    click(item);
    const cp = $(".people-popover.bulk-collab-popover");
    eq("«Añadir colaboradores»: casillas agrupadas por departamento y mantiene su clase de siempre", [!!cp, cp && $$("details.people-group", cp).length, cp && $$("input[type=\"checkbox\"][data-uid]", cp).length], [true, 7, 11]);
    eq("…con ya marcado quien figura en TODAS las tareas seleccionadas (nadie, aquí) y el departamento propio abierto", [cp && $$("input:checked", cp).length, cp && $$("details[open]", cp).map((d) => d.dataset.group)], [0, ["tecnicos"]]);
    globalThis.__fb.updates = [];
    $("input[data-uid=\"u2\"]", cp).click();
    await tick(20);
    eq("marcar una casilla añade a esa persona como colaboradora (escritura real) sin cerrar el popover", [(globalThis.__fb.updates || []).some((u) => u.fields && u.fields.assigneeIds), $$(".people-popover").length], [true, 1]);
  }
  clear();
  removeBulkToolbar();
  document.body.innerHTML = "<div id=\"modal-root\"></div><div class=\"main-col\"></div>";
  toolbar(noDept);
  click($("[data-action=\"assign\"]"));
  eq("barra de selección sin departamentos: el popover es una lista plana (11 personas, sin desplegables)", [$$("details", $(".people-popover")).length, $$(".people-pick").length], [0, 11]);
  clear();
  delete globalThis.__fb;
}

// ---------------------------------------------------------------- 4) cableado en el resto, CSS y entrega
{
  const qc = read("js/components/quick-create-modal.js");
  check("Creación Rápida: el reparto por personas usa los grupos (peopleGroupsHtml), con la memoria de lo abierto y el departamento propio", /import \{ peopleGroupsHtml, wirePeopleGroups \} from "\.\/people-picker\.js"/.test(qc) && /peopleOpen: new Map\(\)/.test(qc) && /const peopleChips = peopleGroupsHtml\(assignableMembers, \{[\s\S]*?focusDepartment: \(currentUser && currentUser\.department\) \|\| ""[\s\S]*?openState: state\.peopleOpen/.test(qc) && /wirePeopleGroups\(overlay, state\.peopleOpen\);\n\s*overlay\.querySelectorAll\("\[data-assign-person\]"\)/.test(qc));
  check("Creación Rápida: los chips conservan su atributo data-assign-person y su clase is-selected", /class="chip\$\{selected \? " is-selected" : ""\}" data-assign-person="\$\{m\.uid\}"/.test(qc));
  const qa = read("js/components/quick-create-admin-modal.js");
  check("plantillas de Creación Rápida (admin): el responsable de cada etapa va por departamento", /memberOptionsHtml\(stageMembers, st\[k\]\.assigneeId\)/.test(qa) && /from "\.\/people-picker\.js"/.test(qa));
  const wcm = read("js/components/work-calendar-modal.js");
  check("calendario laboral: el desplegable de persona (ausencias) va por departamento", /return memberOptionsHtml\(list, selected\);/.test(wcm) && /from "\.\/people-picker\.js"/.test(wcm));
  const tm = read("js/components/task-modal.js");
  check("modal de tarea: Responsables con peopleGroupsHtml, contadores al marcar (clic y desplegable de etapa) y memoria de lo abierto", /peopleGroupsHtml\(/.test(tm) && (tm.match(/refreshPeopleGroupCounts\(/g) || []).length === 2 && /wirePeopleGroups\(assigneesBox, peopleOpenState\)/.test(tm) && /memberOptionsHtml\(members, s\.assigneeId\)/.test(tm));
  const bt = read("js/components/bulk-toolbar.js");
  check("barra de selección: «Asignar» y «Añadir colaboradores» usan openPeoplePopover; el menú contextual sigue para el resto de acciones", (bt.match(/openPeoplePopover\(/g) || []).length === 2 && /mode: "pick"/.test(bt) && /mode: "check"/.test(bt) && /openContextMenu\(/.test(bt) && !/label: m\.name,\s*icon: "👤"/.test(bt));
  const mm = read("js/modal-manager.js");
  check("gestor de ventanas: las cabeceras de grupo (<summary>) cuentan como enfocables y el contenido de un grupo plegado no", /\[tabindex\]"/.test(mm) && /summary/.test(mm) && /DETAILS/.test(mm));

  const modern = read("css/15-modern.css");
  const vars = read("css/01-variables.css");
  const used = [...new Set([...modern.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))];
  eq("15-modern.css: todas las variables que usa (también las del selector de personas) existen", used.filter((v) => !new RegExp(`${v}\\s*:`).test(vars)), []);
  check("CSS del selector: grupos desplegables, cabecera con contador, cuerpo con las personas, versión de popover y botón de elegir", [".people-group {", ".people-group__head {", ".people-group__count.has-selection", ".people-group__body {", ".people-popover .people-group__body", ".filter-popover__item.people-pick", ".chip-select > .people-group"].every((s) => modern.includes(s)));
  check("desplegables nativos como pide la guía de acordeones: <details>/<summary>, sin encabezados dentro del summary, sin `name` (no exclusivos) y sin teclado propio", (() => { const host = render(members); const ok = $$("summary", host).every((sm) => !sm.querySelector("h1,h2,h3,h4,h5,h6")) && $$("details", host).every((d) => !d.hasAttribute("name") && !d.hasAttribute("role")); host.remove(); return ok; })() && !/ArrowDown|ArrowUp|roving|tabindex/.test(read("js/components/people-picker.js").replace(/\/\/[^\n]*/g, "")));
  check("animación de abrir/cerrar con ::details-content solo si no se pidió movimiento reducido, y la flecha gira con `rotate`", /\.people-group::details-content \{ interpolate-size: allow-keywords; overflow: clip; contain: layout; \}/.test(modern) && /\.people-group:not\(\[open\]\)::details-content \{ block-size: 0; \}/.test(modern) && /@media \(prefers-reduced-motion: no-preference\) \{\s*\.people-group__head::before \{ transition: rotate 0\.2s; \}\s*\.people-group::details-content \{[^}]*transition-behavior: allow-discrete;/.test(modern) && /rotate: -45deg;/.test(modern) && /\.people-group\[open\] > \.people-group__head::before \{ rotate: 45deg; \}/.test(modern));
  check("…sin colores sueltos (solo variables de tema: vale en oscuro, claro y clásico)", !/#[0-9a-fA-F]{3,8}\b/.test(modern.slice(modern.indexOf("/* 9. Selector de personas"))));
  check("…ni !important ni outline: none", !/!important/.test(modern) && !/outline:\s*(none|0)\b/.test(modern));

  const { RELEASES } = await import("../js/whats-new.js");
  const r97 = RELEASES.find((r) => r.id === 97);
  check("Novedades v97: cuenta que al asignar la gente sale por departamentos", !!r97 && /departamento/i.test(JSON.stringify(r97)) && /asign|responsable/i.test(JSON.stringify(r97)));
  const readme = read("README.md");
  check("README: documenta el selector por departamento (people-picker.js, groupMembersByDepartment) y el apartado 3.29", /### 3\.29 [^\n]*departamento[^\n]*\(v97\)/i.test(readme) && /people-picker\.js/.test(readme) && /groupMembersByDepartment/.test(readme));
}

done("v97 · Selector de personas por departamento");
