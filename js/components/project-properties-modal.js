// ============================================================================
// Ventana de PROPIEDADES de un proyecto (v57) — clic derecho en un proyecto
// de la barra lateral → «Propiedades» — y, con el mismo formulario, la
// ventana de CONVERTIR UNA OFERTA EN PROYECTO (botón del modal de la
// oferta, ver task-modal.js).
//
// Los campos son los metadatos de `projects/{id}.properties` (ver
// project-properties.js): Comercial (con sugerencias de lo ya escrito),
// Ubicación, Sector (desplegable Automoción / Industria, v58), Versión
// aprobada, Fecha de entrega, Fecha de envío, Fecha de aprobación (las tres
// fechas también se marcan en la línea de tiempo del proyecto, v58) y un
// histórico del proyecto con el mismo aspecto y el mismo formato de filas
// que el de una oferta.
//
// Como el modal de tarea: nada se guarda hasta pulsar el botón principal,
// y si se cierra con cambios sin guardar se pregunta antes de descartarlos.
// Este archivo no habla con Firestore — quien lo abre le pasa qué hacer al
// confirmar (`onSave` / `onConfirm`).
//
// v60: junto a la etiqueta de «Ubicación» hay un botón «Abrir Ubicación»
// (ver components/open-location.js).
//
// v85: al CONVERTIR una oferta, justo debajo del nombre se incrusta el selector reutilizable de Icono y Color
// (project-appearance-picker.js, el mismo de crear/editar proyecto), y `onConfirm` recibe también `icon` y `color`
// para que el proyecto nazca ya con esa apariencia, sin tener que entrar aparte a editarlo. En «Propiedades» de un
// proyecto ya creado no aparece (eso se cambia con «Editar proyecto»).
//
// v96: si la oferta (o el proyecto) tiene PLANOS, el formulario enseña su tabla entre las fechas y el
// histórico, con el panel de verificación (quién, cuándo y el documento del plano verificado, que se sube
// a Drive: drawings-table.js). Al convertir una oferta, ahí se elige cuál de los planos está verificado; si
// se acepta sin completarlo, el proyecto enseña una alerta hasta que se complete desde «Propiedades».
//
// v98: «Editar proyecto» (nombre, icono y color) y «Propiedades» eran dos ventanas con informaciones que van juntas: ahora hay UNA, «Propiedades del
// proyecto», con el nombre, el icono y el color arriba y todo lo demás debajo (el edit-project-modal.js de antes ya no existe). Se abre desde el clic
// derecho del proyecto (barra lateral y Archivo) y desde el botón «Propiedades» de la barra superior del proyecto. `onSave(properties, basics)`
// recibe `basics = { name, icon?, color? }` (icono y color solo si se cambiaron). Las secciones exclusivas (Ofertas) no tienen propiedades: ahí
// sale solo lo básico (`openBasicsModal`, `onSave(null, { name, icon, color })`).
//
// v70: arriba del todo se ve el ID del proyecto (solo lectura, se copia con un
// clic; ver project-codes.js). Al convertir una oferta se enseña el ID que el
// proyecto va a HEREDAR de ella.
// ============================================================================
import { el, escapeHtml, uid, showToast, toDateInputValue, effectiveProjectIcon } from "../utils.js";
import { attachTextSuggest } from "./text-suggest.js";
import { mountAppearancePicker, CURATED_ICONS, PROJECT_COLORS, defaultIconForSector } from "./project-appearance-picker.js";
import { createOpenLocationButton, createSuggestLocationControls } from "./open-location.js";
import { localFolderName } from "../location.js";
import { idChipHtml, idPendingHtml, wireIdChips } from "./id-chip.js";
import { isIdError } from "../project-codes.js";
import { SECTOR_OPTIONS } from "../offers.js";
import { mountDrawingsSection } from "./drawings-table.js";
import {
  PROPERTY_DATE_FIELDS,
  normalizeProperties,
  propertiesForSave,
  nextHistoryVersion,
  propertiesFromOffer,
} from "../project-properties.js";

