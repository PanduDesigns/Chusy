// ============================================================================
// Modal "Insertar producto" (hasta la v55, "Nueva cabina"): se abre desde el botón del topbar de un proyecto
// (ver topbar.js) — visible para todo el mundo, pero solo pulsable por
// administradores hasta que uno de ellos active "Insertar producto" para todo el
// equipo desde el panel "Creación Rápida" (quick-create-admin-modal.js).
//
// Asistente de tres pasos (uno o varios productos de una sola pasada):
//  1. 'pick' — elegir uno o VARIOS productos (casillas, no una sola
//     elección). "Continuar" lleva al primero.
//  2. 'configure' — UN producto a la vez, "Producto X de Y" si hay más de
//     uno: nombre de esta instancia concreta (con el que se crea la
//     "tarea principal", ver más abajo), marcar sus opciones, fecha de
//     entrega y sección de destino (o crear una nueva con ese nombre).
//     "Siguiente producto" avanza al que toque; en el último, "Continuar"
//     lleva al paso 3. Cada producto guarda su propia configuración en
//     `state.configs[productId]`, así que ir hacia atrás con "← Atrás" no
//     pierde lo ya rellenado de otro producto.
//  3. 'assign' — asignación rápida (opcional), UNA sola vez para TODAS las
//     tareas de TODOS los productos elegidos a la vez, en vez de repetirla
//     producto por producto. Cada persona marcada tiene su lista de tareas,
//     agrupada por producto, y cada producto lleva un botón "Marcar todas /
//     Desmarcar todas" (v52): lo normal es que un producto entero lo haga una
//     sola persona, y así no hay que marcar las tareas una a una — luego se
//     desmarcan o marcan las que haga falta a mano. "Crear tareas" los crea
//     todos de golpe, y AVISA a cada persona asignada (v52 — antes esta vía
//     no notificaba a nadie): un único aviso por persona, con el total de
//     tareas que le tocaron, ver notifyBulkAssignment en notifications.js.
//
// La "tarea principal": por cada producto elegido (no una sola para todo
// el conjunto), además de las tareas de su plantilla (base + las de las
// opciones elegidas), SIEMPRE se crea una tarea adicional, la primera de
// las suyas, con el nombre que se le haya dado a esa instancia. Lleva de
// fecha de inicio la de hoy (cuando se inserta) y de fecha final la propia
// fecha de entrega DE ESE PRODUCTO. El resto de sus tareas también
// empiezan hoy, pero su fecha final sale de sus "días necesarios"
// (definidos en la plantilla, ver quick-create-admin-modal.js) contados
// desde hoy EN DÍAS LABORABLES — sin pasarse nunca de la fecha de entrega
// de ese producto, y usando la fecha de entrega directamente si no tienen
// días marcados (ver planTaskDates() en quick-create-schedule.js y el
// apartado «Fechas en DÍAS LABORABLES» más abajo). Como cada producto puede tener su
// propia sección de destino, cada tarea se crea llevando ya su propio
// `sectionId` resuelto — createTasksFromQuickCreateInsertion() (en
// quick-create.js) ya no recibe una sección compartida para todo el lote.
//
// Fechas en DÍAS LABORABLES (v79): todo lo anterior ya NO suma días naturales.
// Cada fecha sale de planTaskDates() (quick-create-schedule.js, lógica pura
// sobre js/work-calendar.js): ni fin de semana, ni festivo, ni un día en que
// alguna persona asignada a ESA tarea esté de vacaciones o ausente. Las
// vacaciones de cada responsable solo se conocen en el paso 3 (asignación),
// así que la vista previa del paso 2 usa el calendario de la empresa y el
// paso 3 enseña un bloque «Fechas resultantes» —el mismo cálculo que luego
// se guarda (planAllTasks)— que se actualiza al marcar/desmarcar personas, con
// un indicador cuando se ha saltado un festivo o unas vacaciones.
//
// Nada de esto persiste nada hasta pulsar "Crear tareas", en el último paso.
// ============================================================================
import { el, escapeHtml, badgeHtml, showToast, uid, colorFromString, initials, PRIORITY_LABELS } from "../utils.js";
import { getQuickCreateProducts, resolveQuickCreateTasks, createTasksFromQuickCreateInsertion } from "../data/quick-create.js";
import { planTaskDates, describeSkipped, formatPlanDate } from "../quick-create-schedule.js";
import { getWorkCalendar } from "../data/work-calendar.js";
import { setProjectSections } from "../data/projects.js";
import { notifyBulkAssignment } from "../data/notifications.js";
import { openQuickCreateAdminModal } from "./quick-create-admin-modal.js";
import { peopleGroupsHtml, wirePeopleGroups } from "./people-picker.js"; // v97: personas por departamento
import { isOffersProject } from "../offers.js";
import { planTemplateWorkflow, normalizeTemplateStages, STAGE_KEYS, STAGE_SHORT, describeStageDates } from "../workflow-stages.js";

const NEW_SECTION_VALUE = "__new_section__"; // valor especial del desplegable de sección para "crear una nueva con este nombre"

/** Id sintético de la "tarea principal" de un producto — uid() nunca genera esto, no puede chocar con una tarea real de ninguna plantilla. Una por producto (no una sola para todo el conjunto), de ahí la función en vez de una constante suelta. */
function mainTaskIdFor(productId) {
  return `__main__:${productId}`;
}

