// ============================================================================
// Modal de tarea — se usa TANTO para crear como para editar (la misma
// ventana, con todos los campos visibles de golpe). Nada se guarda en
// Firestore hasta pulsar "Aceptar": mientras tanto todo vive en un objeto
// `draft` local. Esto también evita el problema anterior de que la
// ventana se reconstruyera sola mientras escribías (ya no hay ninguna
// suscripción en tiempo real mientras el modal está abierto).
//
// Varios proyectos a la vez: `draft.projectIds` guarda TODOS los proyectos
// de la tarea (el primero es el principal) y `draft.sectionByProject` su
// sección dentro de CADA uno — es una representación unificada, solo para
// dentro de este modal; al guardar se reparte entre `projectId`/
// `sectionId` (el principal) y `extraProjectIds`/`extraSections` (el
// resto), que es como vive de verdad en Firestore (ver el modelo de datos
// en el README). Los responsables (`assigneeIds`) ya no dependen de si la
// tarea es personal o no: se pueden asignar personas a un recordatorio sin
// proyecto igual que a una tarea de equipo.
//
// Calendario laboral (v78): al elegir o cambiar la fecha límite o los
// responsables, si esa fecha cae en fin de semana, en festivo o en un día en
// que algún responsable está de vacaciones/ausente (ver js/work-calendar.js),
// sale un aviso bajo la fecha con «Mover al siguiente día laborable (DD/MM)»,
// que cambia la fecha de un clic (solo en el borrador, como todo aquí: hasta
// «Aceptar» no se guarda nada). Es solo un aviso: no impide guardar la fecha.
//
// Comentarios: solo se muestran editando una tarea ya existente (una
// tarea nueva todavía no tiene id al que colgar comentarios), y esos sí
// se envían al momento — no forman parte del "draft".
//
// Ofertas (v56, ver offers.js): si la tarea pertenece al proyecto Ofertas
// (como principal o como adicional) el modal añade, justo debajo de los
// campos personalizados, el histórico de revisiones y el botón "Nueva
// versión". Ese botón, como todo lo demás aquí, solo toca el formulario
// (versión, sección, completada y una fila nueva en el histórico) — no
// se guarda nada hasta "Aceptar". Una oferta nueva nace en "Nuevas" con
// versión A1, salvo que se haya abierto desde el "+ Añadir oferta" de otra
// sección.
//
// v57: el histórico de una oferta arranca de serie con una fila A1
// «Versión original» (ver ensureOriginalRevision); el campo Comercial
// sugiere lo ya escrito (text-suggest.js); y en una oferta ya guardada el
// botón «Convertir en proyecto» cierra este modal —guardando antes si hay
// cambios— y abre la ventana de conversión a través de `onConvertOffer`
// (project-properties-modal.js): la conversión en sí no vive aquí.
//
// v58: completar una oferta con el círculo de la cabecera la lleva a la
// sección «Entregadas» del propio formulario (y reabrirla desde ahí la
// devuelve a «Nuevas» o «Revisiones») — ver syncOfferSectionWithCompletion.
// Igual que todo lo demás, solo se guarda al pulsar «Aceptar». El campo
// «Sector» de las ofertas no necesita código aquí: es un campo
// personalizado de tipo lista y renderCustomFields ya lo pinta.
//
// v68: archivos adjuntos en Google Drive. Si el almacenamiento está activado
// (o la tarea ya tiene archivos), el formulario enseña una sección «Archivos»
// (file-attachments.js) además de los «Enlaces adjuntos» de siempre; los dos
// tipos viven mezclados en `draft.attachments` (el de Drive lleva
// `kind: "drive"`, ver drive-files.js). Los archivos se SUBEN al elegirlos,
// pero su ficha solo se guarda en la tarea con «Aceptar»; al cerrar sin
// guardar, lo subido en esta apertura se manda a la papelera de Drive, y al
// guardar, lo quitado también (ver finalizeSaved/discardUnsaved).
//
// v70: una OFERTA tiene un ID (`offerCode`, ver project-codes.js) que se ve en la
// cabecera del formulario (solo lectura; un clic lo copia). Nace al crearla —a
// más tardar al guardar— y lo usa Drive para ordenar sus archivos: una oferta
// NUEVA con archivos subidos antes de guardar lo pide al subir el primero
// (`resolveOfferCode`) y createTask lo recibe después con el resto de campos.
// Igual que `revisions`, vive aparte de `draft`: no se vuelca entero en Firestore.
//
// v96: una OFERTA lleva además una tabla de PLANOS (`drawings`, ver drawings.js y drawings-table.js) justo
// debajo del histórico: «Generar plano» + un selector de prefijo (PAC, PD, PDP, POC, PPT) añaden una fila con
// el código `prefijo + ID de la oferta + versión de la oferta en ese momento` (PDP26123A3). Igual que
// `revisions`, vive aparte de `draft` y solo se guarda con «Aceptar». La verificación del plano no se hace
// aquí: se completa al convertir la oferta en proyecto (project-properties-modal.js).
// ============================================================================
import { createTask, updateTask, getTask, nextPersonalOwnerId } from "../data/tasks.js";
import { notifyNewAssignees } from "../data/notifications.js";
import { openStageHandoffDialog } from "./stage-handoff.js";
import {
  STAGE_KEYS, STAGE_LABELS, STAGE_SHORT, defaultWorkflow, normalizeWorkflow, workflowFromEnabled, currentStageKey, stageStatus,
  setStageEnabled, updateStage, activeFieldsFor, workflowTaskPatch, planTaskCheck, completeCurrentStage, reopenLastStage, reopenStage,
  canReturnToPreviousStage, purchaseTrace, PURCHASE_TRACE_LABELS, PURCHASE_TRACE_MAX,
} from "../workflow-stages.js";
import { addComment, subscribeToComments } from "../data/comments.js";
import {
  el,
  uid,
  escapeHtml,
  initials,
  colorFromString,
  textColorFor,
  formatDateLong,
  toDate,
  toDateInputValue,
  projectBadgeHtml,
  renderTitleHtml,
  plainTitleText,
  showToast,
  PRIORITY_LABELS,
} from "../utils.js";
import {
  isOffersProject,
  findOffersSection,
  findOfferVersionField,
  findOfferCommercialField,
  findOfferLocationField,
  defaultSectorValue,
  nextOfferVersion,
  makeOriginalRevision,
  lacksOriginalRevision,
  isOfferRevised,
  offerSectionOnCompletionChange,
  OFFER_FIRST_VERSION,
} from "../offers.js";
import { attachTextSuggest, attachSupplierSuggest } from "./text-suggest.js";
import { defaultSectorOf } from "../departments.js";
import { getWorkCalendar } from "../data/work-calendar.js";
import { describeDay, nextWorkingDay, dateKey, formatDayMonth } from "../work-calendar.js";
import { createOpenLocationButton, createSuggestLocationControls } from "./open-location.js";
import { localFolderName, hasLocation, projectLocation } from "../location.js";
import {
  upsertTag, TAG_COLOR_PALETTE, tagKey, tagEntryMatches, holdTagId, releaseHeldTags, renameOrMergeTagEverywhere, deleteTagEverywhere,
  countTagUsageMap, loadTasksForTags, planTagRename,
} from "../data/tags.js";
import { createRichTextEditor } from "./rich-text-editor.js";
import { wireTitleField } from "./title-field.js";
import { driveService, renameDriveFolder } from "../drive-service.js";
import { rememberProjectDriveFolder } from "../data/projects.js";
import { isDriveAttachment } from "../drive-files.js";
import { createFileAttachments } from "./file-attachments.js";
import { allocateProjectCode } from "../data/project-codes.js";
import { createCodeResolver, isIdError, PROJECT_CODE_SEED, ID_ERROR_MESSAGE } from "../project-codes.js";
import { idChipHtml, idPendingHtml, wireIdChips } from "./id-chip.js";
import { DRAWING_PREFIXES, normalizeDrawings, drawingsForSave, makeDrawing, hasDrawingCode } from "../drawings.js";
import { drawingsTableHtml, wireDrawingsTable } from "./drawings-table.js";
import { peopleGroupsHtml, refreshPeopleGroupCounts, wirePeopleGroups, memberOptionsHtml } from "./people-picker.js"; // v97: responsables por departamento

const PRIORITIES = ["urgente", "alta", "media", "baja"];
let lastPickedTagColor = TAG_COLOR_PALETTE[0];

/** ISO de un Timestamp/Date/string de Firestore, o null si no hay una fecha válida (v57). */
function toIso(value) {
  const d = toDate(value);
  return d && !isNaN(d.getTime()) ? d.toISOString() : null;
}