/** Fecha corta (dd/mm/aa) de una fila del histórico; "" si no hay fecha. */
function formatRowDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(-2)}`;
}

function dateFieldHtml(key, value) {
  const label = PROPERTY_DATE_FIELDS.find((f) => f.key === key).label;
  return `
    <label class="field">
      <span class="field__label">${label}</span>
      <input class="field__input" type="date" id="pp-${key}" value="${toDateInputValue(value)}">
    </label>`;
}

/**
 * El formulario compartido. `nameField` (solo al convertir una oferta):
 * `{ value }` — añade el campo «Nombre del proyecto», obligatorio.
 * `onSubmit({ name, properties })` hace el guardado de verdad; si lanza
 * un error el formulario se queda abierto y avisa.
 */
function openPropertiesForm({ title, intro, nameField, appearanceField, confirmLabel, initial, getCommercialOptions, onSubmit, idInfo, folderName = "", drawingsEnv = null, isEdit = false }) {
  const root = document.getElementById("modal-root");
  const state = normalizeProperties(initial);
  let dirty = false;
  let suggestHandle = null;

  const overlay = el(`
    <div class="modal-overlay">
      <div class="modal${state.drawings.length ? " modal--drawings" : ""}">
        <div class="modal__header">
          <h3 style="font-size:16px;">${escapeHtml(title)}</h3>
          <button class="modal__close" id="pp-close" type="button" style="margin-left:auto;">✕</button>
        </div>
        <div class="modal__body">
          ${intro ? `<p class="field__hint" style="margin:0;">${escapeHtml(intro)}</p>` : ""}
          ${(!nameField || isEdit) && state.sourceOfferId ? `<p class="field__hint" style="margin:0;">Procede de la oferta «${escapeHtml(state.sourceOfferTitle)}».</p>` : ""}
          ${idInfo ? `<div class="props-id"><span class="field__label">${escapeHtml(idInfo.label)}</span>${idInfo.code ? idChipHtml(idInfo.code, idInfo.what) : idPendingHtml(idInfo.pendingText)}</div>` : ""}
          ${nameField ? `
          <label class="field">
            <span class="field__label">Nombre del proyecto</span>
            <input class="field__input" id="pp-name" type="text" value="${escapeHtml(nameField.value)}" placeholder="Nombre del proyecto">
          </label>` : ""}
          ${appearanceField ? `
          <div class="field" id="pp-appearance-field">
            <span class="field__label">Icono y color del proyecto</span>
            <div id="pp-appearance"></div>
          </div>` : ""}
          <div class="props-row props-row--with-action">
            <label class="field">
              <span class="field__label">Comercial</span>
              <input class="field__input" id="pp-comercial" type="text" value="${escapeHtml(state.comercial)}" placeholder="Escribe…">
            </label>
            <div class="field">
              <span class="field__label-row">
                <label class="field__label" for="pp-ubicacion">Ubicación</label>
                <span class="field__label-action" id="pp-open-location-slot"></span>
              </span>
              <input class="field__input" id="pp-ubicacion" type="text" value="${escapeHtml(state.ubicacion)}" placeholder="Escribe…">
            </div>
          </div>
          <div class="props-row">
            <label class="field">
              <span class="field__label">Sector</span>
              <select class="field__select" id="pp-sector">
                <option value="">— Sin definir —</option>
                ${SECTOR_OPTIONS.map((o) => `<option value="${escapeHtml(o)}" ${state.sector === o ? "selected" : ""}>${escapeHtml(o)}</option>`).join("")}
              </select>
            </label>
            <label class="field">
              <span class="field__label">Versión aprobada</span>
              <input class="field__input" id="pp-approvedVersion" type="text" value="${escapeHtml(state.approvedVersion)}" placeholder="A1">
            </label>
          </div>
          <div class="props-row">
            ${PROPERTY_DATE_FIELDS.map(({ key }) => dateFieldHtml(key, state[key])).join("")}
          </div>
          <div class="field" id="pp-drawings-field" ${state.drawings.length ? "" : "hidden"}>
            <span class="field__label">Planos</span>
            <div id="pp-drawings"></div>
          </div>
          <div id="pp-history"></div>
        </div>
        <div class="modal__footer">
          <button class="btn btn--ghost" id="pp-cancel" type="button">Cancelar</button>
          <button class="btn btn--primary" id="pp-confirm" type="button" style="margin-left:auto;">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    </div>
  `);
  root.appendChild(overlay);
  wireIdChips(overlay);

  function markDirty() { dirty = true; }

  let drawingsSection = null; // v96
  let savedOk = false;
  function close() {
    if (drawingsSection) {
      if (!savedOk) drawingsSection.discardUnsaved(); // lo subido en esta apertura sin guardar → papelera de Drive
      drawingsSection.destroy();
      drawingsSection = null;
    }
    if (suggestHandle) suggestHandle.destroy();
    document.removeEventListener("keydown", onKeydown);
    overlay.remove();
  }
  function attemptClose() {
    if (dirty && !confirm("Tienes cambios sin guardar. ¿Descartarlos?")) return;
    close();
  }
  function onKeydown(e) { if (e.key === "Escape") attemptClose(); }
  document.addEventListener("keydown", onKeydown);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) attemptClose(); });
  overlay.querySelector("#pp-close").addEventListener("click", attemptClose);
  overlay.querySelector("#pp-cancel").addEventListener("click", attemptClose);

  // --- Campos sueltos --------------------------------------------------------
  const comercialInput = overlay.querySelector("#pp-comercial");
  // Sugerencias ANTES que los listeners propios de este input: así el
  // ajuste a la forma ya existente ("juan perez" → "Juan Pérez") ocurre
  // primero y `state.comercial` guarda el valor ya ajustado (ver la
  // cabecera de text-suggest.js).
  if (getCommercialOptions) suggestHandle = attachTextSuggest(comercialInput, { getOptions: getCommercialOptions, field: "commercial" });
  const syncComercial = (e) => { state.comercial = e.target.value; markDirty(); };
  comercialInput.addEventListener("input", syncComercial);
  comercialInput.addEventListener("change", syncComercial);

  // v60: «Abrir Ubicación» junto a la etiqueta — abre lo que haya escrito en
  // la casilla en este momento (aunque no se haya guardado) y se deshabilita
  // mientras esté vacía. Aquí la etiqueta SÍ es un <label for>: el botón va
  // fuera de ella, en su fila, así que clicar el texto sigue enfocando la casilla.
  const ubicacionInput = overlay.querySelector("#pp-ubicacion");
  // v75: con ID, la casilla sugiere cómo se llamaría la carpeta (`YYXXX - Nombre`, como la de Drive) y el
  // botón avisa si la carpeta escrita no lleva el ID. El nombre es el del campo «Nombre del proyecto» al
  // convertir (se actualiza al escribirlo) o el del proyecto en «Propiedades».
  const idCode = (idInfo && idInfo.code) || "";
  const nameInputEl = nameField ? overlay.querySelector("#pp-name") : null;
  const refreshLocationHint = () => {
    if (!idCode) return;
    ubicacionInput.placeholder = `Carpeta sugerida: ${localFolderName(idCode, nameInputEl ? nameInputEl.value : folderName)}`;
  };
  refreshLocationHint();
  if (nameInputEl) nameInputEl.addEventListener("input", refreshLocationHint);
  const openLocationButton = createOpenLocationButton({ getValue: () => ubicacionInput.value, getCode: () => idCode, compact: true });
  overlay.querySelector("#pp-open-location-slot").appendChild(openLocationButton.el);
  // v81: «Asignar carpeta sugerida» (ruta raíz recordada + ID + nombre del proyecto) bajo la casilla vacía.
  const suggestLocation = createSuggestLocationControls({ input: ubicacionInput, getCode: () => idCode, getName: () => (nameInputEl ? nameInputEl.value : folderName) });
  ubicacionInput.insertAdjacentElement("afterend", suggestLocation.el);
  if (nameInputEl) nameInputEl.addEventListener("input", suggestLocation.refresh);
  ubicacionInput.addEventListener("input", (e) => { state.ubicacion = e.target.value; markDirty(); openLocationButton.refresh(); });
  let appearancePicker = null; // v87: el selector de icono (solo al convertir una oferta), para avisarle del cambio de Sector
  overlay.querySelector("#pp-sector").addEventListener("change", (e) => { state.sector = e.target.value; markDirty(); if (appearancePicker && !isEdit) appearancePicker.applySector(state.sector); });
  overlay.querySelector("#pp-approvedVersion").addEventListener("input", (e) => { state.approvedVersion = e.target.value; markDirty(); });
  PROPERTY_DATE_FIELDS.forEach(({ key }) => {
    overlay.querySelector(`#pp-${key}`).addEventListener("change", (e) => { state[key] = e.target.value || null; markDirty(); });
  });
  if (nameField) overlay.querySelector("#pp-name").addEventListener("input", markDirty);

  // v85: Icono y Color (solo al convertir una oferta). El selector avisa una vez nada más montarse con los valores de
  // partida: eso no cuenta como un cambio del usuario (no ensucia el formulario).
  let appearance = appearanceField ? { icon: appearanceField.icon || CURATED_ICONS[0], color: appearanceField.color || PROJECT_COLORS[0] } : null;
  if (appearanceField) {
    let pickerReady = false;
    appearancePicker = mountAppearancePicker(overlay.querySelector("#pp-appearance"), {
      icon: appearance.icon,
      color: appearance.color,
      onChange: (v) => { appearance = { icon: v.icon, color: v.color }; if (pickerReady) markDirty(); },
    });
    pickerReady = true;
  }

  // --- Planos (v96) ------------------------------------------------------------------
  if (state.drawings.length && drawingsEnv) {
    drawingsSection = mountDrawingsSection(overlay.querySelector("#pp-drawings"), {
      getDrawings: () => state.drawings,
      setDrawings: (list) => { state.drawings = list; },
      getDefaults: () => ({ verifiedBy: state.comercial || "", verifiedAt: toDateInputValue(new Date()) }),
      intro: drawingsEnv.intro,
      storage: drawingsEnv.storage,
      getOwner: drawingsEnv.getOwner,
      currentUser: drawingsEnv.currentUser,
      taskId: drawingsEnv.taskId || "",
      onDirty: markDirty,
    });
  }

  // --- Histórico del proyecto ---------------------------------------------------
  // Se vuelve a pintar al añadir/quitar una fila, pero NO al escribir en una
  // casilla (perdería el foco a mitad de frase) — igual que en task-modal.js.
  function renderHistory() {
    const mount = overlay.querySelector("#pp-history");
    mount.innerHTML = `
      <div class="field">
        <span class="field__label-row">
          <span class="field__label">Histórico del proyecto</span>
          <button type="button" class="btn btn--ghost btn--sm" id="pp-new-version" style="margin-left:auto;">+ Nueva versión</button>
        </span>
        ${state.history.length
          ? `<div class="revision-table">
              <div class="revision-row revision-row--head"><span>Versión</span><span>Cambios</span><span></span></div>
              ${state.history
                .map(
                  (r) => `
              <div class="revision-row" data-history-row="${r.id}">
                <div class="revision-row__version">
                  <input class="field__input" type="text" data-h-version="${r.id}" value="${escapeHtml(r.version)}" aria-label="Versión">
                  <span class="revision-row__date">${formatRowDate(r.createdAt)}</span>
                </div>
                <textarea class="field__textarea revision-row__changes" data-h-changes="${r.id}" rows="2" placeholder="¿Qué ha cambiado y por qué?">${escapeHtml(r.changes)}</textarea>
                <button type="button" class="attachment-row__remove" data-h-remove="${r.id}" title="Quitar esta fila del histórico">✕</button>
              </div>`
                )
                .join("")}
            </div>`
          : `<p class="field__hint" style="margin:0;">Sin versiones todavía. Al convertir una oferta en proyecto, su histórico de revisiones se traslada aquí.</p>`}
      </div>`;

    mount.querySelector("#pp-new-version").addEventListener("click", () => {
      const row = { id: uid(), version: nextHistoryVersion(state), changes: "", createdAt: new Date().toISOString() };
      state.history = [...state.history, row];
      markDirty();
      renderHistory();
      const box = overlay.querySelector(`[data-h-changes="${row.id}"]`);
      if (box) {
        box.focus();
        if (typeof box.scrollIntoView === "function") box.scrollIntoView({ block: "nearest" });
      }
    });
    mount.querySelectorAll("[data-h-version]").forEach((input) => {
      input.addEventListener("input", (e) => {
        const row = state.history.find((r) => r.id === input.dataset.hVersion);
        if (row) { row.version = e.target.value; markDirty(); }
      });
    });
    mount.querySelectorAll("[data-h-changes]").forEach((ta) => {
      ta.addEventListener("input", (e) => {
        const row = state.history.find((r) => r.id === ta.dataset.hChanges);
        if (row) { row.changes = e.target.value; markDirty(); }
      });
    });
    mount.querySelectorAll("[data-h-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.history = state.history.filter((r) => r.id !== btn.dataset.hRemove);
        markDirty();
        renderHistory();
      });
    });
  }
  renderHistory();

  // --- Confirmar ------------------------------------------------------------------
  const confirmBtn = overlay.querySelector("#pp-confirm");
  confirmBtn.addEventListener("click", async () => {
    let name = null;
    if (nameField) {
      const nameInput = overlay.querySelector("#pp-name");
      name = nameInput.value.trim();
      if (!name) { nameInput.focus(); return; }
    }
    if (drawingsSection && drawingsSection.isBusy()) { showToast("Espera a que termine de subirse el plano verificado (o cancélalo) antes de guardar.", "error"); return; }
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Guardando…";
    try {
      // Al editar un proyecto ya creado, el icono y el color solo se mandan si se cambiaron (así un proyecto de Automoción sin icono propio sigue el de su sector).
      const appearanceChanged = appearance && (!isEdit || appearance.icon !== (appearanceField.icon || CURATED_ICONS[0]) || appearance.color !== (appearanceField.color || PROJECT_COLORS[0]));
      await onSubmit({ name, properties: propertiesForSave(state), ...(appearanceChanged ? { icon: appearance.icon, color: appearance.color } : {}) });
      dirty = false;
      savedOk = true;
      if (drawingsSection) drawingsSection.finalizeSaved(); // v96: lo sustituido o quitado ya guardado → papelera de Drive
      close();
    } catch (e) {
      console.error(e);
      confirmBtn.disabled = false;
      confirmBtn.textContent = confirmLabel;
      alert(isIdError(e) ? e.message : "No se pudo guardar. Comprueba tu conexión e inténtalo de nuevo.");
    }
  });

  const firstInput = overlay.querySelector(nameField ? "#pp-name" : "#pp-comercial");
  if (firstInput) firstInput.focus();
}

