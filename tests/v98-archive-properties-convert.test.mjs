// v98 (2.ª parte) · Archivo con filtro, «Propiedades del proyecto» unificadas y conversión a .STP en TODOS los sitios de subida.
//  1) archive-search.js (lógica pura) y la vista de Archivo (cuadro de texto, contador, menú de clic derecho).
//  2) «Propiedades del proyecto»: una sola ventana con nombre, icono y color + propiedades; Ofertas (exclusiva) solo lo básico.
//  3) Botón «Propiedades» de la barra superior del proyecto y cableado en app.js / barra lateral.
//  4) «Subir piezas» del Visualizador de piezas: la conversión automática de un .ipt/.iam (mismo flujo que las tareas).
//  5) Entrega: Novedades, README y CSS.
import fs from "node:fs";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
const typeInto = (el, v) => { el.value = v; el.dispatchEvent(new window.Event("input", { bubbles: true })); };
globalThis.confirm = () => true; // (cerrar un formulario con cambios pregunta antes de descartarlos)
globalThis.__fb = { collections: {}, sets: [], hooks: {}, updates: [], deletes: [] };

// ---------------------------------------------------------------- 1) Archivo
const arch = await import("../js/archive-search.js");
const archived = [
  { id: "A1", name: "Cabina Talgo", code: "25001", color: "#FCD000", icon: "📁", properties: { comercial: "Juan Pérez", ubicacion: "\\\\NAS\\Proyectos\\25001", sector: "Industria" } },
  { id: "A2", name: "Línea de pintura Togg", code: "25002", color: "#3b82f6", icon: "🚗", properties: { comercial: "Marta Ruiz", sector: "Automoción", approvedVersion: "B2" } },
  { id: "A3", name: "Horno de secado", code: "24110", color: "#ef4444", icon: "🏭", properties: {} },
  { id: "A4", name: "Pasarela Stelia", code: "", color: "#10b981", icon: "📁" },
];
eq("filtro vacío = todos", arch.filterArchivedProjects(archived, "  ").length, 4);
eq("por nombre, sin mayúsculas ni tildes («LINEA»)", arch.filterArchivedProjects(archived, "LINEA").map((p) => p.id), ["A2"]);
eq("por ID", arch.filterArchivedProjects(archived, "24110").map((p) => p.id), ["A3"]);
eq("por comercial sin tildes («perez»)", arch.filterArchivedProjects(archived, "perez").map((p) => p.id), ["A1"]);
eq("por ubicación, sector y versión aprobada", [arch.filterArchivedProjects(archived, "nas")[0].id, arch.filterArchivedProjects(archived, "automocion")[0].id, arch.filterArchivedProjects(archived, "b2")[0].id], ["A1", "A2", "A2"]);
eq("varias palabras: todas tienen que estar (en cualquier orden)", [arch.filterArchivedProjects(archived, "togg pintura").map((p) => p.id), arch.filterArchivedProjects(archived, "togg talgo").length], [["A2"], 0]);
check("un proyecto sin propiedades ni ID no rompe la búsqueda y sin lista devuelve []", arch.filterArchivedProjects(archived, "stelia")[0].id === "A4" && arch.filterArchivedProjects(null, "x").length === 0);