/** Fecha corta (dd/mm/aa) de una fila del histórico de revisiones; "" si no hay fecha. */
function formatRevisionDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(-2)}`;
}

function emptyDraft({ project, isPersonal, defaultSectionId, presetDueDate, currentUserId }) {
  return {
    title: "",
    description: "",
    projectIds: project ? [project.id] : [],
    sectionByProject: project ? { [project.id]: defaultSectionId || null } : {},
    assigneeIds: isPersonal && currentUserId ? [currentUserId] : [],
    startDate: null,
    dueDate: presetDueDate || null,
    priority: "media",
    tags: [],
    dependsOn: [],
    subtasks: [],
    attachments: [],
    customFields: {},
    isMilestone: false,
    isComplete: false,
  };
}

export function openTaskModal({
  taskId,
  project,
  isPersonal,
  defaultSectionId,
  presetDueDate,
  teamMembers,
  allProjects,
  tagsRegistry,
  currentUserProfile,
  // v57 (todos opcionales): `getCommercialOptions()` da los valores de
  // Comercial ya usados para sugerirlos; `onConvertOffer(taskId)` abre la
  // conversión de oferta en proyecto; `onOpenProject(projectId)` va al
  // proyecto en el que ya se convirtió. Sin ellos, el modal se comporta
  // como antes (sin sugerencias ni botón de convertir).
  getCommercialOptions,
  getProjectAttachments, // v90: (projectIds, exceptTaskId) => adjuntos CAD de otras tareas de esos proyectos, para emparejar un .ipt/.iam con su STEP
  onConvertOffer,
  onOpenProject,
  onSaved,
  onClosed,
}) {
  const root = document.getElementById("modal-root");
  const isNew = !taskId;
  const projects = allProjects || [];
  const peopleOpenState = new Map(); // v97: grupos de Responsables que la persona abre o cierra a mano
  let draft = emptyDraft({ project, isPersonal, defaultSectionId, presetDueDate, currentUserId: currentUserProfile?.uid });
  // ownerId de la tarea tal como está en Firestore ahora mismo (null si
  // nunca lo tuvo) — no es parte del draft porque no se elige a mano en
  // ningún control del formulario, ver computeOwnerIdOnSave().
  let loadedOwnerId = null;
  let loadedPrimary = null; // v81: proyecto y sección con los que se abrió, para saber si guardar cambia la sección (sectionEnteredAt)
  // Responsables que tenía la tarea al abrirla — para, al guardar, avisar
  // SOLO a quien se haya añadido de nuevo (ver notifyNewAssignees en
  // handleAccept), no a quien ya estaba antes de este cambio.
  let loadedAssigneeIds = [];
  let loadedStage = null; // v84: la etapa activa al abrir, para avisar del relevo (stageLabel) solo si cambia al guardar
  let wfDefaulted = false; // v84: una tarea nueva de proyecto arranca con las 3 etapas marcadas (una sola vez)
  let dirty = false;
  let comments = [];
  let unsubComments = null;
  let descriptionEditor = null;
  let titleField = null; // v80: textarea de título que crece (title-field.js)
  // Histórico de revisiones (v56, solo tareas de Ofertas). Igual que el
  // resto del formulario, vive aquí hasta pulsar "Aceptar"; no forma parte
  // de `draft` porque solo se guarda cuando la tarea ES una oferta (ver
  // handleAccept) y `draft` se vuelca entero en Firestore.
  let revisions = [];
  // v96: la tabla de planos de la oferta y el prefijo elegido en el selector (vive mientras el modal está abierto).
  let drawings = [];
  let drawingPrefix = "";
  let generatingDrawing = false;
  // Filas añadidas con "Nueva versión" en ESTA apertura del modal: solo
  // por esas se avisa al guardar si siguen sin explicar qué cambió, no por
  // una fila antigua que alguien dejó en blanco hace semanas.
  const newRevisionIds = new Set();
  // v57. A qué proyecto se convirtió ya esta oferta (y cuándo, en ISO), si
  // se convirtió; y cuándo se creó la tarea, para fechar la fila A1 de
  // partida de una oferta que llega sin histórico.
  let convertedProjectId = null;
  let convertedAtIso = null;
  let taskCreatedIso = null;
  // Solo se comprueba UNA vez por apertura si falta la fila A1 de partida
  // (ver ensureOriginalRevision): sin esto, quitar esa fila la volvería a
  // crear al instante.
  let originalRevisionChecked = false;
  // Desplegables de sugerencias enganchados a campos de este formulario.
  let suggestHandles = [];
  // v86: el desplegable de «Proveedor» del bloque Compra/Pedido (se rehace con cada repintado del bloque de etapas).
  let wfSuggestHandles = [];
  // v68: la sección «Archivos» (null si no se muestra) y si el modal se cierra
  // tras GUARDAR (decide si lo subido/quitado se confirma o se descarta).
  let fileUi = null;
  let savedOk = false;
  // v70: el ID de la oferta (null = todavía sin ID) y si se lo ha dado ESTA apertura del
  // modal a una oferta que ya existía sin él (entonces hay que guardarlo con «Aceptar»).
  let offerCode = null;
  let headLocation = null; // v107: el botón «Abrir Ubicación» de la cabecera (se crea al pintar los campos)
  let offerCodeAssignedHere = false;
  // v75: la carpeta de Drive de esta oferta (`driveFolderId`: la que ya tenía anotada al abrir, o la que
  // se ha creado al subir el primer archivo en esta apertura) y con qué nombre se creó/renombró, para
  // renombrarla si el título cambia antes de guardar. `knownProjectFolders`: lo mismo para los proyectos
  // cuyas carpetas se han creado en esta apertura (project id → carpeta).
  let offerDriveFolderId = null;
  let loadedOfferDriveFolderId = null;
  let offerFolderTitle = null; // el título con que se pidió la carpeta en la última subida (o el de al abrir)
  let loadedOfferTitle = null; // el título al abrir: si cambia, hay que renombrar su carpeta
  const knownProjectFolders = new Map();
  // Pide el ID cuando hace falta y UNA sola vez, aunque varias subidas lo pidan a la vez.
  const resolveOfferCode = createCodeResolver({
    get: () => offerCode,
    // Una oferta NUEVA ya puede recibirlo. Una que ya existía sin ID, solo cuando la migración de la v70
    // ya numeró lo anterior (si no, el recorrido de la primera vez la numerará por orden de creación).
    canAllocate: () => {
      const offers = offersProject();
      if (!offers) return false;
      return isNew || (offers.seedVersion || 1) >= PROJECT_CODE_SEED;
    },
    allocate: () => allocateProjectCode(),
    onAllocated: (code) => {
      offerCode = code;
      offerCodeAssignedHere = !isNew;
      renderCodeChip();
    },
  });

  const overlay = el(`<div class="modal-overlay"><div class="modal"><div style="padding:40px;text-align:center;color:var(--color-text-lo);">Cargando…</div></div></div>`);
  root.appendChild(overlay);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) attemptClose(); });
  document.addEventListener("keydown", onKeydown);

  if (isNew) {
    applyOfferDefaults();
    buildForm();
  } else {
    getTask(taskId).then((t) => {
      if (!t) { showToastLike("Esta tarea ya no existe."); close(true); return; }
      const projectIds = [t.projectId, ...(t.extraProjectIds || [])].filter(Boolean);
      const sectionByProject = {};
      if (t.projectId) sectionByProject[t.projectId] = t.sectionId || null;
      Object.entries(t.extraSections || {}).forEach(([pid, sid]) => { sectionByProject[pid] = sid || null; });
      loadedOwnerId = t.ownerId || null;
      loadedPrimary = { projectId: t.projectId || null, sectionId: t.sectionId || null };
      loadedAssigneeIds = t.assigneeIds || [];
      convertedProjectId = t.convertedProjectId || null;
      offerCode = t.offerCode || null;
      offerDriveFolderId = loadedOfferDriveFolderId = t.driveFolderId || null;
      loadedOfferTitle = plainTitleText(t.title || "").trim();
      convertedAtIso = toIso(t.convertedAt);
      taskCreatedIso = toIso(t.createdAt);
      revisions = (t.revisions || []).map((r) => ({
        id: r.id || uid(),
        version: String(r.version ?? ""),
        changes: String(r.changes ?? ""),
        createdAt: r.createdAt || null,
      }));
      drawings = normalizeDrawings(t.drawings);
      draft = {
        title: t.title, description: t.description,
        projectIds, sectionByProject,
        assigneeIds: t.assigneeIds || [], startDate: t.startDate, dueDate: t.dueDate,
        priority: t.priority, tags: t.tags || [], dependsOn: t.dependsOn || [],
        subtasks: t.subtasks || [], attachments: t.attachments || [],
        customFields: t.customFields || {},
        isMilestone: !!t.isMilestone, isComplete: !!t.isComplete,
        workflow: normalizeWorkflow(t.workflow), // v84: null en las tareas anteriores (sin etapas hasta que se activen aquí)
      };
      loadedStage = currentStageKey(draft.workflow);
      buildForm();
      unsubComments = subscribeToComments(taskId, (c) => { comments = c; renderComments(); });
    });
  }

  function onKeydown(e) { if (e.key === "Escape") attemptClose(); }

  function attemptClose() {
    if (dirty && !confirm("Tienes cambios sin guardar. ¿Descartarlos?")) return;
    close();
  }

  function close(skipCallback) {
    if (titleField) { titleField.destroy(); titleField = null; }
    if (unsubComments) unsubComments();
    if (descriptionEditor) descriptionEditor.destroy();
    if (fileUi) {
      if (savedOk) fileUi.finalizeSaved();
      else fileUi.discardUnsaved();
      fileUi.destroy();
      fileUi = null;
    }
    suggestHandles.forEach((h) => h.destroy());
    suggestHandles = [];
    wfSuggestHandles.forEach((h) => h.destroy());
    wfSuggestHandles = [];
    document.querySelectorAll(".project-add-popover").forEach((p) => p.remove());
    document.removeEventListener("keydown", onKeydown);
    overlay.remove();
    releaseHeldTags(); // v93: las etiquetas creadas en esta edición vuelven a poder purgarse si no acabaron en ninguna tarea
    if (!skipCallback) onClosed();
  }

  function showToastLike(msg) {
    // fallback mínimo si algo va mal antes de tener el formulario montado
    console.warn(msg);
  }

  function markDirty() { dirty = true; }

  // --------------------------------------------------------------------
  function buildForm() {
    overlay.innerHTML = `
      <div class="modal">
        <div class="modal__head">
        <div class="modal__header modal__header--multiline">
          <button class="task-row__check${draft.isComplete ? " is-checked" : ""}" id="t-complete" title="Marcar como completada" style="width:22px;height:22px;">${draft.isComplete ? "✓" : ""}</button>
          <textarea class="modal__title-input" id="t-title" rows="1" spellcheck="true" aria-label="Título" placeholder="Título de la ${offersProject() ? "oferta" : "tarea"}">${escapeHtml(draft.title)}</textarea>
          <button type="button" class="modal__title-bold-btn" id="t-title-bold" title="Negrita: selecciona texto del título y pulsa (o Ctrl/Cmd+B)">B</button>
          <span class="modal__head-location" id="t-location-slot" hidden></span>
          <span id="t-code-slot"></span>
          <button class="modal__close" id="t-close">✕</button>
        </div>
        <div class="modal__title-preview" id="t-title-preview"></div>
        </div>
        <div class="modal__body">

          <div class="field">
            <span class="field__label-row"><span class="field__label">Proyectos</span></span>
            <div class="project-assign-list" id="t-projects"></div>
            <button type="button" class="btn btn--ghost btn--sm" id="t-add-project" style="width:fit-content;">+ Añadir a un proyecto</button>
          </div>

          <div class="field">
            <span class="field__label">Prioridad</span>
            <div class="chip-select" id="t-priority">${priorityChipsHtml()}</div>
          </div>

          <div class="modal-row">
            <label class="field">
              <span class="field__label">Inicio</span>
              <input class="field__input" type="date" id="t-start" value="${toDateInputValue(draft.startDate)}">
            </label>
            <label class="field">
              <span class="field__label">Fecha límite</span>
              <input class="field__input" type="date" id="t-due" value="${toDateInputValue(draft.dueDate)}" aria-describedby="t-due-warn">
            </label>
          </div>
          <div class="sched-warn" id="t-due-warn" role="status" aria-live="polite" hidden></div>

          <button type="button" class="chip${draft.isMilestone ? " is-selected" : ""}" id="t-milestone" style="width:fit-content;">
            🚩 ${draft.isMilestone ? "Marcada como hito" : "Marcar como hito"}
          </button>

          <div class="field">
            <span class="field__label">Responsables</span>
            <div class="chip-select" id="t-assignees">
              ${peopleGroupsHtml(
                [...(teamMembers || [])]
                  .filter((m) => (!m.isImported && !m.deleted) || draft.assigneeIds.includes(m.uid))
                  .sort((a, b) => ((a.isImported || a.deleted) ? 1 : 0) - ((b.isImported || b.deleted) ? 1 : 0)),
                {
                  selectedUids: draft.assigneeIds,
                  focusDepartment: currentUserProfile?.department || "",
                  openState: peopleOpenState,
                  itemHtml: (m, selected) => `
                <button type="button" class="chip${selected ? " is-selected" : ""}" data-uid="${m.uid}">
                  <span class="avatar avatar--sm" style="background:${colorFromString(m.uid)}">${initials(m.name)}</span>
                  ${escapeHtml(m.name)}${m.isImported ? ` <span style="color:var(--color-text-faint);">· Asana</span>` : m.deleted ? ` <span style="color:var(--color-text-faint);">· Eliminado</span>` : ""}
                </button>`,
                }
              )}
            </div>
          </div>

          <div class="field wf-section" id="t-workflow" hidden></div>

          <div class="field">
            <span class="field__label">Etiquetas</span>
            <div class="chip-select" id="t-tags"></div>
            <div class="tag-picker">
              <input class="field__input" id="t-new-tag" placeholder="Añadir etiqueta…" autocomplete="off">
              <div id="t-tag-suggest"></div>
            </div>
            <button type="button" class="tag-manage-toggle" id="t-manage-tags" aria-expanded="false" title="Corregir, fusionar o eliminar etiquetas en todas las tareas">✏️ Gestionar etiquetas</button>
            <div class="tag-manage" id="t-tag-manage" hidden></div>
          </div>

          <div id="t-customfields"></div>

          <div id="t-revisions"></div>

          <div id="t-drawings"></div>

          <div class="field">
            <span class="field__label">Descripción</span>
            <div id="t-description-mount"></div>
          </div>

          <div class="field">
            <span class="field__label">Subtareas</span>
            <div class="subtask-list" id="t-subtasks"></div>
            <div class="subtask-add">
              <input class="field__input" id="t-new-subtask" placeholder="Añadir subtarea y pulsar Enter">
            </div>
          </div>

          ${showFilesSection() ? `
          <div class="field">
            <span class="field__label">Archivos</span>
            <div id="t-files"></div>
          </div>` : ""}

          <div class="field">
            <span class="field__label">Enlaces adjuntos</span>
            <div id="t-attachments" style="display:flex;flex-direction:column;gap:6px;"></div>
            <div class="modal-row" style="gap:8px;">
              <input class="field__input" id="t-link-name" placeholder="Nombre (ej. Plano instalación)" style="flex:1;">
              <input class="field__input" id="t-link-url" placeholder="https://…" style="flex:1.4;">
              <button class="btn btn--ghost btn--sm" id="t-add-link" type="button">Añadir</button>
            </div>
          </div>

          ${!isNew ? `
          <div class="section-divider"><span class="section-divider__label">Comentarios</span></div>
          <div id="t-comments"></div>
          <div class="comment-add">
            <textarea class="field__textarea" id="t-new-comment" placeholder="Escribe un comentario…" style="min-height:44px;"></textarea>
            <button class="btn btn--primary btn--sm" id="t-send-comment">Enviar</button>
          </div>` : `
          <p class="field__hint">Podrás comentar después de guardar la tarea.</p>`}
        </div>
        <div class="modal__footer">
          <button class="btn btn--ghost" id="t-cancel">Cancelar</button>
          <button class="btn btn--primary" id="t-accept" style="margin-left:auto;">Aceptar</button>
        </div>
      </div>
    `;

    wireStaticListeners();
    updateScheduleWarning(); // v78: estado inicial (una fecha límite ya puesta puede caer en festivo)
    renderProjectRows();
    renderCustomFields();
    renderRevisions();
    renderTagChips();
    renderSubtasks();
    renderAttachments();
    mountFileAttachments();
    if (!isNew) renderComments();

    descriptionEditor = createRichTextEditor(overlay.querySelector("#t-description-mount"), {
      initialValue: draft.description,
      placeholder: "Escribe «/» para ver el menú",
      onChange: (html) => { draft.description = html; markDirty(); },
    });
    renderTitlePreview();
  }

  /**
   * Vista previa de la negrita del título, justo debajo de la cabecera —
   * el campo en sí es un `<textarea>` de título (title-field.js; no un
   * editor de texto enriquecido: no hace falta para solo negrita) y no puede mostrar
   * parte de su propio valor en negrita, así que esta línea es la única
   * forma de ver el resultado mientras se escribe. Solo aparece si el
   * título tiene alguna marca `**` — en el caso normal, sin negrita, no
   * ocupa sitio.
   */
  function renderTitlePreview() {
    const box = overlay.querySelector("#t-title-preview");
    if (!box) return;
    if (!draft.title.includes("**")) {
      box.innerHTML = "";
      box.classList.remove("is-visible");
      return;
    }
    box.innerHTML = `Vista previa: ${renderTitleHtml(draft.title)}`;
    box.classList.add("is-visible");
  }

  /**
   * Envuelve (o desenvuelve, si ya lo estaba) la selección actual del
   * campo de título entre `**dobles asteriscos**` — ver renderTitleHtml()
   * en utils.js para cómo se interpretan al mostrarse. Sin nada
   * seleccionado, inserta el par vacío con el cursor listo en medio para
   * escribir directamente.
   */
  function toggleTitleBold() {
    const input = overlay.querySelector("#t-title");
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const value = input.value;
    if (start === end) {
      input.value = `${value.slice(0, start)}****${value.slice(end)}`;
      input.setSelectionRange(start + 2, start + 2);
    } else {
      const selected = value.slice(start, end);
      const alreadyBold = selected.length >= 4 && selected.startsWith("**") && selected.endsWith("**");
      const replacement = alreadyBold ? selected.slice(2, -2) : `**${selected}**`;
      input.value = value.slice(0, start) + replacement + value.slice(end);
      input.setSelectionRange(start, start + replacement.length);
    }
    input.focus();
    draft.title = input.value;
    markDirty();
    renderTitlePreview();
    if (titleField) titleField.resize();
  }

  function priorityChipsHtml() {
    return PRIORITIES.map(
      (p) => `<button type="button" class="chip${p === draft.priority ? " is-selected" : ""}" data-priority="${p}"><span class="chip__dot priority-${p}"></span>${PRIORITY_LABELS[p]}</button>`
    ).join("");
  }

  // --------------------------------------------------------------------
  // Selector de proyectos: una fila por cada proyecto de la tarea (el
  // primero de draft.projectIds es el principal, aunque aquí no se
  // distinguen visualmente — Chusy los trata igual salvo por dentro, al
  // guardar) con su propio desplegable de sección DENTRO de ese proyecto.
  // --------------------------------------------------------------------
  function renderProjectRows() {
    const box = overlay.querySelector("#t-projects");
    const validIds = draft.projectIds.filter((pid) => projects.some((p) => p.id === pid));
    if (validIds.length !== draft.projectIds.length) draft.projectIds = validIds; // proyecto borrado entre tanto

    if (!draft.projectIds.length) {
      box.innerHTML = `<p class="field__hint" style="margin:0;">Sin proyecto — de momento solo la ven quien la creó y sus responsables, en Mis tareas.</p>`;
      return;
    }

    box.innerHTML = draft.projectIds
      .map((pid) => {
        const proj = projects.find((p) => p.id === pid);
        const sections = [...(proj.sections || [])].sort((a, b) => a.order - b.order);
        const currentSection = draft.sectionByProject[pid] || "";
        return `
        <div class="project-assign-row" data-project="${pid}">
          ${projectBadgeHtml(proj, "project-badge--sm")}
          <span class="project-assign-row__name">${escapeHtml(proj.name)}</span>
          <select class="field__select project-assign-row__section" data-section-for="${pid}">
            <option value="">— Sin sección —</option>
            ${sections.map((s) => `<option value="${s.id}" ${s.id === currentSection ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}
          </select>
          <button type="button" class="attachment-row__remove" data-remove-project="${pid}" title="Quitar de este proyecto">✕</button>
        </div>`;
      })
      .join("");

    box.querySelectorAll("[data-section-for]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        draft.sectionByProject = { ...draft.sectionByProject, [sel.dataset.sectionFor]: e.target.value || null };
        markDirty();
      });
    });
    box.querySelectorAll("[data-remove-project]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.removeProject;
        draft.projectIds = draft.projectIds.filter((id) => id !== pid);
        const rest = { ...draft.sectionByProject };
        delete rest[pid];
        draft.sectionByProject = rest;
        markDirty();
        renderProjectRows();
        renderCustomFields();
        renderRevisions();
      });
    });
    renderWorkflow(); // v84: la sección de etapas depende de los proyectos (no sale en Ofertas ni en tareas personales)
  }

  function openAddProjectPopover(anchorBtn) {
    document.querySelectorAll(".project-add-popover").forEach((p) => p.remove());
    const available = projects.filter((p) => !draft.projectIds.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name));

    const rect = anchorBtn.getBoundingClientRect();
    const pop = document.createElement("div");
    pop.className = "project-add-popover filter-popover";
    // Los botones van SUELTOS dentro de .filter-popover (que ya los coloca
    // en flujo normal, con su propio padding/overflow), sin envolverlos en
    // un <div class="tag-suggest"> — esa clase lleva position:absolute,
    // pensada para colgar de .tag-picker (su padre relative de siempre);
    // fuera de ese contexto posicionaba la lista entera fuera de la caja
    // visible de este popover, recortada por su overflow-y — se veía como
    // si no hubiera ningún proyecto. .tag-suggest__item en sí (cada fila)
    // no tiene ese problema, solo el contenedor que ya no se usa aquí.
    pop.innerHTML = available.length
      ? available
          .map((p) => `<button type="button" class="tag-suggest__item" data-add-project="${p.id}">${projectBadgeHtml(p, "project-badge--sm")}${escapeHtml(p.name)}</button>`)
          .join("")
      : `<p style="color:var(--color-text-faint);font-size:12px;padding:6px 8px;margin:0;">No hay más proyectos disponibles.</p>`;
    document.body.appendChild(pop);

    const left = Math.min(rect.left, window.innerWidth - pop.offsetWidth - 20);
    pop.style.left = `${Math.max(8, left)}px`;
    pop.style.top = `${rect.bottom + 6}px`;

    pop.querySelectorAll("[data-add-project]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.addProject;
        const proj = projects.find((p) => p.id === pid);
        draft.projectIds = [...draft.projectIds, pid];
        // Sin sección de entrada a propósito (igual que una tarea nueva sin
        // botón "+ Añadir tarea" de una sección concreta): no hay ninguna
        // sección de ESTE proyecto que sea más "la correcta" que otra solo
        // por añadirse desde aquí.
        draft.sectionByProject = { ...draft.sectionByProject, [pid]: null };
        markDirty();
        renderProjectRows();
        renderCustomFields();
        renderRevisions();
        closePopover();
      });
    });

    function onOutside(e) {
      if (!pop.contains(e.target) && e.target !== anchorBtn) closePopover();
    }
    function onKeydown(e) { if (e.key === "Escape") closePopover(); }
    function closePopover() {
      pop.remove();
      document.removeEventListener("click", onOutside);
      document.removeEventListener("keydown", onKeydown);
    }
    setTimeout(() => {
      document.addEventListener("click", onOutside);
      document.addEventListener("keydown", onKeydown);
    }, 0);
  }

  // Campos personalizados: unión de los de CADA proyecto al que pertenece
  // ahora mismo la tarea (draft.projectIds) más los personales de quien
  // edita — se vuelve a pintar cada vez que la lista de proyectos cambia,
  // para que añadir/quitar un proyecto muestre/oculte sus campos al
  // momento sin tener que cerrar y reabrir la tarea.
  // v107 · «📂 Abrir Ubicación» arriba, en la cabecera, junto al botón de negrita (antes estaba junto a la casilla Ubicación de la oferta).
  // Oferta: abre lo que haya escrito en su Ubicación en ese momento (aunque no esté guardada). Tarea de otro proyecto: abre la Ubicación de las
  // Propiedades de su proyecto (la primera que tenga) y, si no hay ninguna, el botón no aparece.
  function headLocationValue() {
    const offers = offersProject();
    if (offers) {
      const def = findOfferLocationField(offers);
      if (!def) return "";
      const input = overlay.querySelector("[data-open-location-input]");
      return input ? input.value : String(draft.customFields[def.id] ?? "");
    }
    for (const pid of draft.projectIds) {
      const loc = projectLocation(projects.find((p) => p.id === pid));
      if (hasLocation(loc)) return loc;
    }
    return "";
  }
  function refreshHeadLocation() {
    const slot = overlay.querySelector("#t-location-slot");
    if (!slot) return;
    if (!headLocation) {
      headLocation = createOpenLocationButton({ getValue: headLocationValue, getCode: () => (offersProject() ? offerCode : ""), compact: true });
      headLocation.el.classList.add("open-location-btn--head");
      slot.appendChild(headLocation.el);
    }
    headLocation.refresh();
    slot.hidden = !offersProject() && !hasLocation(headLocationValue());
  }

  function renderCustomFields() {
    const mount = overlay.querySelector("#t-customfields");
    const projectFieldDefs = draft.projectIds
      .map((pid) => projects.find((p) => p.id === pid))
      .filter(Boolean)
      .flatMap((p) => p.customFieldDefs || []);
    const personalFieldDefs = (currentUserProfile?.personalCustomFieldDefs || []).map((f) => ({ ...f, isPersonalField: true }));
    const allFieldDefs = [...projectFieldDefs, ...personalFieldDefs];

    // v60: el campo Ubicación de una oferta lleva el botón «Abrir
    // Ubicación» junto a su etiqueta (ver components/open-location.js). Se
    // pinta como un `<div class="field">` y no como el `<label>` de los
    // demás: un botón dentro de un `<label>` pasaría a ser SU control
    // (clic en el texto = pulsar el botón) y no la casilla.
    const offersForFields = offersProject();
    const locationDef = offersForFields ? findOfferLocationField(offersForFields) : null;
    const isLocationField = (f) => !!locationDef && !f.isPersonalField && f.id === locationDef.id && f.type === "texto";

    mount.innerHTML = allFieldDefs
      .map(
        (f) => isLocationField(f) ? `
      <div class="field">
        <span class="field__label-row">
          <span class="field__label">${escapeHtml(f.name)}</span>
        </span>
        <input class="field__input" type="text" data-open-location-input data-custom-field="${f.id}" value="${escapeHtml(draft.customFields[f.id] ?? "")}" placeholder="${escapeHtml(offerCode ? `Carpeta sugerida: ${localFolderName(offerCode, plainTitleText(draft.title))}` : "Escribe…")}">
      </div>` : `
      <label class="field">
        <span class="field__label">${escapeHtml(f.name)}${f.isPersonalField ? ` <span style="color:var(--color-text-faint);font-weight:400;">· personal</span>` : ""}</span>
        ${f.type === "numero"
          ? `<input class="field__input" type="number" data-custom-field="${f.id}" value="${draft.customFields[f.id] ?? ""}" placeholder="0">`
          : f.type === "texto"
          ? `<input class="field__input" type="text" data-custom-field="${f.id}" value="${escapeHtml(draft.customFields[f.id] ?? "")}" placeholder="Escribe…">`
          : `<select class="field__select" data-custom-field="${f.id}">
              <option value="">— Sin definir —</option>
              ${f.options.map((opt) => `<option value="${escapeHtml(opt)}" ${draft.customFields[f.id] === opt ? "selected" : ""}>${escapeHtml(opt)}</option>`).join("")}
            </select>`}
      </label>`
      )
      .join("");

    // v57: el campo Comercial de Ofertas sugiere lo ya escrito. Se guarda
    // cada desplegable para poder soltarlo al volver a pintar los campos.
    suggestHandles.forEach((h) => h.destroy());
    suggestHandles = [];
    const commercialDef = getCommercialOptions && offersForFields ? findOfferCommercialField(offersForFields) : null;

    mount.querySelectorAll("[data-custom-field]").forEach((elm) => {
      // Enganchado ANTES del listener de `change` de aquí abajo a propósito
      // (ver la cabecera de text-suggest.js): así ese listener ya lee el
      // valor ajustado a la forma existente ("juan perez" → "Juan Pérez").
      if (commercialDef && elm.tagName === "INPUT" && elm.type === "text" && elm.dataset.customField === commercialDef.id) {
        suggestHandles.push(attachTextSuggest(elm, { getOptions: getCommercialOptions, field: "commercial" }));
      }
      elm.addEventListener("change", (e) => {
        draft.customFields = { ...draft.customFields, [elm.dataset.customField]: e.target.value || null };
        markDirty();
      });
    });

    // v60: el botón actúa sobre lo que haya escrito en la casilla EN ESE
    // MOMENTO (aunque la oferta no se haya guardado todavía) y se deshabilita
    // mientras esté vacía.
    refreshHeadLocation(); // v107: el botón «Abrir Ubicación» vive ahora en la cabecera (junto a la negrita)
    const locationInput = mount.querySelector("[data-open-location-input]");
    if (locationInput) {
      locationInput.addEventListener("input", refreshHeadLocation);
      locationInput.addEventListener("change", refreshHeadLocation);
      // v81: «Asignar carpeta sugerida» (ruta raíz recordada + ID + título de la oferta) bajo la casilla vacía.
      const suggest = createSuggestLocationControls({ input: locationInput, getCode: () => offerCode, getName: () => plainTitleText(draft.title) });
      locationInput.insertAdjacentElement("afterend", suggest.el);
      const titleInput = locationInput.closest(".modal")?.querySelector("#t-title");
      if (titleInput) titleInput.addEventListener("input", suggest.refresh);
    }
  }

  // --------------------------------------------------------------------
  // Ofertas (v56, ver offers.js)
  // --------------------------------------------------------------------

  /** El proyecto Ofertas de esta tarea AHORA MISMO (principal o adicional), o null si no pertenece a él. */
  function offersProject() {
    for (const pid of draft.projectIds) {
      const p = projects.find((x) => x.id === pid);
      if (isOffersProject(p)) return p;
    }
    return null;
  }

  /**
   * Valores de partida de una oferta NUEVA: sección "Nuevas" (salvo que se
   * haya abierto desde el "+ Añadir oferta" de una sección concreta, que
   * manda), versión A1 y, desde la v63, el Sector que le toca al
   * departamento de quien la crea. Solo si el proyecto sigue teniendo esa
   * sección o ese campo — si alguien los borró, se deja el formulario como
   * estaba.
   */
  function applyOfferDefaults() {
    const offers = offersProject();
    if (!offers) return;
    if (!defaultSectionId) {
      const nuevas = findOffersSection(offers, "nuevas");
      if (nuevas) draft.sectionByProject = { ...draft.sectionByProject, [offers.id]: nuevas.id };
    }
    const versionField = findOfferVersionField(offers);
    if (versionField && !draft.customFields[versionField.id]) {
      draft.customFields = { ...draft.customFields, [versionField.id]: OFFER_FIRST_VERSION };
    }
    // v95: la fecha de inicio de una oferta nueva sale ya puesta con el día de hoy (el de su creación); se puede cambiar antes de
    // pulsar Aceptar. Si se queda vacía, createTask la rellena igualmente.
    if (!draft.startDate) draft.startDate = toDateInputValue(new Date());
    // v63: el Sector de una oferta nueva sale ya puesto según el departamento
    // de quien la crea (Diseño - Industria → Industria; Diseño - Automoción →
    // Automoción; el resto de departamentos, ninguno). Es solo el valor de
    // partida del desplegable: se puede cambiar antes de pulsar Aceptar y
    // después, como cualquier otro campo.
    const sector = defaultSectorValue(offers, defaultSectorOf(currentUserProfile?.department));
    if (sector && !draft.customFields[sector.fieldId]) {
      draft.customFields = { ...draft.customFields, [sector.fieldId]: sector.value };
    }
  }

  /** El ID de la oferta en la cabecera (solo si la tarea es una oferta): se copia con un clic; sin ID todavía, un aviso de cuándo lo tendrá. */
  function renderCodeChip() {
    refreshHeadLocation(); // (el ID de la oferta cambia el aviso del botón de la cabecera)
    const slot = overlay.querySelector("#t-code-slot");
    if (!slot) return;
    if (!offersProject()) { slot.innerHTML = ""; return; }
    slot.innerHTML = offerCode ? idChipHtml(offerCode, "oferta") : idPendingHtml(isNew ? "ID: al crear la oferta" : "Sin ID todavía");
    wireIdChips(slot);
  }

  /**
   * De quién son los archivos que se suben ahora, para que Drive los ordene (ver
   * driveFolderPath en drive-files.js): la OFERTA (con su ID, que se pide aquí si
   * hace falta), o el proyecto principal — con su ID, o sin él si es de antes de
   * la v70 y aún no se numeró —, o nadie (tarea personal).
   */
  async function folderOwner() {
    const offers = offersProject();
    if (offers) {
      const code = await resolveOfferCode();
      if (code) {
        const name = plainTitleText(draft.title).trim() || "Oferta";
        offerFolderTitle = name;
        // v75: `kind` decide si la carpeta nace en Ofertas o en Proyectos; `folderId`, la que ya tiene anotada
        return { code, name, kind: "offer", folderId: offerDriveFolderId };
      }
      return { id: offers.id, name: offers.name }; // oferta anterior a la v70 que aún no se numeró
    }
    const main = draft.projectIds[0] ? projects.find((p) => p.id === draft.projectIds[0]) : null;
    if (!main) return null;
    return main.code
      ? { code: main.code, name: main.name, kind: "project", id: main.id, folderId: main.driveFolderId || knownProjectFolders.get(main.id) || null }
      : { id: main.id, name: main.name };
  }

  /**
   * v75: file-attachments.js avisa con el id de la carpeta del ID (oferta o proyecto) donde acaba de
   * dejar un archivo. Se anota como `driveFolderId`: la oferta lo guarda con «Aceptar» (va en su
   * propio guardado); el proyecto, al momento y por su cuenta (rememberProjectDriveFolder), porque
   * el proyecto no se guarda con esta ventana. Nunca lanza: anotarlo es un extra.
   */
  function onOwnerFolder(folderId, owner) {
    if (!folderId || !owner) return;
    if (owner.kind === "offer") { offerDriveFolderId = folderId; return; }
    if (owner.kind === "project" && owner.id && owner.folderId !== folderId && knownProjectFolders.get(owner.id) !== folderId) {
      knownProjectFolders.set(owner.id, folderId);
      Promise.resolve(rememberProjectDriveFolder(owner.id, folderId)).catch((e) => console.warn("driveFolderId del proyecto:", e));
    }
  }

  /**
   * v75: tras guardar una OFERTA, su carpeta de Drive lleva el título de ahora: si se editó el título
   * (o el título con que se creó la carpeta al subir el primer archivo ya no es el definitivo) se renombra
   * a `YYXXX - Título`. Sin carpeta o con Drive apagado no pasa nada; y si la oferta no tenía anotado el
   * id de su carpeta (es de antes de la v75) y se encuentra, se anota. Va por su cuenta: no hace esperar
   * a «Aceptar» ni puede hacerlo fallar.
   */
  function syncOfferFolderAfterSave(savedTaskId) {
    if (!offerCode) return;
    const title = plainTitleText(draft.title).trim();
    if (!title) return;
    // Una oferta NUEVA: su carpeta (si la hay) se creó con el título del último archivo subido. Una que ya
    // existía: se compara con el título con que se abrió (la carpeta puede ser de antes, con el nombre viejo,
    // y una subida solo le pone el ID por delante, no la renombra). Renombrar «de más» es inocuo: no cambia nada.
    if (isNew ? !offerDriveFolderId || title === offerFolderTitle : title === loadedOfferTitle) return;
    renameDriveFolder({ code: offerCode, name: title, folderId: offerDriveFolderId })
      .then((r) => {
        if (r.folderId && !loadedOfferDriveFolderId && !offerDriveFolderId && savedTaskId) return updateTask(savedTaskId, { driveFolderId: r.folderId });
      })
      .catch((e) => console.warn("syncOfferFolderAfterSave:", e));
  }

  /**
   * Histórico de revisiones + botón "Nueva versión" — solo si la tarea es
   * una oferta (si no, el hueco #t-revisions se queda vacío). Se vuelve a
   * pintar al añadir/quitar un proyecto y al añadir/quitar una fila, pero
   * NO al escribir en una de sus casillas (perdería el foco a mitad de
   * frase): ahí solo se actualiza la fila correspondiente de `revisions`.
   */
  function renderRevisions() {
    renderCodeChip();
    renderDrawings(); // v96: la tabla de planos sale y entra con la misma condición que el histórico (la tarea es una oferta)
    const mount = overlay.querySelector("#t-revisions");
    if (!mount) return;
    if (!offersProject()) { mount.innerHTML = ""; return; }
    ensureOriginalRevision();

    mount.innerHTML = `
      <div class="field">
        <span class="field__label-row">
          <span class="field__label">Histórico de revisiones</span>
          ${isNew ? "" : `<span style="margin-left:auto;display:flex;gap:6px;">
            <button type="button" class="btn btn--ghost btn--sm" id="t-new-version">+ Nueva versión</button>
            ${convertButtonHtml()}
          </span>`}
        </span>
        ${revisions.length
          ? `<div class="revision-table">
              <div class="revision-row revision-row--head"><span>Versión</span><span>Cambios</span><span></span></div>
              ${revisions
                .map(
                  (r) => `
              <div class="revision-row" data-revision="${r.id}">
                <div class="revision-row__version">
                  <input class="field__input" type="text" data-rev-version="${r.id}" value="${escapeHtml(r.version)}" aria-label="Versión">
                  <span class="revision-row__date">${formatRevisionDate(r.createdAt)}</span>
                </div>
                <textarea class="field__textarea revision-row__changes" data-rev-changes="${r.id}" rows="2" placeholder="¿Qué ha cambiado y por qué?">${escapeHtml(r.changes)}</textarea>
                <button type="button" class="attachment-row__remove" data-rev-remove="${r.id}" title="Quitar esta fila del histórico">✕</button>
              </div>`
                )
                .join("")}
            </div>`
          : `<p class="field__hint" style="margin:0;">${isNew ? "Podrás crear nuevas versiones después de guardar la oferta." : "Sin revisiones todavía. Cuando el comercial pida un cambio, pulsa «Nueva versión»."}</p>`}
        ${isNew ? `<p class="field__hint" style="margin:6px 0 0;">Podrás crear nuevas versiones y convertir la oferta en proyecto después de guardarla.</p>` : ""}
        ${convertedNoteHtml()}
      </div>`;

    const newVersionBtn = mount.querySelector("#t-new-version");
    if (newVersionBtn) newVersionBtn.addEventListener("click", startNewVersion);
    const convertBtn = mount.querySelector("#t-convert");
    if (convertBtn) convertBtn.addEventListener("click", startConversion);
    const openProjectBtn = mount.querySelector("#t-open-project");
    if (openProjectBtn) openProjectBtn.addEventListener("click", openConvertedProject);
    mount.querySelectorAll("[data-rev-version]").forEach((input) => {
      input.addEventListener("input", (e) => {
        const row = revisions.find((r) => r.id === input.dataset.revVersion);
        if (row) { row.version = e.target.value; markDirty(); }
      });
    });
    mount.querySelectorAll("[data-rev-changes]").forEach((ta) => {
      ta.addEventListener("input", (e) => {
        const row = revisions.find((r) => r.id === ta.dataset.revChanges);
        if (row) { row.changes = e.target.value; markDirty(); }
      });
    });
    mount.querySelectorAll("[data-rev-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        revisions = revisions.filter((r) => r.id !== btn.dataset.revRemove);
        newRevisionIds.delete(btn.dataset.revRemove);
        markDirty();
        renderRevisions();
      });
    });
  }

  /** La versión de la oferta AHORA (su campo Versión; si está vacío, la última fila del histórico; y si no, A1). */
  function currentOfferVersion() {
    const offers = offersProject();
    const versionField = offers ? findOfferVersionField(offers) : null;
    const last = revisions.length ? revisions[revisions.length - 1].version : "";
    return String((versionField && draft.customFields[versionField.id]) || last || OFFER_FIRST_VERSION).trim();
  }

  /**
   * v96 · Tabla de planos de la oferta: «Generar plano» + selector de prefijo encima de la tabla, y la tabla debajo.
   * Solo si la tarea es una oferta (si no, el hueco #t-drawings se queda vacío). Se repinta al generar o quitar un
   * plano, pero NO al escribir en «Comentarios» (perdería el foco).
   */
  function renderDrawings() {
    const mount = overlay.querySelector("#t-drawings");
    const modalEl = overlay.querySelector(".modal");
    if (!mount) return;
    const isOffer = !!offersProject();
    if (modalEl) modalEl.classList.toggle("modal--drawings", isOffer);
    if (!isOffer) { mount.innerHTML = ""; return; }
    mount.innerHTML = `
      <div class="field">
        <span class="field__label-row">
          <span class="field__label">Planos</span>
          <span class="drawing-generate">
            <button type="button" class="btn btn--primary btn--sm" id="t-drawing-generate" ${generatingDrawing ? "disabled" : ""}>Generar plano</button>
            <select class="field__select drawing-generate__prefix" id="t-drawing-prefix" aria-label="Prefijo del plano">
              <option value="">Prefijo…</option>
              ${DRAWING_PREFIXES.map((p) => `<option value="${p.prefix}" ${drawingPrefix === p.prefix ? "selected" : ""}>${p.prefix} — ${escapeHtml(p.label)}</option>`).join("")}
            </select>
          </span>
        </span>
        ${drawingsTableHtml(drawings, { removable: true, emptyText: "Todavía no hay planos. Elige un prefijo y pulsa «Generar plano»: el código usa el ID de la oferta y su versión de ahora." })}
      </div>`;
    mount.querySelector("#t-drawing-prefix").addEventListener("change", (e) => { drawingPrefix = e.target.value; });
    mount.querySelector("#t-drawing-generate").addEventListener("click", generateDrawing);
    wireDrawingsTable(mount, {
      onComment: (id, value) => {
        const row = drawings.find((d) => d.id === id);
        if (row) { row.comments = value; markDirty(); }
      },
      onRemove: (id) => {
        drawings = drawings.filter((d) => d.id !== id);
        markDirty();
        renderDrawings();
      },
    });
  }

  /**
   * «Generar plano»: añade a la tabla un plano con el prefijo elegido, el ID de la oferta y la versión que tiene la oferta
   * en este momento. Una oferta nueva todavía sin ID lo pide ahora (igual que al subir su primer archivo). Un código que ya
   * está en la tabla (mismo tipo en la misma versión) no se repite: para otro plano del mismo tipo hay que subir de versión.
   */
  async function generateDrawing() {
    if (generatingDrawing) return;
    if (!drawingPrefix) {
      showToast("Elige primero el prefijo del plano.", "error");
      const sel = overlay.querySelector("#t-drawing-prefix");
      if (sel) sel.focus();
      return;
    }
    generatingDrawing = true;
    renderDrawings();
    try {
      const code = await resolveOfferCode();
      if (!code) { showToast(offerCode ? "No se pudo generar el plano." : ID_ERROR_MESSAGE, "error"); return; }
      const row = makeDrawing({
        id: uid(),
        prefix: drawingPrefix,
        offerCode: code,
        version: currentOfferVersion(),
        createdAt: new Date().toISOString(),
        createdBy: currentUserProfile.uid,
        createdByName: currentUserProfile.name || "",
      });
      if (!row) { showToast("No se pudo componer el código del plano (falta el prefijo, el ID o la versión de la oferta).", "error"); return; }
      if (hasDrawingCode(drawings, row.code)) {
        showToast(`Ya existe el plano ${row.code} (mismo tipo en la misma versión de la oferta). Para otro del mismo tipo, crea antes una versión nueva.`, "error");
        return;
      }
      drawings = [...drawings, row];
      markDirty();
    } finally {
      generatingDrawing = false;
      renderDrawings();
    }
  }

  /**
   * v57: toda oferta arranca su histórico con la fila A1 «Versión original»
   * (makeOriginalRevision, offers.js). Se pone delante cuando falta
   * (lacksOriginalRevision): en una oferta nueva, en una ya guardada sin
   * ninguna fila (anterior a la v57) y en una con el histórico ya empezado
   * en la v56 (A2, A3… — la A1 no se apuntaba). Solo se comprueba la primera
   * vez en esta apertura del modal (ver `originalRevisionChecked`): quien
   * quite esa fila a propósito no la ve reaparecer al instante. NO marca el
   * formulario como modificado — abrir una oferta y cerrarla sin tocar
   * nada no pregunta por cambios ni escribe nada; la fila se guarda con la
   * siguiente vez que se pulse "Aceptar".
   */
  function ensureOriginalRevision() {
    if (originalRevisionChecked) return;
    originalRevisionChecked = true;
    if (!lacksOriginalRevision(revisions)) return;
    revisions = [makeOriginalRevision({ id: uid(), createdAt: taskCreatedIso || new Date().toISOString() }), ...revisions];
  }

  /** El proyecto al que ya se convirtió esta oferta, si sigue entre los proyectos activos. */
  function convertedProject() {
    return convertedProjectId ? projects.find((p) => p.id === convertedProjectId) || null : null;
  }

  /** El botón de convertir (o de ir al proyecto ya creado) de la cabecera del histórico; "" si el modal no recibió `onConvertOffer`. */
  function convertButtonHtml() {
    if (!onConvertOffer) return "";
    if (convertedProject()) {
      return onOpenProject ? `<button type="button" class="btn btn--ghost btn--sm" id="t-open-project">📁 Abrir proyecto</button>` : "";
    }
    return `<button type="button" class="btn btn--primary btn--sm" id="t-convert" title="Crear un proyecto con los datos de esta oferta">${convertedProjectId ? "Convertir de nuevo" : "✅ Convertir en proyecto"}</button>`;
  }

  /** La línea de debajo del histórico que dice a qué proyecto se convirtió, y cuándo. */
  function convertedNoteHtml() {
    if (!convertedProjectId) return "";
    const project = convertedProject();
    const when = formatRevisionDate(convertedAtIso);
    const what = project
      ? `Convertida en el proyecto «${escapeHtml(project.name)}»`
      : "Se convirtió en un proyecto que ahora no está activo (archivado o eliminado)";
    return `<p class="field__hint" style="margin:8px 0 0;">${what}${when ? ` el ${when}` : ""}.</p>`;
  }

  /**
   * «Convertir en proyecto»: cierra este modal y abre la ventana de
   * conversión (la abre `onConvertOffer`, que la carga de Firestore ya
   * guardada — por eso, si hay cambios sin guardar, se guardan ANTES: la
   * conversión leería una oferta desactualizada, y al volver aquí el modal
   * antiguo pisaría con su copia lo que la conversión cambia en la oferta).
   */
  async function startConversion() {
    if (dirty) {
      if (!confirm("Se guardarán los cambios de la oferta antes de convertirla en proyecto. ¿Continuar?")) return;
      await handleAccept(() => onConvertOffer(taskId));
      return;
    }
    close();
    onConvertOffer(taskId);
  }

  function openConvertedProject() {
    if (dirty && !confirm("Tienes cambios sin guardar. ¿Descartarlos?")) return;
    const id = convertedProjectId;
    close();
    onOpenProject(id);
  }

  /**
   * v58: al completar una oferta con el círculo de la cabecera, su sección
   * pasa a «Entregadas»; al reabrirla estando en «Entregadas», vuelve a
   * «Nuevas» —o a «Revisiones» si ya tuvo alguna revisión—. La regla
   * (también para una oferta ya convertida en proyecto, que se queda en
   * «Cerradas») es offerSectionOnCompletionChange, offers.js; aquí solo se
   * aplica al formulario y se repinta el desplegable de sección, para que
   * se vea el cambio antes de guardar. Si el usuario cambia después la
   * sección a mano, manda lo que elija.
   */
  function syncOfferSectionWithCompletion() {
    const offers = offersProject();
    if (!offers) return;
    const current = draft.sectionByProject[offers.id] || null;
    const target = offerSectionOnCompletionChange(offers, {
      isComplete: draft.isComplete,
      isConverted: !!convertedProjectId,
      currentSectionId: current,
      revised: isOfferRevised(revisions),
    });
    if (!target || target === current) return;
    draft.sectionByProject = { ...draft.sectionByProject, [offers.id]: target };
    renderProjectRows();
  }

  /**
   * "Nueva versión": la oferta vuelve a quedar sin completar, pasa a la
   * sección Revisiones, sube de versión (A1 → A2) y se apunta una fila
   * nueva en el histórico para escribir qué cambia y por qué. Todo sobre el
   * formulario — se guarda al pulsar "Aceptar", como cualquier otro cambio.
   */
  function startNewVersion() {
    const offers = offersProject();
    if (!offers) return;
    const versionField = findOfferVersionField(offers);
    const lastRevisionVersion = revisions.length ? revisions[revisions.length - 1].version : "";
    const current = (versionField && draft.customFields[versionField.id]) || lastRevisionVersion;
    const next = nextOfferVersion(current);

    draft.isComplete = false;
    const completeBtn = overlay.querySelector("#t-complete");
    completeBtn.classList.remove("is-checked");
    completeBtn.textContent = "";
    updateScheduleWarning(); // v78: la tarea vuelve a estar abierta

    const revisionsSection = findOffersSection(offers, "revisiones");
    if (revisionsSection) {
      draft.sectionByProject = { ...draft.sectionByProject, [offers.id]: revisionsSection.id };
    } else {
      showToast('Ofertas no tiene ninguna sección "Revisiones": la oferta se queda donde estaba.', "error");
    }
    if (versionField) draft.customFields = { ...draft.customFields, [versionField.id]: next };

    const row = { id: uid(), version: next, changes: "", createdAt: new Date().toISOString() };
    revisions = [...revisions, row];
    newRevisionIds.add(row.id);
    markDirty();

    renderProjectRows();
    renderCustomFields();
    renderRevisions();
    const changesBox = overlay.querySelector(`[data-rev-changes="${row.id}"]`);
    if (changesBox) {
      changesBox.focus();
      if (typeof changesBox.scrollIntoView === "function") changesBox.scrollIntoView({ block: "nearest" });
    }
  }

  // --------------------------------------------------------------------
  /**
   * v78: aviso bajo la fecha límite si cae en fin de semana, festivo o en
   * vacaciones/ausencia de algún responsable, con el botón que la mueve al
   * siguiente día laborable PARA TODOS ellos. Sin fecha o con la tarea
   * completada, no hay nada que avisar.
   */
  function updateScheduleWarning() {
    const box = overlay.querySelector("#t-due-warn");
    if (!box) return;
    const due = draft.dueDate ? dateKey(draft.dueDate) : null;
    const cfg = getWorkCalendar();
    const day = due && !draft.isComplete ? describeDay(due, cfg, draft.assigneeIds) : null;
    if (!day || day.ok) { box.hidden = true; box.innerHTML = ""; return; }

    const nameOf = (uid) => { const m = (teamMembers || []).find((x) => x.uid === uid); return m ? m.name || "Sin nombre" : "un responsable"; };
    const listNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}` : names[0]);
    const parts = [];
    if (day.holiday) parts.push(`en festivo (${day.holiday.name})`);
    if (day.weekend) parts.push("en fin de semana");
    const vac = day.absences.filter((a) => a.type === "vacaciones").map((a) => nameOf(a.userId));
    const aus = day.absences.filter((a) => a.type !== "vacaciones").map((a) => nameOf(a.userId));
    if (vac.length) parts.push(`durante las vacaciones de ${listNames(vac)}`);
    if (aus.length) parts.push(`durante la ausencia de ${listNames(aus)}`);

    const next = nextWorkingDay(due, cfg, draft.assigneeIds);
    box.innerHTML = `
      <span class="sched-warn__text">⚠️ Cae ${escapeHtml(parts.join(" y "))}.</span>
      ${next ? `<button type="button" class="btn btn--ghost btn--sm sched-warn__btn" id="t-due-next">Mover al siguiente día laborable (${formatDayMonth(next)})</button>` : ""}`;
    box.hidden = false;
    const btn = box.querySelector("#t-due-next");
    if (btn) btn.addEventListener("click", () => {
      draft.dueDate = dateKey(next);
      const input = overlay.querySelector("#t-due");
      input.value = draft.dueDate;
      markDirty();
      updateScheduleWarning();
      input.focus();
    });
  }

  // ==========================================================================
  // v84 — Flujo de etapas (Diseño › Compra/Pedido › Recepción/Fab.). Todo sobre el borrador; se guarda con «Aceptar».
  // La lógica (qué etapa está activa, qué campos principales refleja, relevos) es pura: js/workflow-stages.js.
  // ==========================================================================
  function wfEligible() { return draft.projectIds.length > 0 && !offersProject(); }
  /** ¿Hay una etapa activa que gobierne responsable y fechas de la tarea? */
  function wfActive() { return !!(draft.workflow && wfEligible() && currentStageKey(draft.workflow)); }
  function wfMembers() {
    return [...(teamMembers || [])].filter((m) => m && m.uid && (!m.isImported && !m.deleted)).sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  }

  function wfRefreshAssigneeChips() {
    overlay.querySelectorAll("#t-assignees .chip").forEach((c) => c.classList.toggle("is-selected", draft.assigneeIds.includes(c.dataset.uid)));
    refreshPeopleGroupCounts(overlay.querySelector("#t-assignees")); // v97: «elegidas/total» de cada departamento
  }

  /** Copia la etapa activa a los campos principales (responsable, inicio, fin) y a sus controles. */
  function wfPullActive() {
    const a = activeFieldsFor(draft.workflow);
    if (!a) return;
    if (a.assigneeIds) { draft.assigneeIds = a.assigneeIds; wfRefreshAssigneeChips(); }
    if (a.startDate) { draft.startDate = a.startDate; const f = overlay.querySelector("#t-start"); if (f) f.value = toDateInputValue(a.startDate); }
    if (a.dueDate) { draft.dueDate = a.dueDate; const f = overlay.querySelector("#t-due"); if (f) f.value = toDateInputValue(a.dueDate); }
    updateScheduleWarning();
  }

  /** Una etapa activa recién habilitada, sin responsable ni fechas, hereda los de la tarea (tareas anteriores a la v84). */
  function wfSeedActiveFromMain() {
    const cur = currentStageKey(draft.workflow);
    if (!cur) return;
    const s = draft.workflow[cur];
    if (s.assigneeId || s.startDate || s.dueDate) return;
    draft.workflow = updateStage(draft.workflow, cur, { assigneeId: draft.assigneeIds[0] || null, startDate: draft.startDate, dueDate: draft.dueDate });
  }

  /** Cambia el flujo del borrador y deja la tarea coherente con su etapa activa. */
  function wfCommit(next) {
    draft.workflow = next;
    wfSeedActiveFromMain();
    wfPullActive();
    markDirty();
    renderWorkflow();
  }

  /** El relevo/devolución del círculo principal: nuevo flujo + si la tarea queda completada. */
  function wfApply(next, complete) {
    draft.workflow = next;
    draft.isComplete = complete;
    const btn = overlay.querySelector("#t-complete");
    if (btn) { btn.classList.toggle("is-checked", complete); btn.textContent = complete ? "✓" : ""; }
    wfPullActive();
    markDirty();
    updateScheduleWarning();
    renderWorkflow();
  }

  /** Lo que se edita en los campos principales (responsable/fechas) pasa también a la etapa activa. */
  function wfPushMainToStage(patch) {
    if (!wfActive()) return;
    draft.workflow = updateStage(draft.workflow, currentStageKey(draft.workflow), patch);
    renderWorkflow();
  }

  /**
   * v86 · Sub-fila «Datos de la compra» DENTRO de la etapa Compra/Pedido (solo existe mientras esa etapa está marcada):
   * Proveedor (con las sugerencias de los ya usados), Nº de pedido y Código Proveedor, en una rejilla 1.2fr 1fr 1fr que
   * pasa a una columna en pantallas estrechas (css/07-modals.css, .wf-row__trace).
   */
  function traceRowHtml(stage) {
    const t = purchaseTrace({ purchase: stage });
    const cell = (f, cls, placeholder) => `
        <label class="wf-trace__cell wf-trace__cell--${cls}"><span class="wf-trace__label">${escapeHtml(PURCHASE_TRACE_LABELS[f])}</span><input class="field__input" type="text" maxlength="${PURCHASE_TRACE_MAX[f]}" autocomplete="off" data-wf-trace="${f}" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(t[f])}"></label>`;
    return `<div class="wf-row__trace" data-wf-trace-row>${cell("supplier", "supplier", "Proveedor")}${cell("orderNumber", "order", "Nuestro nº de pedido")}${cell("supplierCode", "code", "Ref. del proveedor")}
          </div>`;
  }

  function renderWorkflow() {
    const box = overlay.querySelector("#t-workflow");
    if (!box) return;
    wfSuggestHandles.forEach((h) => h.destroy()); // v86: el repintado de abajo crea campos nuevos
    wfSuggestHandles = [];
    if (!wfEligible()) { box.hidden = true; box.innerHTML = ""; return; }
    if (isNew && !draft.workflow && !wfDefaulted) { draft.workflow = defaultWorkflow(); wfDefaulted = true; } // tarea nueva: las 3 etapas marcadas
    box.hidden = false;
    const wf = draft.workflow || workflowFromEnabled([]);
    const members = wfMembers();
    const STATE_TEXT = { done: "✓ Completada", current: "En curso", pending: "Pendiente" };
    const rows = STAGE_KEYS.filter((k) => wf[k].enabled).map((k) => {
      const st = stageStatus(wf, k);
      const s = wf[k];
      const known = members.some((m) => m.uid === s.assigneeId);
      const extra = s.assigneeId && !known ? `<option value="${escapeHtml(s.assigneeId)}" selected>${escapeHtml(((teamMembers || []).find((m) => m.uid === s.assigneeId) || {}).name || "Responsable")}</option>` : "";
      // v85: cada etapa en TRES sub-filas que nunca desbordan la tarjeta gris (ver .wf-row en css/07-modals.css):
      //   1) cabecera: punto + nombre · estado a la derecha (+ «Reabrir» si está completada)
      //   2) controles: responsable + inicio + fin, en una rejilla de 3 columnas (1fr 1fr en pantallas estrechas)
      //   3) nota de relevo, a todo el ancho
      return `
        <div class="wf-row wf-row--${st}" data-stage="${k}">
          <div class="wf-row__head">
            <span class="wf-row__name"><span class="wf-dot wf-dot--${k}"></span>${escapeHtml(STAGE_SHORT[k])}</span>
            <span class="wf-row__state wf-state--${st}">${STATE_TEXT[st]}</span>
            ${st === "done" ? `<button type="button" class="btn btn--ghost btn--sm wf-row__reopen" data-wf-reopen="${k}" title="Desmarcar esta etapa y las posteriores">Reabrir</button>` : ""}
          </div>
          <div class="wf-row__controls">
            <select class="field__select wf-row__who" data-wf-who="${k}" aria-label="Responsable de ${escapeHtml(STAGE_LABELS[k])}">
              <option value="">Sin responsable</option>
              ${memberOptionsHtml(members, s.assigneeId)}${extra}
            </select>
            <input class="field__input wf-row__date" type="date" data-wf-start="${k}" value="${toDateInputValue(s.startDate)}" aria-label="Inicio de ${escapeHtml(STAGE_SHORT[k])}" title="Inicio">
            <input class="field__input wf-row__date" type="date" data-wf-due="${k}" value="${toDateInputValue(s.dueDate)}" aria-label="Fin de ${escapeHtml(STAGE_SHORT[k])}" title="Fin">
          </div>
          ${k === "purchase" ? traceRowHtml(s) : ""}
          <input class="field__input wf-row__note" type="text" maxlength="500" data-wf-note="${k}" placeholder="Nota de relevo (opcional)" value="${escapeHtml(s.note || "")}">
        </div>`;
    }).join("");
    box.innerHTML = `
      <span class="field__label">Flujo de Etapas (Diseño &gt; Compra &gt; Recepción/Fab.)</span>
      <div class="wf-checks">
        ${STAGE_KEYS.map((k) => `<label class="wf-check wf-check--${k}"><input type="checkbox" data-wf-enable="${k}"${wf[k].enabled ? " checked" : ""}> ${escapeHtml(STAGE_LABELS[k])}</label>`).join("")}
      </div>
      ${rows ? `<div class="wf-rows">${rows}</div>` : `<p class="field__hint" style="margin:0;">Sin etapas: la tarea se completa de una vez. Marca las que necesite (p. ej. solo Diseño para dibujar un plano).</p>`}
      ${canReturnToPreviousStage(wf) ? `<button type="button" class="btn btn--ghost btn--sm wf-return" id="wf-return">↩ Devolver a etapa anterior</button>` : ""}`;

    box.querySelectorAll("[data-wf-enable]").forEach((cb) => cb.addEventListener("change", () => {
      wfCommit(setStageEnabled(draft.workflow || workflowFromEnabled([]), cb.dataset.wfEnable, cb.checked));
    }));
    box.querySelectorAll("[data-wf-who]").forEach((sel) => sel.addEventListener("change", () => wfCommit(updateStage(draft.workflow, sel.dataset.wfWho, { assigneeId: sel.value || null }))));
    box.querySelectorAll("[data-wf-start]").forEach((inp) => inp.addEventListener("change", () => wfCommit(updateStage(draft.workflow, inp.dataset.wfStart, { startDate: inp.value || null }))));
    box.querySelectorAll("[data-wf-due]").forEach((inp) => inp.addEventListener("change", () => wfCommit(updateStage(draft.workflow, inp.dataset.wfDue, { dueDate: inp.value || null }))));
    box.querySelectorAll("[data-wf-note]").forEach((inp) => inp.addEventListener("input", () => {
      draft.workflow = updateStage(draft.workflow, inp.dataset.wfNote, { note: inp.value });
      markDirty();
    }));
    // v86: Proveedor / Nº de pedido / Código Proveedor. Se guardan en el borrador al teclear (sin repintar: el foco no se
    // pierde); «change» vuelve a leer el valor porque el desplegable de sugerencias lo ajusta («juan  perez» → «Juan Pérez»).
    box.querySelectorAll("[data-wf-trace]").forEach((inp) => {
      if (inp.dataset.wfTrace === "supplier") wfSuggestHandles.push(attachSupplierSuggest(inp));
      const save = () => {
        if (!draft.workflow) return;
        draft.workflow = updateStage(draft.workflow, "purchase", { [inp.dataset.wfTrace]: inp.value });
        markDirty();
      };
      inp.addEventListener("input", save);
      inp.addEventListener("change", save);
    });
    box.querySelectorAll("[data-wf-reopen]").forEach((btn) => btn.addEventListener("click", () => {
      const next = reopenStage(draft.workflow, btn.dataset.wfReopen);
      if (next) wfApply(next, false);
    }));
    const ret = box.querySelector("#wf-return");
    if (ret) ret.addEventListener("click", () => {
      const r = reopenLastStage(draft.workflow);
      if (r) wfApply(r.workflow, false);
    });
  }

  function wireStaticListeners() {
    overlay.querySelector("#t-close").addEventListener("click", attemptClose);
    overlay.querySelector("#t-cancel").addEventListener("click", attemptClose);

    const completeBtn = overlay.querySelector("#t-complete");
    completeBtn.addEventListener("click", async () => {
      // v84: con etapas, el círculo hace el relevo a la siguiente (o completa la última, o devuelve la última hecha);
      // todo sobre el borrador, se guarda con «Aceptar». Sin etapas, como siempre.
      const offers = offersProject();
      const plan = draft.workflow && draft.projectIds.length && !offers
        ? planTaskCheck({ projectId: draft.projectIds[0], extraProjectIds: draft.projectIds.slice(1), workflow: draft.workflow, isComplete: draft.isComplete }, null)
        : { kind: "legacy" };
      if (plan.kind !== "legacy") {
        if (plan.kind === "reopen") {
          const r = reopenLastStage(draft.workflow);
          if (r) wfApply(r.workflow, false);
        } else if (plan.kind === "finish") {
          const r = completeCurrentStage(draft.workflow, { userId: currentUserProfile && currentUserProfile.uid });
          if (r) wfApply(r.workflow, true);
        } else {
          const handoff = await openStageHandoffDialog({
            workflow: draft.workflow, from: plan.from, to: plan.to, taskTitle: draft.title, teamMembers,
            projectName: (projects.find((p) => p.id === draft.projectIds[0]) || {}).name || null,
          });
          if (!handoff) return;
          const r = completeCurrentStage(draft.workflow, { userId: currentUserProfile && currentUserProfile.uid, handoff });
          if (r) wfApply(r.workflow, false);
        }
        return;
      }
      draft.isComplete = !draft.isComplete;
      completeBtn.classList.toggle("is-checked", draft.isComplete);
      completeBtn.textContent = draft.isComplete ? "✓" : "";
      syncOfferSectionWithCompletion();
      markDirty();
      updateScheduleWarning();
    });

    const titleInput = overlay.querySelector("#t-title");
    // v80: textarea que crece con el título; Enter sale del campo; pegar quita los saltos de línea.
    if (titleField) titleField.destroy();
    titleField = wireTitleField(titleInput, {
      onInput: (value) => { draft.title = value; markDirty(); renderTitlePreview(); },
      onBold: () => toggleTitleBold(),
    });
    // Ya en pantalla (el ancho real solo se conoce ahora) y cuando acaban de cargar las fuentes.
    requestAnimationFrame(() => titleField && titleField.resize());
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => titleField && titleField.resize()).catch(() => {});
    const titleBoldBtn = overlay.querySelector("#t-title-bold");
    // mousedown (no click) + preventDefault: así el foco nunca sale del
    // campo de título al pulsar este botón, y la selección de texto que
    // tuviera hecha sigue intacta cuando toggleTitleBold() la lee.
    titleBoldBtn.addEventListener("mousedown", (e) => e.preventDefault());
    titleBoldBtn.addEventListener("click", () => toggleTitleBold());

    overlay.querySelector("#t-add-project").addEventListener("click", (e) => openAddProjectPopover(e.currentTarget));

    overlay.querySelector("#t-start").addEventListener("change", (e) => { draft.startDate = e.target.value || null; markDirty(); wfPushMainToStage({ startDate: draft.startDate }); });
    overlay.querySelector("#t-due").addEventListener("change", (e) => { draft.dueDate = e.target.value || null; markDirty(); updateScheduleWarning(); wfPushMainToStage({ dueDate: draft.dueDate }); });

    const milestoneBtn = overlay.querySelector("#t-milestone");
    milestoneBtn.addEventListener("click", () => {
      draft.isMilestone = !draft.isMilestone;
      milestoneBtn.classList.toggle("is-selected", draft.isMilestone);
      milestoneBtn.textContent = `🚩 ${draft.isMilestone ? "Marcada como hito" : "Marcar como hito"}`;
      markDirty();
    });

    overlay.querySelectorAll("#t-priority .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        draft.priority = chip.dataset.priority;
        overlay.querySelectorAll("#t-priority .chip").forEach((c) => c.classList.toggle("is-selected", c === chip));
        markDirty();
      });
    });

    const assigneesBox = overlay.querySelector("#t-assignees");
    if (assigneesBox) {
      wirePeopleGroups(assigneesBox, peopleOpenState);
      assigneesBox.querySelectorAll(".chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const u = chip.dataset.uid;
          const set = new Set(draft.assigneeIds);
          // v84: con una etapa activa, el responsable de la tarea ES el de esa etapa: un solo responsable a la vez.
          if (wfActive()) {
            const only = set.has(u) && set.size === 1;
            draft.assigneeIds = only ? [] : [u];
            wfRefreshAssigneeChips();
            markDirty();
            updateScheduleWarning();
            wfPushMainToStage({ assigneeId: draft.assigneeIds[0] || null });
            return;
          }
          set.has(u) ? set.delete(u) : set.add(u);
          draft.assigneeIds = [...set];
          chip.classList.toggle("is-selected", set.has(u));
          refreshPeopleGroupCounts(assigneesBox);
          markDirty();
          updateScheduleWarning();
        });
      });
    }

    overlay.querySelector("#t-manage-tags").addEventListener("click", () => {
      manageOpen = !manageOpen;
      editingTagId = null;
      renderTagManager();
      if (manageOpen && !tagUsage) refreshTagUsage();
    });

    const tagInput = overlay.querySelector("#t-new-tag");
    tagInput.addEventListener("input", () => renderTagSuggestions(tagInput.value));
    tagInput.addEventListener("focus", () => renderTagSuggestions(tagInput.value));
    tagInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const val = tagInput.value.trim();
        if (!val) return;
        const exact = (tagsRegistry || []).find((t) => t.name.toLowerCase() === val.toLowerCase());
        commitTag(exact ? exact.name : val, exact ? exact.color : lastPickedTagColor);
      } else if (e.key === "Escape") {
        overlay.querySelector("#t-tag-suggest").innerHTML = "";
      }
    });

    overlay.querySelector("#t-new-subtask").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const val = e.target.value.trim();
        if (val) { draft.subtasks.push({ id: uid(), title: val, done: false }); renderSubtasks(); markDirty(); e.target.value = ""; }
      }
    });

    overlay.querySelector("#t-add-link").addEventListener("click", handleAddLink);
    overlay.querySelector("#t-link-url").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleAddLink(); }
    });

    overlay.querySelector("#t-accept").addEventListener("click", () => handleAccept());

    overlay.querySelector(".modal__body").addEventListener("click", (e) => {
      if (!e.target.closest(".tag-picker")) {
        const box = overlay.querySelector("#t-tag-suggest");
        if (box) box.innerHTML = "";
      }
    });

    const sendBtn = overlay.querySelector("#t-send-comment");
    if (sendBtn) {
      sendBtn.addEventListener("click", sendComment);
      overlay.querySelector("#t-new-comment").addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) sendComment();
      });
    }
  }

  function tagColor(name) {
    const found = (tagsRegistry || []).find((t) => t.name.toLowerCase() === name.toLowerCase());
    return found ? found.color : lastPickedTagColor;
  }

  function renderTagChips() {
    const box = overlay.querySelector("#t-tags");
    box.innerHTML = draft.tags
      .map((tag) => {
        const color = tagColor(tag);
        return `<span class="tag-pill" data-tag="${escapeHtml(tag)}" style="background:${color};color:${textColorFor(color)};">${escapeHtml(tag)} <span data-remove-tag="${escapeHtml(tag)}" style="cursor:pointer;">✕</span></span>`;
      })
      .join("");
    box.querySelectorAll("[data-remove-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        draft.tags = draft.tags.filter((t) => t !== btn.dataset.removeTag);
        renderTagChips();
        markDirty();
      });
    });
  }

  function renderTagSuggestions(text) {
    const box = overlay.querySelector("#t-tag-suggest");
    const query = text.trim().toLowerCase();
    if (!query) { box.innerHTML = ""; return; }

    const matches = (tagsRegistry || []).filter(
      (t) => t.name.toLowerCase().includes(query) && !draft.tags.some((d) => d.toLowerCase() === t.name.toLowerCase())
    ).slice(0, 6);
    const exact = (tagsRegistry || []).some((t) => t.name.toLowerCase() === query);

    let html = matches
      .map((t) => `<button type="button" class="tag-suggest__item" data-pick="${escapeHtml(t.name)}"><span class="tag-suggest__dot" style="background:${t.color}"></span>${escapeHtml(t.name)}</button>`)
      .join("");

    if (!exact) {
      html += `
        <div style="padding:8px;">
          <button type="button" class="tag-suggest__item" id="tag-create-new" style="font-weight:600;"><span class="tag-suggest__dot" style="background:${lastPickedTagColor}"></span>Crear «${escapeHtml(text.trim())}»</button>
          <div class="tag-color-row" id="tag-color-row">
            ${TAG_COLOR_PALETTE.map((c) => `<span class="tag-color-swatch${c === lastPickedTagColor ? " is-selected" : ""}" data-color="${c}" style="background:${c};"></span>`).join("")}
          </div>
        </div>`;
    }

    box.innerHTML = html ? `<div class="tag-suggest">${html}</div>` : "";

    box.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const match = matches.find((t) => t.name === btn.dataset.pick);
        commitTag(match.name, match.color);
      });
    });
    const createBtn = box.querySelector("#tag-create-new");
    if (createBtn) {
      createBtn.addEventListener("click", () => commitTag(text.trim(), lastPickedTagColor));
    }
    box.querySelectorAll(".tag-color-swatch").forEach((sw) => {
      sw.addEventListener("click", (e) => {
        e.stopPropagation();
        lastPickedTagColor = sw.dataset.color;
        box.querySelectorAll(".tag-color-swatch").forEach((s) => s.classList.toggle("is-selected", s === sw));
        const icon = box.querySelector("#tag-create-new .tag-suggest__dot");
        if (icon) icon.style.background = lastPickedTagColor;
      });
    });
  }

  function commitTag(name, color) {
    if (!draft.tags.some((t) => t.toLowerCase() === name.toLowerCase())) {
      draft.tags.push(name);
      markDirty();
    }
    lastPickedTagColor = color;
    holdTagId(tagKey(name)); // v93: hasta que se guarde la tarea, esta etiqueta no está en ninguna y no debe purgarse como huérfana
    upsertTag({ name, color });
    renderTagChips();
    const input = overlay.querySelector("#t-new-tag");
    input.value = "";
    overlay.querySelector("#t-tag-suggest").innerHTML = "";
    input.focus();
  }

  // --- v93: gestionar etiquetas (✏️ corregir / fusionar · 🗑️ eliminar), con cuántas tareas usa cada una ---------------------------
  let manageOpen = false;
  let tagUsage = null; // { [idDeEtiqueta]: nº de tareas } — se calcula con TODAS las tareas activas al abrir el panel
  let editingTagId = null;
  let editColor = null;
  let manageBusy = false;

  async function refreshTagUsage() {
    try {
      const tasks = await loadTasksForTags();
      tagUsage = countTagUsageMap(tagsRegistry || [], tasks);
    } catch (e) {
      console.warn("etiquetas: no se pudo contar el uso", e);
      tagUsage = tagUsage || {};
    }
    if (manageOpen) renderTagManager();
  }

  function usageLabel(id) {
    if (!tagUsage) return "…";
    const n = tagUsage[id];
    return n === undefined ? "?" : String(n);
  }

  function renderTagManager() {
    const box = overlay.querySelector("#t-tag-manage");
    const btn = overlay.querySelector("#t-manage-tags");
    if (!box || !btn) return;
    btn.setAttribute("aria-expanded", String(manageOpen));
    box.hidden = !manageOpen;
    if (!manageOpen) { box.innerHTML = ""; return; }
    const list = [...(tagsRegistry || [])].sort((a, b) => (a.name || "").localeCompare(b.name || "", "es", { sensitivity: "base" }));
    if (!list.length) { box.innerHTML = `<p class="tag-manage__empty">Todavía no hay etiquetas.</p>`; return; }
    box.innerHTML = list.map((t) => {
      if (t.id === editingTagId) {
        const color = editColor || t.color;
        return `
        <div class="tag-manage__row is-editing" data-tag-id="${escapeHtml(t.id)}">
          <input class="field__input tag-manage__input" value="${escapeHtml(t.name)}" maxlength="40" aria-label="Nuevo nombre de la etiqueta">
          <div class="tag-color-row tag-manage__colors">${TAG_COLOR_PALETTE.map((c) => `<span class="tag-color-swatch${c === color ? " is-selected" : ""}" data-color="${c}" style="background:${c};"></span>`).join("")}</div>
          <div class="tag-manage__hint" data-hint></div>
          <div class="tag-manage__actions">
            <button type="button" class="btn btn--primary btn--sm" data-save>Corregir en todo Chusy</button>
            <button type="button" class="btn btn--ghost btn--sm" data-cancel>Cancelar</button>
          </div>
        </div>`;
      }
      return `
        <div class="tag-manage__row" data-tag-id="${escapeHtml(t.id)}">
          <span class="tag-suggest__dot" style="background:${t.color}"></span>
          <span class="tag-manage__name">${escapeHtml(t.name)}</span>
          <span class="tag-manage__count" title="Tareas que la usan">(${usageLabel(t.id)})</span>
          <button type="button" class="tag-manage__btn" data-edit title="Corregir el nombre o el color en todas las tareas (si ya existe otra con ese nombre, se fusionan)" aria-label="Editar etiqueta ${escapeHtml(t.name)}">✏️</button>
          <button type="button" class="tag-manage__btn" data-del title="Eliminar la etiqueta de todas las tareas" aria-label="Eliminar etiqueta ${escapeHtml(t.name)}">🗑️</button>
        </div>`;
    }).join("");

    box.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
      editingTagId = b.closest("[data-tag-id]").dataset.tagId;
      editColor = null;
      renderTagManager();
      const input = box.querySelector(".tag-manage__input");
      if (input) { input.focus(); input.select(); }
    }));
    box.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => deleteTagFromManager(b.closest("[data-tag-id]").dataset.tagId)));
    const editRow = box.querySelector(".tag-manage__row.is-editing");
    if (editRow) {
      const input = editRow.querySelector(".tag-manage__input");
      const hint = editRow.querySelector("[data-hint]");
      const src = (tagsRegistry || []).find((t) => t.id === editingTagId);
      const updateHint = () => {
        const key = tagKey(input.value);
        const other = (tagsRegistry || []).find((t) => t.id !== editingTagId && tagKey(t.id) === key);
        hint.textContent = other ? `Ya existe «${other.name}»: las dos etiquetas se fusionarán en una.` : "";
        hint.hidden = !other;
      };
      input.addEventListener("input", updateHint);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); saveTagEdit(input.value); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); editingTagId = null; renderTagManager(); }
      });
      editRow.querySelectorAll(".tag-color-swatch").forEach((sw) => sw.addEventListener("click", () => {
        editColor = sw.dataset.color;
        editRow.querySelectorAll(".tag-color-swatch").forEach((x) => x.classList.toggle("is-selected", x === sw));
      }));
      editRow.querySelector("[data-save]").addEventListener("click", () => saveTagEdit(input.value));
      editRow.querySelector("[data-cancel]").addEventListener("click", () => { editingTagId = null; renderTagManager(); });
      updateHint();
      if (!src) { editingTagId = null; renderTagManager(); }
    }
  }

  /** El borrador de esta ventana sigue la corrección: la etiqueta cambia de nombre (o desaparece) también en lo que se está editando. */
  function applyTagChangeToDraft(sourceId, newName) {
    const next = [];
    draft.tags.forEach((entry) => {
      const value = tagEntryMatches(entry, sourceId) ? newName : entry;
      if (value && !next.some((x) => tagKey(x) === tagKey(value))) next.push(value);
    });
    draft.tags = next;
    renderTagChips();
  }

  async function saveTagEdit(rawName) {
    if (manageBusy) return;
    const id = editingTagId;
    const source = (tagsRegistry || []).find((t) => t.id === id);
    if (!source) return;
    manageBusy = true;
    try {
      const plan = planTagRename(tagsRegistry || [], id, rawName, { newColor: editColor, tasks: [] });
      if (plan.mode === "noop") { editingTagId = null; return; }
      if (plan.mode === "merge" && !confirm(`Ya existe la etiqueta «${plan.targetName}». Se fusionarán: todas las tareas con «${source.name}» pasarán a llevar «${plan.targetName}» y «${source.name}» se borrará. ¿Continuar?`)) return;
      const done = await renameOrMergeTagEverywhere(id, rawName, { newColor: editColor });
      // Registro local de la ventana (la lista de etiquetas con la que se abrió no se actualiza sola).
      const rest = (tagsRegistry || []).filter((t) => t.id !== id && t.id !== done.targetId);
      tagsRegistry = [...rest, { id: done.targetId, name: done.targetName, color: done.color }];
      applyTagChangeToDraft(id, done.targetName);
      editingTagId = null;
      const n = done.taskRewrites.length;
      showToast(done.mode === "merge" ? `Etiquetas fusionadas en «${done.targetName}» (${n} ${n === 1 ? "tarea" : "tareas"}).` : `Etiqueta corregida en ${n} ${n === 1 ? "tarea" : "tareas"}.`, "success");
    } catch (e) {
      console.error("etiquetas:", e);
      showToast(e && e.message ? e.message : "No se pudo corregir la etiqueta.", "error");
    } finally {
      manageBusy = false;
      renderTagManager();
      setTimeout(refreshTagUsage, 1200); // deja que lleguen los cambios de las tareas antes de volver a contar
    }
  }

  async function deleteTagFromManager(id) {
    if (manageBusy) return;
    const tag = (tagsRegistry || []).find((t) => t.id === id);
    if (!tag) return;
    const n = tagUsage && tagUsage[id] !== undefined ? tagUsage[id] : null;
    const where = n === null ? "de todas las tareas donde esté" : `de ${n} ${n === 1 ? "tarea" : "tareas"}`;
    if (!confirm(`Se quitará «${tag.name}» ${where} y se borrará la etiqueta. ¿Continuar?`)) return;
    manageBusy = true;
    try {
      const done = await deleteTagEverywhere(id);
      tagsRegistry = (tagsRegistry || []).filter((t) => t.id !== id);
      applyTagChangeToDraft(id, null);
      const k = done.taskRewrites.length;
      showToast(`Etiqueta «${tag.name}» eliminada (${k} ${k === 1 ? "tarea" : "tareas"}).`, "success");
    } catch (e) {
      console.error("etiquetas:", e);
      showToast("No se pudo eliminar la etiqueta.", "error");
    } finally {
      manageBusy = false;
      renderTagManager();
      setTimeout(refreshTagUsage, 1200);
    }
  }

  function renderSubtasks() {
    const list = overlay.querySelector("#t-subtasks");
    if (!draft.subtasks.length) {
      list.innerHTML = `<p style="color:var(--color-text-faint);font-size:12.5px;">Sin subtareas todavía.</p>`;
      return;
    }
    list.innerHTML = draft.subtasks
      .map((s) => `
      <div class="subtask-row">
        <button class="subtask-row__check${s.done ? " is-checked" : ""}" data-sub="${s.id}">${s.done ? "✓" : ""}</button>
        <span class="subtask-row__text${s.done ? " is-checked" : ""}" style="cursor:default;">${escapeHtml(s.title)}</span>
        <button class="subtask-row__remove" data-remove-sub="${s.id}">✕</button>
      </div>`)
      .join("");
    list.querySelectorAll("[data-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        draft.subtasks = draft.subtasks.map((s) => (s.id === btn.dataset.sub ? { ...s, done: !s.done } : s));
        renderSubtasks();
        markDirty();
      });
    });
    list.querySelectorAll("[data-remove-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        draft.subtasks = draft.subtasks.filter((s) => s.id !== btn.dataset.removeSub);
        renderSubtasks();
        markDirty();
      });
    });
  }

  /** v68: ¿se enseña la sección «Archivos»? Si el almacenamiento está activado, o si la tarea ya tiene archivos de Drive. */
  function showFilesSection() {
    return driveService.isEnabled() || draft.attachments.some(isDriveAttachment);
  }

  function mountFileAttachments() {
    const box = overlay.querySelector("#t-files");
    if (!box) return;
    fileUi = createFileAttachments({
      container: box,
      dropTarget: overlay.querySelector(".modal"),
      pasteTarget: overlay,
      storage: driveService,
      getAttachments: () => draft.attachments,
      addAttachment: (att) => { draft.attachments.push(att); markDirty(); },
      removeAttachment: (id) => { draft.attachments = draft.attachments.filter((a) => a.id !== id); markDirty(); },
      currentUser: currentUserProfile,
      getTaskId: () => taskId || "",
      // v69/v70: la oferta o el proyecto PRINCIPAL (el primero de la lista) decide la carpeta de
      // Drive, por su ID; sin proyecto (tarea personal), «Tareas personales». Se lee en cada
      // subida: si se cambia de proyecto en el modal, los archivos siguientes van a la carpeta del nuevo.
      getOwner: folderOwner,
      // v90: visor 3D y asistente de .ipt/.iam — el proyecto y los adjuntos CAD de sus demás tareas (para emparejar un .ipt/.iam con su STEP)
      getProjectId: () => { const offers = offersProject(); return (offers ? offers.id : draft.projectIds[0]) || ""; },
      getAttachmentsPool: () => (getProjectAttachments ? getProjectAttachments(draft.projectIds, taskId) : []),
      onOwnerFolder, // v75: el id de la carpeta del ID donde quedó cada archivo (→ `driveFolderId`)
      onDirty: markDirty,
    });
  }

  /** Solo los ENLACES: los archivos de Drive los pinta file-attachments.js (v68). */
  function renderAttachments() {
    const list = overlay.querySelector("#t-attachments");
    const links = draft.attachments.filter((a) => !isDriveAttachment(a));
    if (!links.length) { list.innerHTML = ""; return; }
    list.innerHTML = links
      .map((a) => `
      <div class="attachment-row">
        <a href="${escapeHtml(a.url)}" target="_blank" rel="noopener" class="attachment-row__name">🔗 ${escapeHtml(a.name)}</a>
        <button class="attachment-row__remove" data-remove-attach="${a.id}">✕</button>
      </div>`)
      .join("");
    list.querySelectorAll("[data-remove-attach]").forEach((btn) => {
      btn.addEventListener("click", () => {
        draft.attachments = draft.attachments.filter((a) => a.id !== btn.dataset.removeAttach);
        renderAttachments();
        markDirty();
      });
    });
  }

  function handleAddLink() {
    const nameInput = overlay.querySelector("#t-link-name");
    const urlInput = overlay.querySelector("#t-link-url");
    let url = urlInput.value.trim();
    if (!url) { urlInput.focus(); return; }
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const name = nameInput.value.trim() || url.replace(/^https?:\/\//i, "").split("/")[0];
    draft.attachments.push({ id: uid(), name, url });
    renderAttachments();
    markDirty();
    nameInput.value = "";
    urlInput.value = "";
  }

  function renderComments() {
    const list = overlay.querySelector("#t-comments");
    if (!list) return;
    if (!comments.length) {
      list.innerHTML = `<p style="color:var(--color-text-faint);font-size:12.5px;">Sin comentarios todavía.</p>`;
      return;
    }
    list.innerHTML = comments
      .map((c) => `
      <div class="comment">
        <span class="avatar avatar--sm" style="background:${colorFromString(c.authorId)}">${initials(c.authorName)}</span>
        <div class="comment__body">
          <div class="comment__meta">
            <span class="comment__author">${escapeHtml(c.authorName)}</span>
            <span class="comment__time">${c.createdAt ? formatDateLong(c.createdAt) : "enviando…"}</span>
          </div>
          <p class="comment__text">${escapeHtml(c.text)}</p>
        </div>
      </div>`)
      .join("");
  }

  async function sendComment() {
    const textarea = overlay.querySelector("#t-new-comment");
    const text = textarea.value.trim();
    if (!text) return;
    textarea.value = "";
    await addComment(taskId, { authorId: currentUserProfile.uid, authorName: currentUserProfile.name, text });
  }

  /**
   * El ownerId de una tarea nunca se ELIGE a mano en ningún control —
   * sirve de respaldo de permisos (además de a quién ve "Mis tareas"
   * cuando ya no está entre los responsables, ver subscribeToMyTasks).
   * Desde la v41, para una tarea PERSONAL (sin proyecto) sigue a quien
   * la lleve en cada momento, no es un dato fijo de quién la creó — ver
   * nextPersonalOwnerId() y el historial de esa versión para el porqué:
   * si se la asignas a otra persona, pasa a ser SU tarea personal
   * (puede editarla, completarla y también borrarla, no solo lo
   * primero). Casos:
   *  - Tarea NUEVA: si se crea desde "Mis tareas" (isPersonal), empieza
   *    siendo de quien la crea — salvo que, antes de guardar, ya se
   *    haya reasignado a otra persona en el propio formulario (mismo
   *    cálculo que para una ya existente). Si se crea desde un
   *    proyecto, no lleva ownerId — salvo que ese mismo proyecto se
   *    quite antes de guardar (ver el "if" de más abajo).
   *  - Tarea ya EXISTENTE: si sigue teniendo proyecto, no se toca (el
   *    acceso ya lo da el proyecto). Si no, se recalcula con
   *    nextPersonalOwnerId() a partir de quién la tuviera antes
   *    (`loadedOwnerId`, o quien la esté guardando si nunca tuvo) y de
   *    quién se le vaya a dejar asignada ahora.
   */
  function computeOwnerIdOnSave(primaryProjectId) {
    if (isNew) {
      return isPersonal ? nextPersonalOwnerId(currentUserProfile.uid, draft.assigneeIds) : (primaryProjectId ? null : currentUserProfile.uid);
    }
    if (primaryProjectId) return loadedOwnerId;
    return nextPersonalOwnerId(loadedOwnerId || currentUserProfile.uid, draft.assigneeIds);
  }

  /** Las filas del histórico tal como se guardan en Firestore (v56; desde la v57 también al CREAR una oferta). */
  function revisionsForSave() {
    return revisions.map((r) => ({ id: r.id, version: r.version.trim(), changes: r.changes.trim(), createdAt: r.createdAt }));
  }

  /** `afterSave` (v57, opcional): se ejecuta cuando ya se guardó y el modal se cerró — lo usa «Convertir en proyecto». */
  async function handleAccept(afterSave) {
    const titleInputEl = overlay.querySelector("#t-title");
    // Con el texto plano (marcas de negrita fuera), no con draft.title tal
    // cual: un título que solo tuviera "****" sin nada escrito dentro
    // pasaría la comprobación de "no está vacío" si se mirara la cadena
    // en crudo, aunque en pantalla no se vería ningún texto.
    if (!plainTitleText(draft.title).trim()) { titleInputEl.focus(); return; }
    // v68: con archivos todavía subiéndose, la tarea se guardaría sin ellos.
    if (fileUi && fileUi.isBusy()) {
      showToast("Espera a que terminen de subirse los archivos (o cancélalos) antes de guardar.", "error");
      return;
    }
    // Ofertas (v56): una versión recién creada sin explicar qué cambió no
    // bloquea el guardado, pero se avisa una vez — de eso va el histórico.
    const offers = offersProject();
    if (offers) {
      const unexplained = revisions.filter((r) => newRevisionIds.has(r.id) && !r.changes.trim());
      if (unexplained.length && !confirm("Has creado una versión nueva sin explicar qué ha cambiado. ¿Guardar igualmente?")) {
        const box = overlay.querySelector(`[data-rev-changes="${unexplained[0].id}"]`);
        if (box) box.focus();
        return;
      }
    }
    const acceptBtn = overlay.querySelector("#t-accept");
    acceptBtn.disabled = true;
    acceptBtn.textContent = "Guardando…";
    try {
      // v70: una oferta que ya existía sin ID (o una tarea a la que se acaba de añadir Ofertas)
      // lo recibe al guardar. Las nuevas lo reciben en createTask si no lo pidieron antes.
      if (offers && !isNew && !offerCode) await resolveOfferCode();
      const [primaryId, ...extraIds] = draft.projectIds;
      const extraSections = {};
      extraIds.forEach((pid) => { extraSections[pid] = draft.sectionByProject[pid] || null; });
      // projectIds/sectionByProject son solo la representación interna de
      // este modal (ver cabecera del archivo) — nunca se guardan tal
      // cual en Firestore, así que se excluyen explícitamente del resto
      // de campos del draft en vez de mandarlos con un "...draft" suelto.
      const { projectIds, sectionByProject, workflow: draftWorkflow, ...restDraft } = draft;
      // v84: el flujo de etapas y lo que depende de él (responsable y fechas de la etapa activa, etapas futuras). Una tarea
      // de Ofertas o personal no lleva etapas, y una anterior que no las activó sigue sin campo `workflow`.
      const wfFields = draftWorkflow && primaryId && !offers ? workflowTaskPatch(draftWorkflow) : {};
      const finalAssignees = wfFields.assigneeIds || draft.assigneeIds;
      const activeNow = wfFields.workflow ? currentStageKey(wfFields.workflow) : null;
      const stageLabel = !isNew && activeNow && activeNow !== loadedStage ? STAGE_LABELS[activeNow] : undefined;
      const ownerId = computeOwnerIdOnSave(primaryId || null);

      if (isNew) {
        const newId = await createTask(primaryId || null, {
          ...restDraft,
          ...wfFields,
          sectionId: primaryId ? (draft.sectionByProject[primaryId] || null) : null,
          extraProjectIds: extraIds,
          extraSections,
          ownerId,
          // v57: una oferta nueva nace con su fila A1 «Versión original»
          // (antes el histórico solo se guardaba al EDITAR una oferta).
          ...(offers ? { revisions: revisionsForSave() } : {}),
          ...(offers ? { drawings: drawingsForSave(drawings) } : {}), // v96
          ...(offers && offerCode ? { offerCode } : {}),
          ...(offers && offerCode && offerDriveFolderId ? { driveFolderId: offerDriveFolderId } : {}),
          createdBy: currentUserProfile.uid,
          order: Date.now(),
        });
        if (offers) syncOfferFolderAfterSave(newId);
        onSaved(newId);
        // Tarea nueva: cualquier responsable puesto ya de entrada es
        // "nuevo" (no había nada antes que comparar).
        notifyNewAssignees({
          newAssigneeUids: finalAssignees,
          taskId: newId,
          taskTitle: draft.title,
          projectId: primaryId || null,
          projectName: primaryId ? (projects.find((p) => p.id === primaryId)?.name || null) : null,
          fromUser: currentUserProfile,
          teamMembers,
        }).catch((err) => console.error("notifyNewAssignees:", err));
      } else {
        await updateTask(taskId, {
          ...restDraft,
          ...wfFields,
          projectId: primaryId || null,
          sectionId: primaryId ? (draft.sectionByProject[primaryId] || null) : null,
          extraProjectIds: extraIds,
          extraSections,
          ownerId,
          // Solo si la tarea ES una oferta: una tarea normal no debe ganar
          // un `revisions: []` vacío cada vez que se guarda. Quitar una
          // tarea de Ofertas en este modal tampoco borra su histórico (no
          // se manda, así que Firestore lo deja como estaba).
          ...(offers ? { revisions: revisionsForSave() } : {}),
          ...(offers ? { drawings: drawingsForSave(drawings) } : {}), // v96: igual que el histórico, solo si la tarea ES una oferta
          // v70: solo si se lo ha dado ESTA apertura; si ya lo tenía, no se vuelve a escribir.
          ...(offers && offerCodeAssignedHere ? { offerCode } : {}),
          // v75: solo si ha cambiado (la carpeta se creó en esta apertura); si ya lo tenía, no se vuelve a escribir.
          ...(offers && offerDriveFolderId && offerDriveFolderId !== loadedOfferDriveFolderId ? { driveFolderId: offerDriveFolderId } : {}),
        }, loadedPrimary); // v81: con lo que había al abrir, para anotar sectionEnteredAt solo si de verdad cambia de sección
        if (offers) syncOfferFolderAfterSave(taskId);
        onSaved(taskId);
        // Tarea existente: solo avisa a quien esté en la lista nueva pero
        // NO estuviera ya antes de abrir el modal (loadedAssigneeIds) —
        // quien ya era responsable no recibe un aviso de "asignación" por
        // simplemente guardar la tarea de nuevo sin haber cambiado nada.
        const newlyAdded = finalAssignees.filter((uid) => !loadedAssigneeIds.includes(uid));
        notifyNewAssignees({
          newAssigneeUids: newlyAdded,
          taskId,
          taskTitle: draft.title,
          projectId: primaryId || null,
          projectName: primaryId ? (projects.find((p) => p.id === primaryId)?.name || null) : null,
          fromUser: currentUserProfile,
          teamMembers,
          stageLabel, // v84: si el relevo de etapa es lo que le asigna, el aviso dice la etapa
        }).catch((err) => console.error("notifyNewAssignees:", err));
      }
      dirty = false;
      savedOk = true; // v68: confirma lo subido y manda a la papelera de Drive lo quitado (ver close)
      close();
      if (typeof afterSave === "function") afterSave();
    } catch (e) {
      console.error(e);
      acceptBtn.disabled = false;
      acceptBtn.textContent = "Aceptar";
      alert(isIdError(e) ? e.message : "No se pudo guardar la tarea. Comprueba tu conexión e inténtalo de nuevo.");
    }
  }
}