/**
 * «Propiedades del proyecto» (v98: nombre, icono y color + las propiedades). `onSave(properties, basics)`: `properties` es el objeto ya limpio,
 * listo para escribir en `projects/{id}.properties`, y `basics` = `{ name, icon?, color? }` (icono y color solo si se cambiaron).
 * Una sección exclusiva (Ofertas) no tiene propiedades: sale solo lo básico y `properties` es `null`.
 */
export function openProjectPropertiesModal({ project, onSave, getCommercialOptions, drawingsEnv }) {
  if (project.exclusive) { openBasicsModal({ project, onSave: (basics) => onSave(null, basics) }); return; }
  openPropertiesForm({
    drawingsEnv: drawingsEnv ? { ...drawingsEnv, intro: "Para dar por bueno el plano verificado hacen falta tres cosas: quién lo verificó, cuándo y su documento." } : null,
    title: `Propiedades del proyecto — ${project.name}`,
    isEdit: true,
    nameField: { value: project.name },
    appearanceField: { icon: effectiveProjectIcon(project) || project.icon, color: project.color }, // v87: un proyecto de Automoción sin icono propio parte del coche
    initial: project.properties,
    idInfo: { label: "ID del proyecto", code: project.code || "", what: "proyecto", pendingText: "Sin ID todavía" },
    confirmLabel: "Guardar",
    folderName: project.name,
    getCommercialOptions,
    onSubmit: async ({ name, properties, icon, color }) => {
      await onSave(properties, { name, ...(icon !== undefined ? { icon, color } : {}) });
      showToast("Proyecto guardado.");
    },
  });
}