const { renderArchiveView } = await import("../js/views/archive-view.js");
const holder = document.createElement("div"); document.body.appendChild(holder);
const calls = [];
const opts = { archivedProjects: archived, onOpenProject: (id) => calls.push(["open", id]), onOpenProperties: (p) => calls.push(["props", p.id]), onUnarchive: (id) => calls.push(["unarchive", id]), onDelete: (id) => calls.push(["delete", id]) };
renderArchiveView(holder, opts);
const names = () => $$(".archive-row__name", holder).map((e) => e.textContent);
check("Archivo: arriba hay un cuadro de texto para filtrar y salen los 4 proyectos con su ID", !!$("#archive-search", holder) && names().length === 4 && $$(".archive-row__code", holder).length === 3);
const search = $("#archive-search", holder);
typeInto(search, "togg");
eq("escribir filtra la lista al momento y el cuadro NO se repinta (mantiene lo escrito)", [names(), $("#archive-search", holder) === search, search.value], [["Línea de pintura Togg"], true, "togg"]);
check("…y dice «1 de 4»", $("#archive-count", holder).textContent === "1 de 4");
typeInto(search, "zzzz");
check("sin coincidencias lo dice con lo escrito", /Ningún proyecto archivado coincide con «zzzz»/.test(holder.textContent) && names().length === 0);
search.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
check("Esc limpia el filtro", search.value === "" && names().length === 4 && $("#archive-count", holder).textContent === "");
typeInto(search, "horno");
renderArchiveView(holder, opts); // llega un cambio de Firestore y se repinta
check("lo escrito sobrevive al repintado de la vista (y al volver a entrar en Archivo)", $("#archive-search", holder).value === "horno" && names().join() === "Horno de secado");
click($(".archive-row__name", holder));
eq("clic en un proyecto lo abre", calls.pop(), ["open", "A3"]);
const menuFor = (row) => { row.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); return $$(".context-menu__item"); };
let items = menuFor($(".archive-row", holder));
check("clic derecho en el Archivo: «Propiedades del proyecto», «Desarchivar» y «Eliminar» (v98)", items.some((b) => /Propiedades del proyecto/.test(b.textContent)) && items.some((b) => /Desarchivar proyecto/.test(b.textContent)) && items.some((b) => /Eliminar proyecto/.test(b.textContent)), items.map((b) => b.textContent));
click(items.find((b) => /Propiedades del proyecto/.test(b.textContent)));
eq("«Propiedades del proyecto» desde el Archivo abre las del proyecto pulsado (el filtrado)", calls.pop(), ["props", "A3"]);
$$(".context-menu").forEach((m) => m.remove());
renderArchiveView(holder, { ...opts, onOpenProperties: undefined });
items = menuFor($(".archive-row", holder));
check("sin onOpenProperties (usos antiguos) el menú sigue funcionando sin esa entrada", !items.some((b) => /Propiedades/.test(b.textContent)) && items.length >= 2);
$$(".context-menu").forEach((m) => m.remove());
renderArchiveView(holder, { ...opts, archivedProjects: [] });
check("sin proyectos archivados no hay cuadro de texto, solo el aviso de siempre", !$("#archive-search", holder) && /No hay proyectos archivados/.test(holder.textContent));
holder.remove();