export function openQuickCreateModal({ project, currentUser, quickCreateEnabled, teamMembers, workCalendar }) {
  // `workCalendar` solo lo pasan las pruebas; en la app se lee el que hay ahora (v78).
  const calendar = () => workCalendar || getWorkCalendar();
  const nameOf = (personUid) => ((teamMembers || []).find((m) => m.uid === personUid) || {}).name || "";
  const root = document.getElementById("modal-root");
  const sortedSections = [...(project.sections || [])].sort((a, b) => a.order - b.order);
  const assignableMembers = [...(teamMembers || [])]
    .filter((m) => !m.isImported && !m.deleted)
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const state = {
    loading: true,
    products: [],
    step: "pick", // 'pick' | 'configure' | 'assign'
    selectedProductIds: [], // en el orden en que se han ido marcando
    configIndex: 0, // qué producto de selectedProductIds se está configurando ahora mismo (paso 'configure')
    configs: {}, // { [productId]: { selections, instanceName, deliveryDate, sectionId } }
    lastUsedDeliveryDate: "", // comodidad: la última fecha de entrega usada se propone como punto de partida del siguiente producto
    assignPeople: [], // [uid, ...] — orden en que se han ido marcando
    peopleOpen: new Map(), // v97: grupos de departamento que la persona abre o cierra a mano (sobrevive a los repintados)
    assignments: {}, // { [uid]: Set(taskId) } — taskId incluye mainTaskIdFor(productId)
    stageOverrides: {}, // v84: { [taskId]: { design?: bool, purchase?: bool, production?: bool } } — etapas que el usuario marca/quita en «Fechas resultantes» para ESTA inserción
    busy: false,
  };

  const overlay = el(`
    <div class="modal-overlay">
      <div class="modal">
        <div class="modal__header">
          <h3 style="font-size:16px;">⚡ Insertar producto</h3>
          <button class="modal__close" id="close">✕</button>
        </div>
        <div class="modal__body" id="qc-body"></div>
        <div class="modal__footer" id="qc-footer"></div>
      </div>
    </div>
  `);
  root.appendChild(overlay);
  const bodyEl = overlay.querySelector("#qc-body");
  const footerEl = overlay.querySelector("#qc-footer");

  // Cierre: SOLO por la X, "Cancelar" o al confirmar — nunca al clicar
  // fuera ni con Escape (perder una configuración a medio marcar por un
  // clic sin querer fue justo el bug que motivó este cambio), y `close()`
  // tampoco depende de `state.busy`: si algo se queda colgado a media
  // operación, la X siempre tiene que poder sacar de aquí sin recargar la
  // página — la escritura en Firestore, si estaba en marcha, sigue su
  // curso en segundo plano de todos modos.
  function close() {
    overlay.remove();
  }
  overlay.querySelector("#close").addEventListener("click", close);

  function render() {
    bodyEl.innerHTML = renderBody();
    footerEl.innerHTML = renderFooter();
    attachListeners();
  }

  // ---------------------------------------------------------------- body ----
  function renderBody() {
    if (state.loading) return `<p style="font-size:13px;color:var(--color-text-faint);">Cargando productos…</p>`;
    if (!state.products.length) return renderEmptyState();
    if (state.step === "pick") return renderPickScreen();
    if (state.step === "configure") return renderConfigureScreen();
    return renderAssignScreen();
  }

  function renderEmptyState() {
    const adminHint =
      currentUser.role === "admin"
        ? `<button type="button" class="btn btn--ghost btn--sm" id="qc-go-admin" style="width:fit-content;margin:10px auto 0;">+ Crear el primer producto</button>`
        : `<p class="field__hint">Pídele a un administrador que configure alguno desde "Creación Rápida".</p>`;
    return `
      <div style="text-align:center;padding:20px 10px;display:flex;flex-direction:column;align-items:center;">
        <p style="color:var(--color-text-lo);font-size:13.5px;">Todavía no hay ningún producto configurado.</p>
        ${adminHint}
      </div>`;
  }

  function renderPickScreen() {
    return `
      <p class="field__hint">Elige uno o varios productos para montar en este proyecto — puedes marcar varios y configurarlos uno detrás de otro.</p>
      <div style="display:flex;flex-direction:column;gap:8px;">${state.products.map(productPickHtml).join("")}</div>`;
  }

  function productPickHtml(p) {
    const selected = state.selectedProductIds.includes(p.id);
    const { groupCount, taskCount } = productCounts(p);
    return `
      <label class="qc-product-pick${selected ? " is-selected" : ""}">
        <input type="checkbox" data-toggle-product="${p.id}" ${selected ? "checked" : ""} style="width:16px;height:16px;accent-color:var(--color-signal);cursor:pointer;flex-shrink:0;">
        ${badgeHtml(p.icon, p.color, "project-badge--lg")}
        <span style="min-width:0;">
          <div style="font-size:14px;font-weight:600;color:var(--color-text-hi);">${escapeHtml(p.name)}</div>
          <div style="font-size:11.5px;color:var(--color-text-faint);margin-top:2px;">${groupCount ? `${groupCount} grupo${groupCount === 1 ? "" : "s"} de opciones · ` : ""}${taskCount} tarea${taskCount === 1 ? "" : "s"} en total</div>
        </span>
      </label>`;
  }

  function productCounts(p) {
    const groupCount = (p.groups || []).length;
    const taskCount =
      (p.baseTasks || []).length +
      (p.groups || []).reduce((sum, g) => sum + (g.options || []).reduce((s2, o) => s2 + (o.tasks || []).length, 0), 0);
    return { groupCount, taskCount };
  }

  /** Configuración en memoria de un producto elegido — se crea la primera vez que se llega a su paso 'configure' (nombre de instancia ya puesto al del producto, fecha de entrega heredada de la última usada si la hay) y se conserva tal cual al ir hacia atrás y hacia adelante entre productos. */
  function ensureConfig(productId) {
    if (state.configs[productId]) return state.configs[productId];
    const product = state.products.find((p) => p.id === productId);
    state.configs[productId] = {
      selections: {},
      instanceName: product ? product.name : "",
      deliveryDate: state.lastUsedDeliveryDate || "",
      sectionId: sortedSections[0]?.id || "",
    };
    return state.configs[productId];
  }

  function renderConfigureScreen() {
    const productId = state.selectedProductIds[state.configIndex];
    const product = state.products.find((p) => p.id === productId);
    if (!product) {
      // Caso límite, en la práctica casi imposible: el producto se borró
      // mientras este selector estaba abierto con él ya elegido. Se salta.
      state.selectedProductIds = state.selectedProductIds.filter((id) => id !== productId);
      if (state.configIndex >= state.selectedProductIds.length) state.configIndex = Math.max(0, state.selectedProductIds.length - 1);
      if (!state.selectedProductIds.length) { state.step = "pick"; return renderPickScreen(); }
      return renderConfigureScreen();
    }

    const config = ensureConfig(productId);
    const resolved = resolveQuickCreateTasks(product, config.selections);
    const multi = state.selectedProductIds.length > 1;
    const mainTaskLabel = config.instanceName.trim() || "Tarea principal";
    const previewTasks = [{ title: mainTaskLabel, isMain: true }, ...resolved];
    // v79: fecha laborable de cada tarea (aquí aún sin responsables: solo el calendario de la empresa).
    const planOf = (t) => (config.deliveryDate ? planTaskDates({ insertionDate: new Date(), deliveryDate: config.deliveryDate, durationDays: t.durationDays, isMain: !!t.isMain, cfg: calendar() }) : null);

    const stepLabel = multi
      ? `<p style="font-size:12px;color:var(--color-text-faint);font-weight:600;text-transform:uppercase;letter-spacing:0.03em;margin:0;">Producto ${state.configIndex + 1} de ${state.selectedProductIds.length}</p>`
      : "";

    const baseTasksBlock = (product.baseTasks || []).length
      ? `
      <div style="font-size:12.5px;color:var(--color-text-lo);">
        <strong style="color:var(--color-text-hi);">Siempre se crean:</strong>
        <ul style="margin:4px 0 0 18px;padding:0;">${product.baseTasks.map((t) => `<li>${escapeHtml(t.title)}</li>`).join("")}</ul>
      </div>`
      : "";

    const groupsBlock = (product.groups || []).map((g) => groupPickerHtml(g, config)).join("");

    const sectionOptions = `
      <option value="" ${config.sectionId === "" ? "selected" : ""}>— Sin sección —</option>
      ${sortedSections.map((s) => `<option value="${s.id}" ${config.sectionId === s.id ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}
      <option value="${NEW_SECTION_VALUE}" ${config.sectionId === NEW_SECTION_VALUE ? "selected" : ""}>+ Crear una sección con este nombre</option>`;

    const previewBlock = `
      <div style="border-top:1px solid var(--color-line);padding-top:14px;">
        <span class="field__label" style="font-size:13px;">${multi ? "Este producto creará" : "Se crearán"} ${previewTasks.length} tarea${previewTasks.length === 1 ? "" : "s"}</span>
        <ul style="margin:6px 0 0 18px;padding:0;max-height:150px;overflow-y:auto;font-size:12.5px;color:var(--color-text-lo);">
          ${previewTasks.map((t) => `<li>${previewTaskLabel(t, planOf(t))}</li>`).join("")}
        </ul>
        ${config.deliveryDate ? `<p class="field__hint" style="margin-top:6px;">Fechas en días laborables: sin fines de semana, festivos ni ausencias. Las vacaciones de cada responsable se aplican al asignar (paso siguiente).</p>` : ""}
      </div>`;

    return `
      ${stepLabel}
      <div style="display:flex;align-items:center;gap:10px;">
        ${badgeHtml(product.icon, product.color, "project-badge--lg")}
        <span style="font-size:15px;font-weight:600;">${escapeHtml(product.name)}</span>
      </div>
      <label class="field">
        <span class="field__label">Nombre de esta cabina</span>
        <input class="field__input" id="qc-instance-name" value="${escapeHtml(config.instanceName)}" placeholder="Ej. ${escapeHtml(product.name)}">
        <p class="field__hint">Se crea como la primera tarea del conjunto (la "tarea principal"), con este nombre.</p>
      </label>
      ${baseTasksBlock}
      ${groupsBlock}
      ${previewBlock}
      <div style="border-top:1px solid var(--color-line);padding-top:14px;display:flex;flex-direction:column;gap:14px;">
        <label class="field">
          <span class="field__label">Fecha de entrega</span>
          <input class="field__input" type="date" id="qc-delivery-date" value="${config.deliveryDate}">
          <p class="field__hint">La tarea principal irá del primer día laborable desde hoy a esta fecha. El resto, de ese día a su propia duración en días laborables si la tiene (sin pasarse nunca de esta fecha) — o directamente esta fecha si no la tiene. Si esta fecha cae en fin de semana o festivo, las tareas acaban el último día laborable anterior.</p>
        </label>
        <label class="field">
          <span class="field__label">Sección de destino</span>
          <select class="field__select" id="qc-section">${sectionOptions}</select>
        </label>
      </div>`;
  }

  /** Fecha(s) de una tarea en la vista previa: «lun 08/06 → jue 11/06», con un indicador si el cálculo ha saltado algo (v79). */
  function planBadgeHtml(plan) {
    if (!plan || plan.failed || !plan.start) return "";
    const range = plan.startKey === plan.dueKey ? formatPlanDate(plan.due) : `${formatPlanDate(plan.start)} → ${formatPlanDate(plan.due)}`;
    const skipped = describeSkipped(plan.skipped, nameOf);
    const flags = [];
    if (plan.overrun) flags.push(`<span class="qc-flag qc-flag--bad" title="Entre hoy y la fecha de entrega no hay ningún día laborable: la tarea queda después de la entrega.">⚠ pasa de la entrega</span>`);
    else if (plan.dueAdjusted) flags.push(`<span class="qc-flag" title="La fecha de entrega no es laborable: la tarea acaba el último día laborable anterior (${escapeHtml(formatPlanDate(plan.due))}).">◂ adelantada</span>`);
    if (skipped) flags.push(`<span class="qc-flag" title="Se ha saltado: ${escapeHtml(skipped)}">📅 salta ${plan.skipped.some((x) => x.kind === "absence") ? "festivo/ausencia" : "festivo"}</span>`);
    return ` <span class="qc-date" data-qc-date>${escapeHtml(range)}</span>${flags.length ? ` ${flags.join(" ")}` : ""}`;
  }

  function previewTaskLabel(t, plan) {
    if (t.isMain) return `<strong style="color:var(--color-text-hi);">${escapeHtml(t.title)}</strong> <span style="color:var(--color-text-faint);">— tarea principal</span>${planBadgeHtml(plan)}`;
    const dur = t.durationDays === null || t.durationDays === undefined ? "" : ` <span style="color:var(--color-text-faint);">(${t.durationDays} d. lab.)</span>`;
    const prio = t.priority && t.priority !== "media" ? ` <span style="color:var(--color-text-faint);">· ${PRIORITY_LABELS[t.priority] || t.priority}</span>` : "";
    return `${escapeHtml(t.title)}${dur}${prio}${planBadgeHtml(plan)}`;
  }

  function groupPickerHtml(g, config) {
    const chosen = config.selections[g.id] || new Set();
    const inputType = g.selectionType === "multiple" ? "checkbox" : "radio";
    const rows = (g.options || [])
      .map(
        (o) => `
      <label class="qc-option-row">
        <input type="${inputType}" name="qc-group-${g.id}" data-group="${g.id}" data-option="${o.id}" ${chosen.has(o.id) ? "checked" : ""}>
        <span>
          <div style="font-size:13px;color:var(--color-text-hi);">${escapeHtml(o.name)}</div>
          ${(o.tasks || []).length ? `<div style="font-size:11.5px;color:var(--color-text-faint);">${o.tasks.length} tarea${o.tasks.length === 1 ? "" : "s"}</div>` : ""}
        </span>
      </label>`
      )
      .join("");
    return `
      <fieldset style="border:1px solid var(--color-line);border-radius:var(--radius-sm);padding:6px 12px 10px;">
        <legend style="font-size:12.5px;font-weight:600;color:var(--color-text-lo);padding:0 4px;">${escapeHtml(g.name)}</legend>
        <div style="display:flex;flex-direction:column;gap:2px;">${rows}</div>
      </fieldset>`;
  }

  /** Todas las tareas de TODOS los productos elegidos — para el paso 3 (asignación rápida) y para el recuento final. Cada una lleva `productId`/`productName` para poder agruparlas por producto en el paso 3 (y marcar/desmarcar un producto entero de una vez). */
  function buildAllAssignableTasks() {
    const result = [];
    state.selectedProductIds.forEach((productId) => {
      const product = state.products.find((p) => p.id === productId);
      const config = state.configs[productId];
      if (!product || !config) return;
      const mainLabel = config.instanceName.trim() || product.name;
      result.push({ id: mainTaskIdFor(productId), title: mainLabel, isMain: true, description: "", priority: "media", durationDays: null, productId, productName: product.name });
      resolveQuickCreateTasks(product, config.selections).forEach((t) => {
        result.push({ id: t.id, title: t.title, description: t.description || "", priority: t.priority || "media", durationDays: t.durationDays ?? null, stages: t.stages, productId, productName: product.name });
      });
    });
    return result;
  }

  /** v84: las etapas de una tarea de plantilla con lo que el usuario haya marcado/quitado en esta inserción. */
  function stagesOf(t) {
    const base = normalizeTemplateStages(t.stages);
    const over = state.stageOverrides[t.id] || {};
    STAGE_KEYS.forEach((k) => { if (k in over) base[k] = { ...base[k], enabled: !!over[k] }; });
    return base;
  }

  /**
   * v79: todas las tareas con sus responsables y sus fechas laborables YA calculadas. Es EL cálculo:
   * lo que enseña «Fechas resultantes» y lo que handleConfirmAll guarda salen de aquí, así que nunca
   * pueden diferir. `today` fijo por llamada: todas las tareas parten del mismo día.
   */
  function planAllTasks() {
    const cfg = calendar();
    const today = new Date();
    return buildAllAssignableTasks().map((t) => {
      const assigneeIds = assignedUidsFor(t.id);
      const plan = planTaskDates({ insertionDate: today, deliveryDate: state.configs[t.productId].deliveryDate, durationDays: t.durationDays, assigneeIds, isMain: !!t.isMain, cfg });
      // v84: etapas de la tarea de plantilla (Diseño → Compra/Pedido → Recepción/Fab.) con sus fechas encadenadas en días
      // laborables. La tarea principal de cada producto y las de un proyecto Ofertas no llevan etapas.
      const stages = t.isMain || isOffersProject(project) ? null : stagesOf(t);
      const wfPlan = stages ? planTemplateWorkflow({ stages, durationDays: t.durationDays, assigneeIds, insertionDate: today, cfg, firstPlan: plan }) : null;
      return { ...t, assigneeIds, plan, wfPlan };
    });
  }

  /** El bloque «Fechas resultantes» del paso 3: una fila por tarea, agrupadas por producto. */
  function datesPreviewHtml() {
    const planned = planAllTasks();
    const rows = state.selectedProductIds
      .map((productId) => {
        const items = planned.filter((p) => p.productId === productId);
        if (!items.length) return "";
        const head = `<div class="qc-assign-group__name" style="margin:6px 0 2px;">${escapeHtml(items[0].productName)}</div>`;
        const lines = items
          .map((p) => {
            const who = p.assigneeIds.length ? p.assigneeIds.map((u) => escapeHtml(nameOf(u) || "—")).join(", ") : `<span style="color:var(--color-text-faint);">sin asignar</span>`;
            // v84: las etapas de la tarea (casillas por etapa) y su cadena de fechas laborables.
            let stagesLine = "";
            if (!p.isMain && !isOffersProject(project)) {
              const eff = stagesOf(p);
              const chain = p.wfPlan
                ? STAGE_KEYS.filter((k) => p.wfPlan.workflow[k].enabled).map((k) => describeStageDates(STAGE_SHORT[k], p.wfPlan.workflow[k].startDate, p.wfPlan.workflow[k].dueDate)).join(" › ")
                : "sin etapas";
              stagesLine = `<span class="qc-dates__stages" style="grid-column:1 / -1;">${STAGE_KEYS.map((k) => `<label class="wf-check wf-check--${k}"><input type="checkbox" data-qc-stage="${escapeHtml(p.id)}" data-qc-stage-key="${k}"${eff[k].enabled ? " checked" : ""}> ${escapeHtml(STAGE_SHORT[k])}</label>`).join("")}<span class="qc-dates__chain">${escapeHtml(chain)}</span></span>`;
            }
            return `<li class="qc-dates__row"><span class="qc-dates__title">${escapeHtml(p.title)}${p.isMain ? ` <span style="color:var(--color-text-faint);">(principal)</span>` : ""}</span><span class="qc-dates__who">${who}</span><span class="qc-dates__when">${planBadgeHtml(p.plan)}</span>${stagesLine}</li>`;
          })
          .join("");
        return `${head}<ul class="qc-dates__list">${lines}</ul>`;
      })
      .join("");
    const issues = planned.filter((p) => p.plan.skipped.length || p.plan.overrun).length;
    return `
      <span class="field__label" style="font-size:13px;">📅 Fechas resultantes <span style="font-weight:400;color:var(--color-text-faint);">· días laborables${issues ? ` · ${issues} con aviso` : ""}</span></span>
      <p class="field__hint">Se calculan con el calendario laboral y las vacaciones o ausencias de quien tenga asignada cada tarea — cambian al marcar o quitar personas.</p>
      ${rows}`;
  }

  /** Repinta SOLO el bloque de fechas (no el paso entero: perdería la posición de scroll). */
  function refreshDatesPreview() {
    const box = overlay.querySelector("#qc-dates");
    if (box) box.innerHTML = datesPreviewHtml();
  }

  function renderAssignScreen() {
    return renderAssignBlock(buildAllAssignableTasks());
  }

  function renderAssignBlock(assignableTasks) {
    const multi = state.selectedProductIds.length > 1;
    const peopleChips = peopleGroupsHtml(assignableMembers, {
      selectedUids: state.assignPeople,
      focusDepartment: (currentUser && currentUser.department) || "",
      openState: state.peopleOpen,
      itemHtml: (m, selected) => `
      <button type="button" class="chip${selected ? " is-selected" : ""}" data-assign-person="${m.uid}">
        <span class="avatar avatar--sm" style="background:${colorFromString(m.uid)}">${initials(m.name)}</span>
        ${escapeHtml(m.name)}
      </button>`,
    });

    const blocks = state.assignPeople
      .map((personUid) => assignableMembers.find((m) => m.uid === personUid))
      .filter(Boolean)
      .map((m) => assignBlockHtml(m, assignableTasks))
      .join("");

    return `
      <div>
        <span class="field__label" style="font-size:13px;">Asignación rápida (opcional)</span>
        <p class="field__hint">${assignableTasks.length} tarea${assignableTasks.length === 1 ? "" : "s"} en total${multi ? ` de ${state.selectedProductIds.length} productos` : ""}. Marca a quién quieres asignarle algo — para cada persona puedes marcar un producto entero de una vez ("Marcar todas") y luego quitar o añadir tareas sueltas. Se les asignarán y se les avisará al crear las tareas.</p>
        ${assignableMembers.length ? `<div class="chip-select" style="margin-top:8px;">${peopleChips}</div>` : `<p class="field__hint">No hay nadie más en el equipo todavía.</p>`}
        ${blocks}
      </div>
      <div id="qc-dates" class="qc-dates">${datesPreviewHtml()}</div>`;
  }

  /** Texto del botón de un producto en el bloque de una persona: "Desmarcar todas" si ya lo tiene TODO marcado, "Marcar todas" en cualquier otro caso. */
  function assignToggleLabel(personUid, productTaskIds) {
    const checked = state.assignments[personUid] || new Set();
    return productTaskIds.length > 0 && productTaskIds.every((id) => checked.has(id)) ? "Desmarcar todas" : "Marcar todas";
  }

  function assignBlockHtml(member, assignableTasks) {
    const checked = state.assignments[member.uid] || new Set();
    // Las tareas van agrupadas por producto (en el orden en que se eligieron),
    // cada grupo con su propio botón de marcar/desmarcar todas — con un solo
    // producto hay un único grupo, con el mismo botón.
    const groups = state.selectedProductIds
      .map((productId) => {
        const product = state.products.find((p) => p.id === productId);
        const tasks = assignableTasks.filter((t) => t.productId === productId);
        return product && tasks.length ? { product, tasks } : null;
      })
      .filter(Boolean);

    const groupsHtml = groups
      .map(({ product, tasks }) => {
        const rows = tasks
          .map(
            (t) => `
      <label class="qc-option-row" style="padding:5px 8px;">
        <input type="checkbox" data-assign-uid="${member.uid}" data-assign-task="${t.id}" data-assign-product="${product.id}" ${checked.has(t.id) ? "checked" : ""}>
        <span style="font-size:12.5px;color:var(--color-text-hi);">${escapeHtml(t.title)}${t.isMain ? ` <span style="color:var(--color-text-faint);">(tarea principal)</span>` : ""}</span>
      </label>`
          )
          .join("");
        return `
      <div class="qc-assign-group">
        <div class="qc-assign-group__head">
          <span class="qc-assign-group__name">${escapeHtml(product.name)} <span style="font-weight:400;color:var(--color-text-faint);">· ${tasks.length} tarea${tasks.length === 1 ? "" : "s"}</span></span>
          <button type="button" class="btn btn--ghost btn--sm" data-assign-all-uid="${member.uid}" data-assign-all-product="${product.id}">${assignToggleLabel(member.uid, tasks.map((t) => t.id))}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:1px;max-height:150px;overflow-y:auto;">${rows}</div>
      </div>`;
      })
      .join("");

    return `
      <div style="margin-top:10px;border:1px solid var(--color-line);border-radius:var(--radius-sm);padding:8px 10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
          <span style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--color-text-hi);">
            <span class="avatar avatar--sm" style="background:${colorFromString(member.uid)}">${initials(member.name)}</span>
            ${escapeHtml(member.name)}
          </span>
          <button type="button" class="subtask-row__remove" data-assign-remove="${member.uid}" title="Quitar">✕</button>
        </div>
        ${groupsHtml}
      </div>`;
  }

  // -------------------------------------------------------------- footer ----
  function renderFooter() {
    if (state.loading || !state.products.length) {
      return `<button type="button" class="btn btn--ghost" id="qc-cancel" style="margin-left:auto;">Cerrar</button>`;
    }
    if (state.step === "pick") {
      const n = state.selectedProductIds.length;
      return `
        <button type="button" class="btn btn--ghost" id="qc-cancel">Cancelar</button>
        <button type="button" class="btn btn--primary" id="qc-continue-pick" style="margin-left:auto;" ${n ? "" : "disabled"}>Continuar${n ? ` (${n})` : ""}</button>`;
    }
    if (state.step === "configure") {
      const isLast = state.configIndex >= state.selectedProductIds.length - 1;
      return `
        <button type="button" class="btn btn--ghost" id="qc-back-step" ${state.busy ? "disabled" : ""}>← Atrás</button>
        <button type="button" class="btn btn--primary" id="qc-next-step" style="margin-left:auto;" ${state.busy ? "disabled" : ""}>${isLast ? "Continuar →" : "Siguiente producto →"}</button>`;
    }
    // 'assign'
    const total = buildAllAssignableTasks().length;
    return `
      <button type="button" class="btn btn--ghost" id="qc-back-step" ${state.busy ? "disabled" : ""}>← Atrás</button>
      <button type="button" class="btn btn--primary" id="qc-confirm-all" style="margin-left:auto;" ${state.busy ? "disabled" : ""}>${state.busy ? "Creando…" : `Crear tareas (${total})`}</button>`;
  }

  // ----------------------------------------------------------- listeners ----
  function attachListeners() {
    overlay.querySelector("#qc-cancel")?.addEventListener("click", close);
    overlay.querySelector("#qc-go-admin")?.addEventListener("click", () => {
      close();
      openQuickCreateAdminModal({ currentUser, quickCreateEnabled, teamMembers });
    });
    overlay.querySelector("#qc-back-step")?.addEventListener("click", goBack);

    if (state.step === "pick") wirePickScreen();
    else if (state.step === "configure") wireConfigureScreen();
    else wireAssignScreen();
  }

  function goBack() {
    if (state.busy) return;
    if (state.step === "assign") {
      state.step = "configure";
      state.configIndex = state.selectedProductIds.length - 1;
    } else if (state.step === "configure") {
      if (state.configIndex > 0) state.configIndex -= 1;
      else state.step = "pick";
    }
    render();
  }

  function wirePickScreen() {
    overlay.querySelectorAll("[data-toggle-product]").forEach((input) => {
      input.addEventListener("change", () => {
        const productId = input.dataset.toggleProduct;
        if (input.checked) {
          state.selectedProductIds = [...state.selectedProductIds, productId];
        } else {
          state.selectedProductIds = state.selectedProductIds.filter((id) => id !== productId);
          delete state.configs[productId]; // ya no aplica — se reconstruye desde cero si se vuelve a marcar
        }
        render();
      });
    });

    overlay.querySelector("#qc-continue-pick")?.addEventListener("click", () => {
      if (!state.selectedProductIds.length) return;
      state.step = "configure";
      state.configIndex = 0;
      render();
      overlay.querySelector("#qc-instance-name")?.focus();
    });
  }

  function wireConfigureScreen() {
    const productId = state.selectedProductIds[state.configIndex];
    const config = ensureConfig(productId);

    overlay.querySelector("#qc-instance-name")?.addEventListener("input", (e) => { config.instanceName = e.target.value; });
    overlay.querySelector("#qc-delivery-date")?.addEventListener("change", (e) => {
      config.deliveryDate = e.target.value;
      state.lastUsedDeliveryDate = e.target.value;
    });
    overlay.querySelector("#qc-section")?.addEventListener("change", (e) => { config.sectionId = e.target.value; });

    overlay.querySelectorAll("input[data-group][data-option]").forEach((input) => {
      input.addEventListener("change", () => {
        const groupId = input.dataset.group;
        const optionId = input.dataset.option;
        if (input.type === "radio") {
          config.selections = { ...config.selections, [groupId]: new Set([optionId]) };
        } else {
          const current = new Set(config.selections[groupId] || []);
          input.checked ? current.add(optionId) : current.delete(optionId);
          config.selections = { ...config.selections, [groupId]: current };
        }
        render();
      });
    });

    overlay.querySelector("#qc-next-step")?.addEventListener("click", () => {
      const name = config.instanceName.trim();
      if (!name) { overlay.querySelector("#qc-instance-name")?.focus(); return; }
      if (!config.deliveryDate) { overlay.querySelector("#qc-delivery-date")?.focus(); return; }
      if (state.configIndex < state.selectedProductIds.length - 1) {
        state.configIndex += 1;
      } else {
        state.step = "assign";
      }
      render();
    });
  }

  function wireAssignScreen() {
    // v84: marcar/quitar etapas de una tarea (delegado: el bloque de fechas se repinta entero al cambiar).
    const datesBox = overlay.querySelector("#qc-dates");
    if (datesBox) datesBox.addEventListener("change", (e) => {
      const cb = e.target.closest && e.target.closest("[data-qc-stage]");
      if (!cb) return;
      const id = cb.dataset.qcStage;
      state.stageOverrides = { ...state.stageOverrides, [id]: { ...(state.stageOverrides[id] || {}), [cb.dataset.qcStageKey]: cb.checked } };
      refreshDatesPreview();
    });
    wirePeopleGroups(overlay, state.peopleOpen);
    overlay.querySelectorAll("[data-assign-person]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const personUid = btn.dataset.assignPerson;
        if (state.assignPeople.includes(personUid)) {
          state.assignPeople = state.assignPeople.filter((u) => u !== personUid);
          const next = { ...state.assignments };
          delete next[personUid];
          state.assignments = next;
        } else {
          state.assignPeople = [...state.assignPeople, personUid];
          state.assignments = { ...state.assignments, [personUid]: new Set() };
        }
        render();
      });
    });

    overlay.querySelectorAll("[data-assign-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const personUid = btn.dataset.assignRemove;
        state.assignPeople = state.assignPeople.filter((u) => u !== personUid);
        const next = { ...state.assignments };
        delete next[personUid];
        state.assignments = next;
        render();
      });
    });

    overlay.querySelectorAll("input[data-assign-uid][data-assign-task]").forEach((input) => {
      input.addEventListener("change", () => {
        const personUid = input.dataset.assignUid;
        const taskId = input.dataset.assignTask;
        const current = new Set(state.assignments[personUid] || []);
        input.checked ? current.add(taskId) : current.delete(taskId);
        state.assignments = { ...state.assignments, [personUid]: current };
        // Sin render() (perdería la posición de scroll de todo el paso): el
        // propio checkbox ya refleja su estado, solo hay que poner al día el
        // texto del botón de "todas" de su producto — que pasa a decir
        // "Desmarcar todas" al marcar la última, y "Marcar todas" al quitar
        // cualquiera.
        syncAssignToggle(personUid, input.dataset.assignProduct);
        refreshDatesPreview();
      });
    });

    // "Marcar todas / Desmarcar todas" de un producto, para una persona.
    // Igual que arriba, se actualizan los checkboxes en su sitio en vez de
    // repintar el paso entero.
    overlay.querySelectorAll("[data-assign-all-uid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const personUid = btn.dataset.assignAllUid;
        const productId = btn.dataset.assignAllProduct;
        const productTaskIds = buildAllAssignableTasks().filter((t) => t.productId === productId).map((t) => t.id);
        const current = new Set(state.assignments[personUid] || []);
        const markAll = assignToggleLabel(personUid, productTaskIds) === "Marcar todas";
        productTaskIds.forEach((id) => (markAll ? current.add(id) : current.delete(id)));
        state.assignments = { ...state.assignments, [personUid]: current };
        overlay.querySelectorAll("input[data-assign-uid][data-assign-task]").forEach((cb) => {
          if (cb.dataset.assignUid === personUid && cb.dataset.assignProduct === productId) cb.checked = markAll;
        });
        syncAssignToggle(personUid, productId);
        refreshDatesPreview();
      });
    });

    overlay.querySelector("#qc-confirm-all")?.addEventListener("click", handleConfirmAll);
  }

  /** Pone al día el texto del botón de "todas" de UN producto en el bloque de UNA persona, sin repintar. */
  function syncAssignToggle(personUid, productId) {
    const productTaskIds = buildAllAssignableTasks().filter((t) => t.productId === productId).map((t) => t.id);
    overlay.querySelectorAll("[data-assign-all-uid]").forEach((btn) => {
      if (btn.dataset.assignAllUid === personUid && btn.dataset.assignAllProduct === productId) btn.textContent = assignToggleLabel(personUid, productTaskIds);
    });
  }

  function assignedUidsFor(taskId) {
    return state.assignPeople.filter((personUid) => (state.assignments[personUid] || new Set()).has(taskId));
  }

  async function handleConfirmAll() {
    if (!state.selectedProductIds.length) return;

    state.busy = true;
    render();
    try {
      // 1) Qué sección usa cada producto — resolviendo primero las que hay
      // que crear, TODAS de una vez (no un setProjectSections() por
      // producto), para que dos productos que ambos pidan "sección nueva"
      // en esta misma pasada no se pisen el `order` ni se sobrescriban el
      // uno al otro.
      let sections = [...(project.sections || [])];
      const sectionIdByProduct = {};
      state.selectedProductIds.forEach((productId) => {
        const config = state.configs[productId];
        if (config.sectionId === NEW_SECTION_VALUE) {
          const newSection = { id: uid(), name: config.instanceName.trim() || "Nueva sección", order: sections.length };
          sections = [...sections, newSection];
          sectionIdByProduct[productId] = newSection.id;
        } else {
          sectionIdByProduct[productId] = config.sectionId || null;
        }
      });
      if (sections.length !== (project.sections || []).length) {
        await setProjectSections(project.id, sections);
      }

      // 2) Lista completa de tareas de TODOS los productos, cada una ya
      // con su sección, fechas laborables (v79, ver planAllTasks) y
      // responsables resueltos — el mismo cálculo que enseña «Fechas resultantes».
      const planned = planAllTasks();
      const allTasks = planned.map((p) => ({
        title: p.isMain ? state.configs[p.productId].instanceName.trim() : p.title,
        description: p.description,
        startDate: (p.wfPlan && p.wfPlan.patch.startDate) || p.plan.startKey || null,
        dueDate: (p.wfPlan && p.wfPlan.patch.dueDate) || p.plan.dueKey || null,
        assigneeIds: (p.wfPlan && p.wfPlan.patch.assigneeIds) || p.assigneeIds,
        priority: p.priority,
        sectionId: sectionIdByProduct[p.productId],
        // v84: el flujo de etapas, ya con su responsable y fechas encadenadas
        ...(p.wfPlan ? { workflow: p.wfPlan.workflow, upcomingAssigneeIds: p.wfPlan.patch.upcomingAssigneeIds } : {}),
      }));

      // 3) Crear todo de golpe.
      const createdTasks = await createTasksFromQuickCreateInsertion(allTasks, { projectId: project.id, createdBy: currentUser.uid });
      const productCount = state.selectedProductIds.length;
      const shifted = planned.filter((p) => p.plan.skipped.length).length;
      const overrun = planned.filter((p) => p.plan.overrun).length;
      showToast(
        `${createdTasks.length} tarea${createdTasks.length === 1 ? "" : "s"} creada${createdTasks.length === 1 ? "" : "s"}${productCount > 1 ? ` en ${productCount} productos` : ""}.` +
          (shifted ? ` ${shifted} con fechas ajustadas por festivos o ausencias.` : "") +
          (overrun ? ` ⚠ ${overrun} ${overrun === 1 ? "queda" : "quedan"} después de la fecha de entrega.` : "")
      );

      // 4) Avisar a quien se acaba de asignar — DESPUÉS de crear las tareas
      // con éxito (nunca antes: si la creación falla, no debe salir ningún
      // aviso de algo que no ha pasado), y sin esperar a que termine para
      // cerrar el selector: si falla, las tareas ya están creadas, solo se
      // avisa de que a la gente no le llegó el aviso.
      notifyBulkAssignment({
        createdTasks,
        projectId: project.id,
        projectName: project.name,
        fromUser: currentUser,
        teamMembers,
      }).catch((err) => {
        console.error("notifyBulkAssignment:", err);
        showToast("Tareas creadas, pero no se pudo avisar a las personas asignadas.", "error");
      });

      state.busy = false;
      close();
    } catch (e) {
      console.error("handleConfirmAll quick-create:", e);
      showToast("No se pudieron crear las tareas.", "error");
      state.busy = false;
      render();
    }
  }

  render();

  getQuickCreateProducts()
    .then((products) => {
      state.products = products;
      state.loading = false;
      render();
    })
    .catch((e) => {
      console.error("openQuickCreateModal:", e);
      state.loading = false;
      render();
      showToast("No se pudieron cargar los productos.", "error");
    });
}