/** Lo básico (nombre, icono y color) de una sección exclusiva como Ofertas, que no tiene propiedades. `onSave({ name, icon, color })`. */
function openBasicsModal({ project, onSave }) {
  const root = document.getElementById("modal-root");
  let appearance = { icon: effectiveProjectIcon(project) || project.icon, color: project.color };
  const overlay = el(`
    <div class="modal-overlay">
      <div class="modal modal--sm">
        <div class="modal__header">
          <h3 style="font-size:16px;">Propiedades — ${escapeHtml(project.name)}</h3>
          <button class="modal__close" id="close" type="button">✕</button>
        </div>
        <div class="modal__body">
          <label class="field">
            <span class="field__label">Nombre</span>
            <input class="field__input" id="p-name" type="text" value="${escapeHtml(project.name)}" autofocus>
          </label>
          <div class="field">
            <span class="field__label">Icono y color</span>
            <div id="p-appearance"></div>
          </div>
        </div>
        <div class="modal__footer">
          <button class="btn btn--ghost" id="cancel" type="button">Cancelar</button>
          <button class="btn btn--primary" id="save" type="button" style="margin-left:auto;">Guardar</button>
        </div>
      </div>
    </div>
  `);
  root.appendChild(overlay);
  mountAppearancePicker(overlay.querySelector("#p-appearance"), {
    icon: effectiveProjectIcon(project) || project.icon,
    color: project.color,
    onChange: (a) => { appearance = a; },
  });
  function close() { document.removeEventListener("keydown", onKeydown); overlay.remove(); }
  function onKeydown(e) { if (e.key === "Escape") close(); }
  document.addEventListener("keydown", onKeydown);
  overlay.querySelector("#close").addEventListener("click", close);
  overlay.querySelector("#cancel").addEventListener("click", close);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  overlay.querySelector("#save").addEventListener("click", async () => {
    const name = overlay.querySelector("#p-name").value.trim();
    if (!name) { overlay.querySelector("#p-name").focus(); return; }
    const saveBtn = overlay.querySelector("#save");
    saveBtn.disabled = true;
    saveBtn.textContent = "Guardando…";
    try {
      await onSave({ name, icon: appearance.icon, color: appearance.color });
      close();
    } catch (e) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Guardar";
    }
  });
}