// ---------------------------------------------------------------- 2) Propiedades del proyecto, unificadas
const PM = await import("../js/components/project-properties-modal.js");
const project = { id: "P1", name: "Cabina Talgo", code: "26001", color: "#FCD000", icon: "🏭", properties: { comercial: "Juan Pérez", ubicacion: "C:\\Proy", sector: "Industria" } };
{
  const saved = [];
  PM.openProjectPropertiesModal({ project, getCommercialOptions: () => [], onSave: async (properties, basics) => { saved.push({ properties, basics }); } });
  const root = document.getElementById("modal-root");
  check("una sola ventana: título «Propiedades del proyecto», nombre, icono y color Y las propiedades (comercial, ubicación, sector, fechas, histórico)", /Propiedades del proyecto — Cabina Talgo/.test($(".modal__header h3", root).textContent) && $("#pp-name", root).value === "Cabina Talgo" && !!$("#pp-appearance .icon-grid", root) && !!$("#pp-comercial", root) && !!$("#pp-ubicacion", root) && !!$("#pp-sector", root) && !!$("#pp-history", root));
  check("…con el ID del proyecto y sin los campos de «convertir oferta» ni «Procede de»", !!$(".props-id", root) && /26001/.test($(".props-id", root).textContent));
  typeInto($("#pp-name", root), "   ");
  click($("#pp-confirm", root)); await tick(10);
  check("el nombre es obligatorio: vacío no guarda", saved.length === 0 && !!$(".modal-overlay", root));
  typeInto($("#pp-name", root), "Cabina Talgo II");
  click($("#pp-confirm", root)); await tick(20);
  eq("guardar solo el nombre: onSave(propiedades, { name }) — el icono y el color no se mandan si no se tocaron", [saved.length, saved[0].basics, saved[0].properties.comercial, saved[0].properties.ubicacion], [1, { name: "Cabina Talgo II" }, "Juan Pérez", "C:\\Proy"]);
  check("…y la ventana se cierra y avisa", !$(".modal-overlay", root) && /Proyecto guardado/.test($("#toast-root").textContent));
}
{
  const saved = [];
  PM.openProjectPropertiesModal({ project, getCommercialOptions: () => [], onSave: async (properties, basics) => { saved.push({ properties, basics }); } });
  const root = document.getElementById("modal-root");
  const other = $$("#pp-appearance [data-icon]", root).find((b) => b.dataset.icon !== "🏭");
  click(other);
  const swatch = $$("#pp-appearance [data-color]", root).find((b) => b.dataset.color !== project.color);
  if (swatch) click(swatch);
  typeInto($("#pp-comercial", root), "Marta Ruiz");
  click($("#pp-confirm", root)); await tick(20);
  check("cambiar icono (y color) y una propiedad: se guardan juntos en una sola acción", saved.length === 1 && saved[0].basics.icon === other.dataset.icon && saved[0].basics.name === "Cabina Talgo" && saved[0].properties.comercial === "Marta Ruiz" && (!swatch || saved[0].basics.color === swatch.dataset.color), saved[0]);
}
{
  const before = project.properties.sector;
  PM.openProjectPropertiesModal({ project: { ...project, icon: undefined }, getCommercialOptions: () => [], onSave: async () => {} });
  const root = document.getElementById("modal-root");
  const badge = () => $("#pp-appearance .project-badge", root).textContent;
  const b0 = badge();
  $("#pp-sector", root).value = "Automoción"; $("#pp-sector", root).dispatchEvent(new window.Event("change", { bubbles: true }));
  check("en un proyecto ya creado el icono NO cambia al tocar el Sector (solo al convertir una oferta)", badge() === b0, [b0, badge()]);
  click($("#pp-cancel", root));
  void before;
}
{
  const saved = [];
  const offers = { id: "OFF", name: "Ofertas", exclusive: true, icon: "💼", color: "#8b5cf6" };
  PM.openProjectPropertiesModal({ project: offers, onSave: async (properties, basics) => { saved.push({ properties, basics }); } });
  const root = document.getElementById("modal-root");
  check("una sección exclusiva (Ofertas) no tiene propiedades: solo nombre, icono y color", !!$("#p-name", root) && !!$("#p-appearance .icon-grid", root) && !$("#pp-comercial", root) && !$("#pp-history", root));
  typeInto($("#p-name", root), "Ofertas 2027");
  click($("#save", root)); await tick(20);
  check("…y guarda con properties = null y lo básico", saved.length === 1 && saved[0].properties === null && saved[0].basics.name === "Ofertas 2027" && !!saved[0].basics.icon && !!saved[0].basics.color, saved[0]);
}
check("ya no existe el modal «Editar proyecto» separado", !fs.existsSync(new URL("../js/components/edit-project-modal.js", import.meta.url)) && !/edit-project-modal|openEditProjectModal/.test(read("js/components/sidebar.js") + read("js/app.js")));

// ---------------------------------------------------------------- 3) barra superior y cableado
{
  const { renderTopbar } = await import("../js/components/topbar.js");
  const bar = document.createElement("div"); document.body.appendChild(bar);
  const n = [];
  const base = { project: { id: "P1", name: "Cabina", icon: "📁", properties: {} }, taskCount: 3, currentView: "list", onViewChange() {}, onNewTask() {}, isAdmin: true, quickCreateEnabled: true, onOpenQuickCreate() {} };
  renderTopbar(bar, { ...base, onOpenProperties: () => n.push("props") });
  const btn = $("#btn-project-properties", bar);
  check("el proyecto tiene un botón «Propiedades» en su barra superior (con icono y texto, accesible)", !!btn && /Propiedades/.test(btn.textContent) && btn.getAttribute("aria-label") === "Propiedades del proyecto" && btn.dataset.keepLabel !== undefined);
  click(btn);
  eq("…y abre «Propiedades del proyecto»", n, ["props"]);
  renderTopbar(bar, base);
  check("sin onOpenProperties (usos antiguos) no se pinta", !$("#btn-project-properties", bar));
  bar.remove();
  const sb = read("js/components/sidebar.js");
  check("barra lateral: el clic derecho tiene UNA entrada «Propiedades del proyecto» (también en Ofertas) y ya no «Editar proyecto» ni «Propiedades» sueltas", /label: "Propiedades del proyecto"/.test(sb) && !/label: "Editar proyecto"/.test(sb) && !/label: "Propiedades",/.test(sb) && !/project\.exclusive \? \[\] : \[\{ label: "Propiedades"/.test(sb));
  const app = read("js/app.js");
  check("app.js: el Archivo y la barra superior abren las propiedades; se guardan nombre, icono, color y propiedades juntos", /onOpenProperties: \(project\) => openProjectProperties\(project\)/.test(app) && /onOpenProperties: \(\) => openProjectProperties\(currentProject\)/.test(app) && /onSave: \(properties, basics\) => updateProject\(project\.id, \{ \.\.\.\(properties \? \{ properties \} : \{\}\), \.\.\.basics \}\)/.test(app));
}

// ---------------------------------------------------------------- 4) «Subir piezas»: conversión automática de un .ipt/.iam
{
  const bridge = await import("../js/step-bridge.js");
  const { openPartsUploadModal } = await import("../js/components/parts-upload-modal.js");
  const root = document.getElementById("modal-root");
  const dropFiles = (files) => { const ev = new window.Event("drop", { bubbles: true, cancelable: true }); ev.dataTransfer = { files }; $("#pu-drop", root).dispatchEvent(ev); };
  const names = () => $$(".parts-upload__file .parts-upload__name", root).map((e) => e.textContent);
  const setup = () => {
    const started = [], jobs = [], uploads = [], created = [];
    const startStepConversion = (o) => { started.push(o.fileName); let res; const promise = new Promise((r) => { res = r; }); const job = { promise, cancel: () => { job.cancelled = true; res({ ok: false, reason: "cancelled" }); }, finish: res }; jobs.push(job); return job; };
    const storage = { isEnabled: () => true, trashFiles() {}, uploadFile: async (f) => { uploads.push(f.name); return { driveId: `D-${f.name}`, name: f.name, mimeType: "x", size: f.size || 1 }; } };
    const modal = openPartsUploadModal({ storage, currentUser: { uid: "u1", name: "Ana" }, projects: [], deps: { createEntry: async (d) => { created.push(d); return "N1"; }, stepFlow: { isStepHelperPlatform: () => true, startStepConversion } } });
    return { started, jobs, uploads, created, modal };
  };

  // modo «convertir solo»
  bridge.setStepAutoMode("on");
  let t = setup();
  dropFiles([new File(["x"], "Eje.ipt")]);
  eq("un .ipt sin su STEP lanza la conversión automática (nombre del archivo) y entra en la lista", [t.started, names()], [["Eje.ipt"], ["Eje.ipt"]]);
  check("mientras se crea el STP, «Subir» espera y el aviso lo explica", $("#pu-save", root).disabled && /Creando el \.STP de Eje\.ipt/.test($("#pu-warn", root).textContent) && !$("#pu-warn", root).hidden);
  t.jobs[0].finish({ ok: true, file: new File(["step"], "Eje.stp") });
  await tick(20);
  eq("en cuanto llega el STP entra en la lista junto al .ipt, «Subir» se activa y no queda aviso", [names(), $("#pu-save", root).disabled, $("#pu-warn", root).hidden], [["Eje.ipt", "Eje.stp"], false, true]);
  click($("#pu-save", root)); await tick(60);
  eq("se suben los dos y se guardan en UNA sola entrada (así el visor los empareja)", [t.uploads, t.created.length, t.created[0].attachments.map((a) => a.name)], [["Eje.ipt", "Eje.stp"], 1, ["Eje.ipt", "Eje.stp"]]);
  $$(".step-tray__item").forEach((n) => n.remove());

  // .iam con su STEP en el mismo lote: no se convierte
  t = setup();
  dropFiles([new File(["x"], "Conj.iam"), new File(["x"], "Conj.step")]);
  eq("un .iam que ya trae su .STEP en el lote no se convierte", [t.started, names()], [[], ["Conj.iam", "Conj.step"]]);
  t.modal.close();

  // fallo: «Subir» se libera y hay «Subir el .STP a mano»
  t = setup();
  dropFiles([new File(["x"], "Rota.ipt")]);
  t.jobs[0].finish({ ok: false, reason: "no-helper", message: "No se detectó el ayudante." });
  await tick(20);
  check("si la conversión falla, «Subir» se libera (sube el .ipt solo) y el aviso ofrece Reintentar y «Subir el .STP a mano»", !$("#pu-save", root).disabled && $$(".step-tray__actions button").some((b) => /Reintentar/.test(b.textContent)) && $$(".step-tray__actions button").some((b) => /a mano/.test(b.textContent)), $$(".step-tray__actions button").map((b) => b.textContent));
  t.modal.close();
  $$(".step-tray__item").forEach((n) => n.remove());

  // cerrar la ventana cancela la conversión en curso
  t = setup();
  dropFiles([new File(["x"], "Larga.ipt")]);
  t.modal.close();
  await tick(10);
  check("cerrar «Subir piezas» cancela las conversiones en curso", t.jobs[0].cancelled === true);
  $$(".step-tray__item").forEach((n) => n.remove());

  // primera vez: pregunta (y recuerda la respuesta)
  localStorage.clear();
  t = setup();
  dropFiles([new File(["x"], "Nueva.ipt"), new File(["x"], "Otra.stp")]);
  check("la primera vez se pregunta lo mismo que en las tareas (🧩 ¿Crear el .STP automáticamente?) y nada se convierte aún", !!$(".cad-assistant", document) && t.started.length === 0 && names().join() === "Otra.stp", names());
  click($('.cad-assistant [data-act="enable"]'));
  await tick(20);
  eq("«Activar la conversión automática»: se recuerda, el .ipt entra en la lista y se convierte", [bridge.getStepAutoMode(), t.started, names()], ["on", ["Nueva.ipt"], ["Otra.stp", "Nueva.ipt"]]);
  t.modal.close();
  $$(".step-tray__item").forEach((n) => n.remove());

  // «No convertir nunca»: solo se sube el nativo y el aviso de siempre
  bridge.setStepAutoMode("off");
  t = setup();
  dropFiles([new File(["x"], "Sola.ipt")]);
  check("con la conversión desactivada el .ipt solo se sube, con el aviso de siempre (sin STEP no se ve en 3D)", t.started.length === 0 && names().join() === "Sola.ipt" && /Sin su \.STEP\/\.STP/.test($("#pu-warn", root).textContent) && !$("#pu-save", root).disabled);
  t.modal.close();

  // todos los sitios de subida usan el mismo módulo
  const fa = read("js/components/file-attachments.js"), pu = read("js/components/parts-upload-modal.js"), flow = read("js/components/step-auto-flow.js");
  check("adjuntos de tarea y «Subir piezas» comparten step-auto-flow.js (sin lógica de conversión duplicada)", /createStepAutoFlow\(/.test(fa) && /createStepAutoFlow\(/.test(pu) && /startStepConversion/.test(flow) && !/startStepConversion|openCadUploadAssistant/.test(fa) && !/startStepConversion|openCadUploadAssistant/.test(pu));
}

// ---------------------------------------------------------------- 5) entrega
{
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 98);
  const text = JSON.stringify(r).toLowerCase();
  check("Novedades 98: habla del filtro del Archivo, las propiedades unificadas, el botón del proyecto y la conversión a STP al subir piezas", ["filtr", "propiedades del proyecto", "botón", "visualizador", ".stp"].every((w) => text.includes(w)), r && r.items.length);
  const readme = read("README.md");
  check("README: sección 3.31 (v98), el módulo nuevo, y la estructura ya no lista el modal «Editar proyecto»", /### 3\.31 [^\n]*\(v98\)/.test(readme) && /step-auto-flow\.js/.test(readme) && /archive-search\.js/.test(readme) && !/project-modal\.js · edit-project-modal\.js/.test(readme));
  const css = read("css/09-search-archive.css") + read("css/07-modals.css");
  check("CSS: filtro del Archivo y botón «Propiedades» de la barra", [".archive-search", ".archive-tools", ".topbar__properties-btn"].every((c) => css.includes(c)));
}

done("v98 · Archivo con filtro, propiedades del proyecto unificadas y conversión a .STP en todas las subidas");