/**
 * Convertir una oferta en proyecto: el mismo formulario, ya relleno con lo
 * que la oferta tenía (ver propertiesFromOffer) y con el nombre del futuro
 * proyecto. `offer` es la tarea tal como está en Firestore (con su `id`);
 * `today` es "YYYY-MM-DD" (la fecha de aprobación propuesta).
 * `onConfirm({ name, properties, icon, color })` crea el proyecto de verdad (v85: con el icono y el color elegidos aquí).
 */
export function openOfferConversionModal({ offer, offersProject, today, onConfirm, getCommercialOptions, drawingsEnv }) {
  const { name, properties } = propertiesFromOffer({ offer, offersProject, today });
  openPropertiesForm({
    title: "Convertir oferta en proyecto",
    intro:
      "Se creará un proyecto nuevo con los datos de la oferta. Revisa las propiedades antes de crearlo — podrás cambiarlas más tarde con «Propiedades del proyecto» (clic derecho sobre el proyecto o el botón de su barra superior). La oferta se marcará como completada y quedará enlazada al proyecto.",
    nameField: { value: name },
    drawingsEnv: drawingsEnv ? { ...drawingsEnv, intro: "Esta oferta tiene planos y pasan todos al proyecto. Marca cuál es el plano verificado, indica quién lo verificó y cuándo, y sube el documento. Si lo dejas sin completar, el proyecto avisará hasta que lo completes." } : null,
    // v87: si la oferta es de Automoción, el icono de partida es el coche (no la carpeta).
    appearanceField: { icon: defaultIconForSector(properties.sector), color: PROJECT_COLORS[0] },
    initial: properties,
    idInfo: { label: "ID (lo hereda de la oferta)", code: offer.offerCode || "", what: "oferta", pendingText: "Se asignará al crear el proyecto" },
    confirmLabel: "Crear proyecto",
    getCommercialOptions,
    onSubmit: ({ name: finalName, properties: finalProperties, icon, color }) => onConfirm({ name: finalName, properties: finalProperties, icon, color }),
  });
}
