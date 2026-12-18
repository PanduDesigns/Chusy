// ============================================================================
// Orquestador principal: maneja el estado de sesión, la selección de
// proyecto/vista, y conecta los componentes con los datos de Firestore.
// ============================================================================
import { createAuthIntro } from "./auth-intro.js";
import { onAuthChange, signUp, logIn, logOut } from "./auth.js";
import { auth } from "./firebase-init.js";
import { applyTheme, getCachedTheme } from "./theme.js";
import { createRenderScheduler } from "./render-scheduler.js"; // v97: repintado agrupado de los avisos de datos
import { installModalManager } from "./modal-manager.js"; // v97: roles ARIA, foco y Tab de las ventanas modales
import { installConnectionStatus } from "./connection-status.js"; // v97: aviso de «sin conexión»
import { migrateLegacyCodesToYYXXX } from "./data/project-codes.js";
import { createProject, updateProject, subscribeToAllProjects, subscribeToArchivedProjects, subscribeToProject, subscribeToAllUsers, archiveProject, isProjectVisibleToUser, ensureExclusiveProjectsSeeded, getOffersProject, migrateAutomotiveProjectIcons } from "./data/projects.js";
import { isUpcomingForUser } from "./workflow-stages.js";
import { isOffersProject, findOfferCommercialField, collectSuggestions, filterableCustomFields } from "./offers.js";
import { convertOfferToProject, conversionMessage } from "./data/offer-conversion.js";
import { drawingsAlert } from "./drawings.js";
import { getTask, subscribeToProjectTasks, subscribeToMyTasks, subscribeToOrdersPending } from "./data/tasks.js";
import { createTaskLoader } from "./task-loader.js";
import { store } from "./store.js";
import { subscribeToAllTags, registerTagTasksProvider, pruneOrphanTags, setTagsReleasedHook } from "./data/tags.js";
import { setSortPref } from "./data/users.js";
import { subscribeToNotifications, announceNews, NOTIF_TYPE_NEWS } from "./data/notifications.js";
import { RELEASES, releasesBetween } from "./whats-new.js";
import { openWhatsNewModal } from "./components/whats-new-modal.js";
import { subscribeToQuickCreateConfig } from "./data/quick-create.js";
import { subscribeToDriveConfig } from "./data/drive-config.js"; // v68: archivos en Google Drive
import { setDriveConfig, resetDriveService, driveService } from "./drive-service.js";
import { startMeshService, stopMeshService } from "./mesh-service.js";
import { subscribeToTrash, trashProject, restoreTrashItem, purgeTrashItems, purgeExpiredTrash } from "./data/trash.js";
import { offerUndoForTrash, trashRestoreMessage, trashFailureMessage } from "./components/undo-toast.js";
import {
  updateNotifBell,
  toggleNotifPanel,
  openNotifPanel,
  showNewAssignmentsPopup,
  runNewAssignmentsPrimaryAction,
  resetNotificationUi,
} from "./components/notification-bell.js";
import { showAssignmentSystemNotification } from "./browser-notifications.js";
import { renderSidebar } from "./components/sidebar.js";
import { loadSectorFilter, saveSectorFilter, normalizeSectorFilter, filterProjectsBySector, SECTOR_FILTER_OPTIONS } from "./project-properties.js";
import { renderTopbar } from "./components/topbar.js";
import { addPasswordToggle } from "./components/password-toggle.js"; // v95: ojo para ver la contraseña en el login y el registro
import { setupSidebarDrawer } from "./components/sidebar-drawer.js"; // v95: ☰ fijo de la barra lateral en pantallas estrechas
import { renderListView } from "./views/list-view.js";
import { renderBoardView } from "./views/board-view.js";
import { renderCalendarView } from "./views/calendar-view.js";
import { renderTimelineView } from "./views/timeline-view.js";
import { renderMyTasksView, getMyTasksViewFilters, resetMyTasksViewFilters } from "./views/my-tasks-view.js";
import { filterMyTasksItems } from "./my-tasks-columns.js";
import { renderTrashView, visibleTrashItems } from "./views/trash-view.js";
import { renderArchiveView } from "./views/archive-view.js";
import { renderMetricsView } from "./views/metrics-view.js";
import { metricsScopeFor, metricsFilterLabel, canViewWorkload, canViewMetrics, canViewOrders, DEFAULT_ORDERS_GROUPS, canViewPartsViewer, DEFAULT_PARTS_VIEWER_GROUPS } from "./departments.js";
// v86: sección «Pedidos» (transversal, de Compras): lógica pura en orders.js, pantalla en views/orders-view.js, permiso por departamento en meta/ordersAccess
import { renderOrdersView } from "./views/orders-view.js";
import { subscribeToOrdersAccess } from "./data/orders-access.js";
import { collectOrderRows, pendingOrdersCount, collectSupplierOptions, emptyOrdersState } from "./orders.js";
// v90: sección «Visualizador de piezas» (transversal): visor 3D de archivos CAD con medición. Lógica pura en parts-viewer.js, pantalla en
// views/parts-viewer-view.js, permiso por departamento en meta/partsViewerAccess (data/parts-viewer-access.js)
import { renderPartsViewerView } from "./views/parts-viewer-view.js";
import { subscribeToPartsViewerAccess } from "./data/parts-viewer-access.js";
import { emptyPartsState } from "./parts-viewer.js";
import { buildPartsCatalog, canManageLibraryEntry } from "./parts-library.js";
import { subscribeToCadParts, deleteCadPart } from "./data/cad-parts.js";
import { openPartsUploadModal } from "./components/parts-upload-modal.js";
import { isCadFileName } from "./cad-viewer.js";
import { isDriveAttachment } from "./drive-files.js";
import { setSuggestProvider, setSuggestUserProvider } from "./components/text-suggest.js";
import { resolveTimelineGroupBy } from "./workload.js"; // v81
import { openProjectModal } from "./components/project-modal.js";
import { openTaskModal } from "./components/task-modal.js";
import { openProjectPropertiesModal, openOfferConversionModal } from "./components/project-properties-modal.js";
import { renderFilterBar } from "./components/filter-bar.js";
import { applyTaskFilters, buildFilterDefs, sortTasks, filtersToPlain, filtersFromPlain, pruneFilters } from "./task-filters.js";
import { openSearchModal } from "./components/search-modal.js";
import { openAccountModal } from "./components/account-modal.js";
import { openTeamAdminModal } from "./components/team-admin-modal.js";
import { openDepartmentAccessModal } from "./components/department-access-modal.js";
import { openWorkCalendarModal } from "./components/work-calendar-modal.js"; // v78: calendario laboral y ausencias
import { subscribeToWorkCalendar, getWorkCalendar, resetWorkCalendar } from "./data/work-calendar.js";
import { openOutlookBridgeModal } from "./components/outlook-bridge-modal.js";
import { openDriveStorageModal } from "./components/drive-storage-modal.js";
import { openBackupModal } from "./components/backup-modal.js";
import { startOutlookListener, stopOutlookListener } from "./outlook-listener.js";
import { openAsanaImportModal } from "./components/asana-import-modal.js";
import { openQuickCreateAdminModal } from "./components/quick-create-admin-modal.js";
import { openQuickCreateModal } from "./components/quick-create-modal.js";
import { openResetPasswordModal } from "./components/reset-password-modal.js";
import { removeBulkToolbar } from "./components/bulk-toolbar.js";
import { showToast, getTaskSectionForProject, debounce, toDateInputValue, escapeHtml, effectiveProjectIcon, plainTitleText } from "./utils.js";

const loadingScreen = document.getElementById("loading-screen");
const authScreen = document.getElementById("auth-screen");
const authIntro = createAuthIntro(document.getElementById("auth-brand-img")); // v99
const appShell = document.getElementById("app-shell");
const sidebarEl = document.getElementById("sidebar");
const topbarEl = document.getElementById("topbar");
const filterbarEl = document.getElementById("filterbar");
const projectAlertEl = document.getElementById("project-alert"); // v96
const mainContentEl = document.getElementById("main-content");
const notifBellEl = document.getElementById("notif-bell");
const notifDotEl = document.getElementById("notif-bell-dot");

// ---- estado en memoria ----
let currentUser = null;
let projects = [];
let archivedProjects = [];
let trashItems = null; // v67: la papelera de esta persona (o de todos, si es admin); null = aún no ha contestado la suscripción, que no se abre hasta entrar en la Papelera
let teamMembers = [];
let myTasks = [];
let tagsRegistry = [];
let myTasksLoaded = false; // v93: llegó ya la primera tanda de «Mis tareas» (condición para poder borrar etiquetas huérfanas con seguridad)
let currentProjectId = null;
let currentProject = null;
let currentTasks = [];
let currentView = "list";
let mode = "project"; // 'project' | 'mytasks' | 'timeline' | 'archive' | 'trash' | 'metrics' | 'orders' | 'parts-viewer'
// v86 · «Pedidos»: qué grupos de departamento la ven (meta/ordersAccess; sin configurar, los Técnicos — ver departments.js),
// el estado de la vista (pestaña, filtros, búsqueda y orden: solo de sesión, orders-view.js lo actualiza SIN repintar) y los
// pedidos pendientes de tramitar que trae la consulta del contador (no hace falta cargar todas las tareas para saber cuántos son).
let ordersAllowed = [...DEFAULT_ORDERS_GROUPS];
let ordersViewState = emptyOrdersState();
let ordersPendingTasks = [];
let unsubOrdersAccess = null;
let unsubOrdersPending = null;
// v90 · «Visualizador de piezas»: qué grupos de departamento lo ven (meta/partsViewerAccess; sin configurar, los tres — ver departments.js)
// y el estado de la vista (búsqueda y filtros: solo de sesión, parts-viewer-view.js lo actualiza SIN repintar).
let partsViewerAllowed = [...DEFAULT_PARTS_VIEWER_GROUPS];
let partsViewerState = emptyPartsState();
let unsubPartsViewerAccess = null;
// v93 · subidas directas al visualizador (colección cadParts): la suscripción se abre al entrar por primera vez en la sección.
let cadPartsEntries = [];
let unsubCadParts = null;
let ordersPendingSubscribed = false;
let calendarViewDate = new Date();
let timelineZoom = "day"; // 'day' | 'week' | 'month'
let timelineShowHolidays = false;
let timelineGroupBy = "project"; // v79: 'project' | 'person' (carga por persona) — solo la línea de tiempo global; solo de sesión, como el zoom
let timelineDepartmentFilter = ""; // v79: filtro de departamento de la carga por persona (solo lo usa un admin; "" = todos)
let timelineViewMode = "tasks"; // 'tasks' | 'sections' — compartido entre la línea de tiempo de un proyecto y la global, igual que el zoom
// v46: qué secciones están desplegadas dentro del modo Secciones sin salir
// de él (clave namespaceada con el id de proyecto, ver sectionKey en
// timeline-view.js). Mismo criterio que el resto del estado del Gantt:
// compartido entre las dos líneas de tiempo, se pierde al recargar.
let timelineExpandedSections = new Set();
let activeFilters = {}; // { [filterKey]: Set(valores) }
let searchText = ""; // cuadro de búsqueda de la barra de filtros — transitorio, no se recuerda entre sesiones (se reinicia en cada selectProject/selectMyTasks/selectTimeline, igual que activeFilters salvo en Mis tareas)
let sortState = { column: null, direction: "asc" };
let notifications = [];
// v97: los avisos de DATOS (Firestore) piden el repintado con requestRender() en vez de llamar a renderShell():
// al iniciar sesión llegan ~10 seguidos y antes cada uno repintaba toda la interfaz; ahora se agrupan en uno solo
// (ver render-scheduler.js). Lo que hace la persona (abrir un proyecto, cambiar de vista…) sigue llamando a
// renderShell() directo, y este cancela cualquier repintado pendiente porque ya lo hace él.
const renderScheduler = createRenderScheduler(() => renderShell());
const requestRender = () => renderScheduler.request();
// v97: mejoras de interfaz que no pueden tumbar el arranque si algo fallara en ellas.
for (const install of [installModalManager, installConnectionStatus]) {
  try { install(); } catch (err) { console.warn("[v97] no se pudo activar una mejora de interfaz:", err); }
}
// v66: las tareas de cada proyecto se escuchan SOLO cuando hacen falta (ver
// task-loader.js): el proyecto que se abre, Ofertas para quien la ve, y todos
// a la vez únicamente al entrar en la línea de tiempo global, en Métricas o al
// abrir el buscador. Antes se escuchaban todos nada más iniciar sesión.
const taskLoader = createTaskLoader({
  subscribe: subscribeToProjectTasks,
  // El panel de métricas usa esta misma bolsa de datos (ver
  // getAllProjectTasksDeduped) — sin este aviso se quedaría desactualizado si
  // alguien completa/crea una tarea mientras un admin lo tiene abierto.
  // v73: también alimenta `currentTasks` — la lista del proyecto abierto sale de
  // esta misma suscripción, ya no hay una segunda (ver selectProject).
  onChange: (projectId) => {
    const isCurrent = projectId === currentProjectId;
    if (isCurrent) syncCurrentTasks();
    schedulePruneOrphanTags(); // v93
    if (mode === "timeline" || mode === "metrics" || mode === "orders" || mode === "parts-viewer" || (mode === "project" && isCurrent)) requestRender();
  },
});
// { [projectId]: tasks[] } — objeto VIVO del cargador (no se reasigna). Solo trae
// los proyectos que se han pedido: fuera de la línea de tiempo global, Métricas
// y el buscador (que antes piden todos con taskLoader.ensureAll()) pueden faltar.
const globalTasksByProject = taskLoader.tasksByProject;
/**
 * v73: `currentTasks` es la lista del proyecto abierto, tomada de la bolsa del
 * cargador (el MISMO array, no una copia). Hasta que llegan las del proyecto
 * nuevo se queda lo anterior, como siempre.
 */
function syncCurrentTasks() {
  const tasks = currentProjectId ? globalTasksByProject[currentProjectId] : undefined;
  if (tasks) currentTasks = tasks;
}
let rawProjects = []; // v66: la última lista de proyectos SIN filtrar por departamento (ver handleProjectsList)
// v75: los ids de los proyectos ACTIVOS de la instantánea anterior de la lista (sin filtrar por
// departamento); `null` hasta que llega la primera. Sirve para distinguir, en handleProjectsList,
// «el proyecto que veo acaba de dejar de estar activo» (alguien lo archivó o lo eliminó) de «lo
// abrí YA archivado, desde Archivo» — dos casos en los que el proyecto abierto no está en `projects`.
let prevActiveProjectIds = null;
let projectsLoaded = false; // ya llegó la primera lista de proyectos
let archivedProjectsLoaded = false; // v66: la lista de archivados solo se pide al entrar en Archivo
let searchLoadPending = false; // el buscador está esperando a que lleguen todas las tareas
let sessionUid = null; // v66: cuenta para la que bootstrap() ya abrió las escuchas — ver bootstrap()
// Si el botón "Nueva cabina" (topbar de un proyecto, ver Creación Rápida en
// el menú de usuario) está abierto a todo el equipo o reservado a admins —
// en tiempo real, para que se note al momento en cualquier proyecto abierto
// si un admin lo activa desde otra sesión (ver bootstrap()).
let quickCreateEnabled = false;

// Minimizar la barra lateral es una preferencia de este navegador (no de la
// cuenta): cada dispositivo puede tenerla como prefiera.
let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem("chusy:sidebarCollapsed") === "1"; } catch (e) { /* localStorage no disponible */ }
function toggleSidebarCollapse() {
  sidebarCollapsed = !sidebarCollapsed;
  try { localStorage.setItem("chusy:sidebarCollapsed", sidebarCollapsed ? "1" : "0"); } catch (e) { /* localStorage no disponible */ }
  renderShell();
}

// v77: el bloque de navegación de arriba de la barra lateral (Mis tareas,
// Línea de tiempo, Archivo, Papelera, Ofertas…) se puede plegar a una tira de
// iconos. Igual que la barra entera, es preferencia de este navegador. La
// clave es la que se pidió tal cual (con guion bajo, a diferencia de las
// demás `chusy:`). sidebar.js ya cambia el DOM al pulsar (sin repintar la
// aplicación); aquí solo se recuerda para los repintados siguientes y para
// la próxima sesión.
const SIDEBAR_NAV_KEY = "chusy_sidebar_nav_collapsed";
let sidebarNavCollapsed = false;
try { sidebarNavCollapsed = localStorage.getItem(SIDEBAR_NAV_KEY) === "1"; } catch (e) { /* localStorage no disponible */ }
function setSidebarNavCollapsed(collapsed) {
  sidebarNavCollapsed = !!collapsed;
  try { localStorage.setItem(SIDEBAR_NAV_KEY, sidebarNavCollapsed ? "1" : "0"); } catch (e) { /* localStorage no disponible */ }
}

// v85: filtro rápido por Sector («Todos | Industria | Automoción») de la barra lateral y de la línea de tiempo global.
// Es UNO solo para las dos, y se recuerda en este navegador (`chusy_sidebar_sector_filter`, ver project-properties.js).
// Cambiarlo repinta solo la barra lateral (así no se mueve el scroll de la vista abierta) y, si se está en la línea de
// tiempo, también esta, que es la que filtra sus filas.
let sectorFilter = loadSectorFilter();
function setSectorFilter(value) {
  sectorFilter = saveSectorFilter(normalizeSectorFilter(value));
  if (mode === "timeline") renderShell();
  else renderSidebarOnly();
}

// v77: departamento que un admin tiene elegido en Métricas ("" = todos). Solo
// de esta sesión (no se guarda): se empieza siempre viendo a todo el mundo, y
// se olvida al cerrar sesión (cleanup). Un Revisor lo ignora: su alcance lo
// fija su propio departamento (metricsScopeFor).
let metricsDepartmentFilter = "";

// Los filtros de "Mis tareas" se recuerdan por persona en este navegador
// (localStorage, no en la cuenta — mismo criterio que sidebarCollapsed, así
// que en un ordenador compartido cada cuenta guarda los suyos por
// separado). La primera vez que alguien entra no hay nada guardado
// todavía: por defecto se aplica "Pendiente", para no enterrar la vista
// bajo todo lo que ya está completado.
function loadMyTasksFilters() {
  if (!currentUser) return {};
  try {
    const raw = localStorage.getItem(`chusy:myTasksFilters:${currentUser.uid}`);
    if (raw === null) return { status: new Set(["pendiente"]) };
    const parsed = JSON.parse(raw);
    const restored = {};
    Object.entries(parsed).forEach(([key, values]) => { restored[key] = new Set(values); });
    return restored;
  } catch (e) {
    return { status: new Set(["pendiente"]) };
  }
}
function saveMyTasksFilters(filters) {
  if (!currentUser) return;
  try {
    const plain = {};
    Object.entries(filters).forEach(([key, set]) => { if (set && set.size) plain[key] = [...set]; });
    localStorage.setItem(`chusy:myTasksFilters:${currentUser.uid}`, JSON.stringify(plain));
  } catch (e) { /* localStorage no disponible */ }
}

// Los filtros de Ofertas (v59) se recuerdan igual que los de «Mis tareas»:
// por persona y en este navegador, no en la cuenta. Quien solo trabaja con
// un sector (por ejemplo Industria, porque no toca Automoción) lo deja
// marcado una vez y lo encuentra así cada vez que vuelve a entrar. Sin nada
// guardado, sin filtros (a diferencia de «Mis tareas», que arranca en
// «Pendiente»): una oferta completada sigue siendo parte del trabajo. El
// cuadro de búsqueda por texto NO se guarda — como en el resto de la app,
// empieza vacío —, porque un texto olvidado en la caja dejaría la lista
// «vacía» sin que se vea por qué.
function offersFiltersKey() { return `chusy:offersFilters:${currentUser.uid}`; }
function isOffersProjectId(projectId) {
  const p = projects.find((x) => x.id === projectId);
  return !!p && isOffersProject(p);
}
function loadOffersFilters() {
  if (!currentUser) return {};
  try {
    const raw = localStorage.getItem(offersFiltersKey());
    return raw === null ? {} : filtersFromPlain(JSON.parse(raw));
  } catch {
    return {}; // guardado ilegible o localStorage no disponible: sin filtros
  }
}
function saveOffersFilters(filters) {
  if (!currentUser) return;
  try { localStorage.setItem(offersFiltersKey(), JSON.stringify(filtersToPlain(filters))); } catch { /* localStorage no disponible */ }
}

// El orden de columna de una tabla (Lista de un proyecto, o Mis tareas) se
// recuerda por cuenta (no por navegador, a diferencia de sidebarCollapsed
// y los filtros de Mis tareas de arriba): vive en el mismo sitio que el
// ancho y las columnas ocultas de esa tabla (`columnPrefs.<scopeKey>.sort`
// en el perfil, ver users.js), así que viaja también entre dispositivos.
// Sin nada guardado todavía para ese ámbito, el estado inicial es el de
// siempre (sin columna elegida: fecha límite ascendente y prioridad, ver
// sortTasks() en task-filters.js).
function loadSortState(scopeKey) {
  const prefs = currentUser && currentUser.columnPrefs && currentUser.columnPrefs[scopeKey];
  return prefs && prefs.sort && prefs.sort.column ? prefs.sort : { column: null, direction: "asc" };
}

// La última sección visitada (un proyecto concreto —con la vista que
// tenía abierta, Lista/Tablero/Calendario/Línea de tiempo—, Mis tareas,
// Línea de tiempo global o Archivo) se recuerda con el mismo criterio que
// sidebarCollapsed y los filtros de Mis tareas: por persona, en este
// navegador — no en la cuenta, así que en un ordenador compartido cada
// quien vuelve a SU última sección, y en un dispositivo nuevo se empieza
// de cero. Sin nada guardado todavía, el destino por defecto es "Mis
// tareas" (ver restoreLastLocation, llamada una sola vez por sesión desde
// bootstrap()).
function loadLastLocation() {
  if (!currentUser) return null;
  try {
    const raw = localStorage.getItem(`chusy:lastLocation:${currentUser.uid}`);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}
function saveLastLocation(loc) {
  if (!currentUser) return;
  try { localStorage.setItem(`chusy:lastLocation:${currentUser.uid}`, JSON.stringify(loc)); } catch (e) { /* localStorage no disponible */ }
}
function restoreLastLocation() {
  const saved = loadLastLocation();
  if (saved && saved.mode === "project" && saved.projectId) {
    if (saved.view) currentView = saved.view;
    selectProject(saved.projectId);
  } else if (saved && saved.mode === "timeline") {
    selectTimeline();
  } else if (saved && saved.mode === "archive") {
    selectArchive();
  } else if (saved && saved.mode === "trash") {
    selectTrash();
  } else if (saved && saved.mode === "orders") {
    selectOrders(); // v86: comprueba el permiso; sin él cae a «Mis tareas»
  } else if (saved && saved.mode === "parts-viewer") {
    selectPartsViewer(); // v90: igual: comprueba el permiso; sin él cae a «Mis tareas»
  } else if (saved && saved.mode === "metrics") {
    // selectMetrics() ya comprueba el rol antes de aplicar el modo — por
    // si la cuenta dejó de ser admin desde la última vez que se guardó
    // esta ubicación, cae a "Mis tareas" en vez de dejar a alguien sin
    // permisos aterrizando en un panel que ya no le corresponde.
    selectMetrics();
  } else {
    selectMyTasks();
  }
}

let unsubProjects = null;
let unsubArchivedProjects = null;
let unsubTrash = null;
let unsubUsers = null;
let unsubMyTasks = null;
let unsubTags = null;
let unsubCurrentProject = null;
let unsubNotifications = null;
let unsubQuickCreateConfig = null;
let unsubWorkCalendar = null; // v78: meta/workCalendar (festivos y ausencias) — UNA escucha por el store para toda la sesión; repinta las vistas que marcan festivos/ausencias
let unsubDriveConfig = null; // v68: meta/driveStorage → drive-service.js (no repinta nada: el modal de tarea lo lee al abrirse)
let hasRestoredLocation = false; // solo se restaura la sección al arrancar una vez por sesión — ver restoreLastLocation()
let hasAnnouncedNews = false; // v67: se avisa de las novedades como mucho una vez por sesión — ver announceNews()
// v108: la copia de seguridad semanal en Drive la lanza el primer administrador que entra cuando toca (ver backup-service.js)
function scheduleAutoBackup() {
  setTimeout(async () => {
    try {
      const { whenDriveConfigReady } = await import("./drive-service.js");
      await whenDriveConfigReady(15000);
      const { getBackupService } = await import("./backup-service.js");
      const service = await getBackupService();
      let announced = false;
      const r = await service.runIfDue({
        uid: currentUser.uid, name: currentUser.name || currentUser.email || "",
        onProgress: (p) => { if (!announced && p.stage !== "start") { announced = true; showToast("Copia de seguridad semanal en marcha (puedes seguir trabajando)…"); } },
      });
      if (r.ok) showToast("Copia de seguridad semanal hecha ✓", "success");
      else if (!r.skipped && r.error) showToast(`La copia de seguridad semanal ha fallado: ${r.error}`, "error");
    } catch (e) { console.error("copia automática:", e); }
  }, 90 * 1000);
}
let hasPurgedTrash = false; // v67: un admin purga lo caducado de la papelera como mucho una vez por sesión
let hasSeededExclusiveProjects = false; // mismo criterio (v55): el sembrado de secciones exclusivas se intenta como mucho una vez por sesión — ver ensureExclusiveProjectsSeeded()
let hasMigratedCodes = false; // v82: la migración de IDs XXXYY → YYXXX se intenta como mucho una vez por sesión (y solo un admin) — ver migrateLegacyCodesToYYXXX()

/**
 * v82: pasa los IDs del formato antiguo (XXXYY, `00126`) al nuevo (YYXXX, `26001`) en proyectos, ofertas y
 * Papelera —y renombra en segundo plano sus carpetas de Drive— la primera vez que entra un admin con esta
 * versión; después, lo único que cuesta es leer la marca `formatVersion` de `meta/projectCounter`. Va DESPUÉS
 * del sembrado de Ofertas (para encontrar su campo Ubicación) y nunca impide arrancar: un fallo solo
 * queda en la consola y se reintenta en la próxima entrada de un admin.
 */
async function runCodeMigration(allProjects) {
  if (hasMigratedCodes || !currentUser || currentUser.role !== "admin") return;
  hasMigratedCodes = true;
  try {
    const offersProject = (allProjects || []).find((p) => p.exclusiveKey === "ofertas") || null;
    await migrateLegacyCodesToYYXXX({ offersProject });
  } catch (e) {
    console.error("migrateLegacyCodesToYYXXX:", e);
  }
}

// v87: los proyectos de Automoción que seguían con la carpeta pasan al coche en Firestore. Como mucho una vez por sesión,
// solo un admin, idempotente (ver migrateAutomotiveProjectIcons). Si falla, no pasa nada: projectIcon() ya enseña el coche.
let hasMigratedAutomotiveIcons = false;
async function runAutomotiveIconMigration(allProjects) {
  if (hasMigratedAutomotiveIcons || !currentUser || currentUser.role !== "admin") return;
  hasMigratedAutomotiveIcons = true;
  try {
    await migrateAutomotiveProjectIcons(allProjects);
  } catch (e) {
    console.error("migrateAutomotiveProjectIcons:", e);
  }
}

function showApp() { loadingScreen.classList.add("hidden"); authScreen.classList.add("hidden"); appShell.classList.remove("hidden"); passwordToggles.forEach((t) => t.hide()); } // v95: al entrar, la contraseña tecleada no se queda a la vista
function showAuth() { loadingScreen.classList.add("hidden"); appShell.classList.add("hidden"); authScreen.classList.remove("hidden"); authIntro.play(); } // v99: la animación del logo arranca la primera vez que se ve el acceso

// La campana es un elemento fijo (ver index.html) que nunca se repinta por
// modo, así que su clic se conecta una sola vez aquí — no en renderShell().
notifBellEl.addEventListener("click", () => toggleNotifPanel(notifBellEl, notifPanelOptions()));

// Lo que necesita el panel de notificaciones (y, desde el aviso grande, su
// botón "Ver notificaciones") para abrir cosas — se lee `notifications` en
// el momento de llamar, no ahora, para que sea siempre la lista actual.
function notifPanelOptions() {
  return { notifications, onOpenTask: openTask, onOpenProject: openProjectFromNotification, onOpenNews: openNewsFromNotification };
}

// Una notificación de novedades (v67) abre el modal con las versiones que cubre.
function openNewsFromNotification(n) {
  openWhatsNewModal({ releases: releasesBetween(RELEASES, n.newsFrom || n.newsId, n.newsId) });
}

// El aviso del sistema (browser-notifications.js) espera un instante a que
// termine una racha de llegadas antes de salir: asignar 15 tareas a mano con
// la selección múltiple crea 15 avisos sueltos, que pueden llegar de uno en
// uno en menos de un segundo, y sin esta espera el sistema sonaría 15 veces
// — así suena una, ya con el total. (El aviso grande de dentro de la app no
// lo necesita: se actualiza en su sitio, sin sonido.)
const showSystemNotificationSoon = debounce((uid, items) => {
  if (currentUser && currentUser.uid === uid) showAssignmentSystemNotification(uid, items, { onClick: runNewAssignmentsPrimaryAction });
}, 800);

/**
 * Ir al proyecto de un aviso de "Nueva cabina" (varias tareas de golpe, ver
 * notifyBulkAssignment en notifications.js). Si el proyecto ya no existe o
 * se archivó desde entonces, en vez de dejar la pantalla en blanco se avisa.
 */
function openProjectFromNotification(projectId) {
  if (!projects.find((p) => p.id === projectId)) {
    showToast("Ese proyecto ya no está disponible.", "error");
    return;
  }
  selectProject(projectId);
}

// El script embebido al principio de index.html ya pinta el tema cacheado
// de este navegador antes del primer fotograma (para no dar un parpadeo);
// esto solo confirma lo mismo dentro del módulo. En cuanto se resuelva la
// sesión, más abajo, se reconcilia con lo que diga la cuenta de verdad.
applyTheme(getCachedTheme());

onAuthChange((profile, message) => {
  currentUser = profile;
  // v81: un modo «workload» guardado de antes en este navegador (chusy_timeline_mode) no puede abrir la
  // carga por persona a quien no tiene permiso: se vuelve a «project». (El modo de esta versión es solo de sesión.)
  try { if (profile && !canViewWorkload(profile) && localStorage.getItem("chusy_timeline_mode") === "workload") localStorage.setItem("chusy_timeline_mode", "project"); } catch { /* sin localStorage */ }
  timelineGroupBy = resolveTimelineGroupBy(profile, timelineGroupBy);
  // La cuenta manda en cuanto se conoce (puede diferir de la caché de
  // este navegador si la persona cambió el tema desde otro dispositivo);
  // sin sesión, nos quedamos con lo último aplicado en este navegador.
  applyTheme(profile ? profile.theme : getCachedTheme());
  if (!profile) {
    cleanup();
    showAuth();
    if (message) showToast(message, "error"); // p.ej. cuenta eliminada por un admin — ver auth.js
    return;
  }
  showApp();
  bootstrap();
});

function cleanup() {
  renderScheduler.cancel(); // v97: nada pendiente de la cuenta que sale
  [unsubProjects, unsubArchivedProjects, unsubTrash, unsubUsers, unsubMyTasks, unsubTags, unsubCurrentProject, unsubNotifications, unsubQuickCreateConfig, unsubDriveConfig, unsubWorkCalendar, unsubOrdersAccess, unsubOrdersPending, unsubPartsViewerAccess, unsubCadParts].forEach((fn) => fn && fn());
  taskLoader.stopAll();
  store.stopAll(); // v73: por si acaso, que no quede en memoria nada de la cuenta que sale
  unsubProjects = unsubArchivedProjects = unsubTrash = unsubUsers = unsubMyTasks = unsubTags = unsubCurrentProject = unsubNotifications = unsubQuickCreateConfig = unsubDriveConfig = unsubWorkCalendar = unsubOrdersAccess = unsubOrdersPending = unsubPartsViewerAccess = unsubCadParts = null; cadPartsEntries = [];
  ordersAllowed = [...DEFAULT_ORDERS_GROUPS]; ordersViewState = emptyOrdersState(); ordersPendingTasks = []; ordersPendingSubscribed = false; // v86
  partsViewerAllowed = [...DEFAULT_PARTS_VIEWER_GROUPS]; partsViewerState = emptyPartsState(); // v90
  stopMeshService(); // v103: ni cálculos de mallas ni escucha de subidas de la cuenta que sale
  resetDriveService(); // v68: fuera el permiso de Drive y las miniaturas de la cuenta que sale
  resetWorkCalendar(); // v78: y el calendario laboral de la cuenta que sale
  projects = []; rawProjects = []; prevActiveProjectIds = null; projectsLoaded = false; archivedProjects = []; archivedProjectsLoaded = false; trashItems = null; teamMembers = []; myTasks = []; myTasksLoaded = false; tagsRegistry = []; notifications = [];
  sessionUid = null; searchLoadPending = false; metricsDepartmentFilter = "";
  currentProjectId = null; currentProject = null; currentTasks = []; mode = "project";
  activeFilters = {}; searchText = ""; sortState = { column: null, direction: "asc" }; resetMyTasksViewFilters(); // v93
  quickCreateEnabled = false;
  hasRestoredLocation = false; // si otra persona inicia sesión en este navegador, que recupere SU última sección, no la de quien salió
  hasSeededExclusiveProjects = false;
  hasMigratedCodes = false;
  hasPurgedTrash = false;
  hasAnnouncedNews = false;
  removeBulkToolbar();
  resetNotificationUi();
  notifBellEl.hidden = true;
  stopOutlookListener(); // v61: ya no hay sesión que atienda las ofertas de Outlook
}

function bootstrap() {
  // v61: mientras Chusy esté abierto con la sesión iniciada, atiende las
  // ofertas que deje la macro de Outlook (idempotente: bootstrap() se repite
  // con cada cambio del perfil y la escucha no se reinicia — ver outlook-listener.js).
  startOutlookListener({ user: currentUser, getCommercialOptions, authEmail: auth.currentUser && auth.currentUser.email });
  notifBellEl.hidden = false;

  // v66: bootstrap() se repite con cada cambio del perfil (cambiar el ancho u
  // orden de una columna, el tema, el departamento o el rol desde un admin…) y
  // hasta ahora cada repetición CERRABA y volvía a ABRIR todas las escuchas de
  // abajo — con lo que Firestore volvía a cobrar la lista de proyectos, de
  // personas, las etiquetas, los avisos y todas las tareas de «Mis tareas» en
  // cada clic de columna. Ahora las escuchas se abren una sola vez por cuenta; en
  // las repeticiones solo se aplica el perfil nuevo: se vuelve a filtrar la
  // lista de proyectos con el departamento/rol de ahora y se repinta.
  // v74: si llega OTRA cuenta sin que la anterior haya cerrado sesión antes, se limpia todo
  // (escuchas, store, listas) como al cerrar sesión: nada de la cuenta anterior se queda en memoria.
  if (sessionUid && sessionUid !== currentUser.uid) cleanup();
  if (sessionUid === currentUser.uid) {
    syncOrdersPendingSubscription(); // v86: un cambio de rol o de departamento abre o cierra la consulta del contador de «Pedidos»
    if (projectsLoaded) handleProjectsList(rawProjects); // (ya repinta)
    else renderShell();
    return;
  }
  sessionUid = currentUser.uid;

  if (unsubUsers) unsubUsers();
  unsubUsers = subscribeToAllUsers((users) => { teamMembers = users; requestRender(); });

  if (unsubNotifications) unsubNotifications();
  unsubNotifications = subscribeToNotifications(
    currentUser.uid,
    (list) => {
      notifications = list;
      updateNotifBell(notifDotEl, notifications);
    },
    (arrived) => {
      // v67: las novedades de Chusy se avisan aparte (toast al crearlas, ver más
      // abajo) — el aviso grande y el del sistema son para TAREAS ASIGNADAS.
      // v69: y solo las SIN LEER: un aviso recién llegado nunca nace leído, así que
      // uno leído que aparezca aquí es de los de siempre y no merece aviso. (La
      // causa de que llegaran de golpe estaba en subscribeToNotifications; esto es
      // un seguro por si alguna vez Firestore vuelve a entregar los viejos.)
      const newOnes = arrived.filter((n) => n.type !== NOTIF_TYPE_NEWS && !n.read);
      if (!newOnes.length) return;
      // Aviso grande dentro de la app (siempre) + aviso del sistema fuera de
      // ella (solo si la persona lo activó en "Mi cuenta" y no tiene Chusy
      // delante) — con la lista ACUMULADA del aviso grande, para que varias
      // llegadas seguidas se resuman en uno en vez de apilarse.
      const shown = showNewAssignmentsPopup(newOnes, {
        onOpenTask: openTask,
        onOpenProject: openProjectFromNotification,
        onOpenPanel: () => openNotifPanel(notifBellEl, notifPanelOptions()),
      });
      if (currentUser) showSystemNotificationSoon(currentUser.uid, shown);
    }
  );

  // Novedades de Chusy (v67): una vez por sesión. Si a esta persona le quedan
  // versiones por ver, se le escribe UNA notificación (la campana se enciende
  // sola) y se le avisa con un toast para que la busque. Esta parte de bootstrap()
  // solo se ejecuta una vez por cuenta (ver el «return» de arriba), así que el
  // cambio de perfil que hace el propio aviso al apuntar `newsSeen` no la repite;
  // la marca `hasAnnouncedNews` queda como segunda barrera.
  if (!hasAnnouncedNews) {
    hasAnnouncedNews = true;
    announceNews(currentUser, RELEASES)
      .then((result) => { if (result) showToast("🆕 Hay novedades en Chusy · míralas en la campana 🔔"); })
      .catch((e) => console.error("announceNews:", e));
  }

  if (unsubTags) unsubTags();
  unsubTags = subscribeToAllTags((tags) => { tagsRegistry = tags; requestRender(); schedulePruneOrphanTags(); });

  if (unsubQuickCreateConfig) unsubQuickCreateConfig();
  unsubQuickCreateConfig = subscribeToQuickCreateConfig((cfg) => { quickCreateEnabled = !!cfg.enabled; requestRender(); });

  // v68: archivos en Google Drive — el ajuste del equipo (meta/driveStorage).
  // Solo se vuelca al servicio; no hace falta repintar nada.
  if (unsubDriveConfig) unsubDriveConfig();
  unsubDriveConfig = subscribeToDriveConfig((cfg) => setDriveConfig(cfg));
  // v103: mallas 3D precalculadas para las tablets (3.37). Quien suba un STEP desde un ordenador calcula su malla, y el administrador repasa lo ya subido al entrar.
  startMeshService({ isAdmin: currentUser.role === "admin" });

  // v78: festivos y ausencias (meta/workCalendar). Una sola escucha para toda la
  // sesión (la ventana de gestión reutiliza esta misma por el store). Repinta
  // porque el Calendario y la Línea de tiempo marcan festivos y avisos.
  if (unsubWorkCalendar) unsubWorkCalendar();
  unsubWorkCalendar = subscribeToWorkCalendar(() => requestRender());

  // v86: quién ve «Pedidos» (meta/ordersAccess). Al llegar (o cambiar) se repinta, y se abre o se cierra la consulta del contador.
  if (unsubOrdersAccess) unsubOrdersAccess();
  unsubOrdersAccess = subscribeToOrdersAccess((groups) => { ordersAllowed = groups; syncOrdersPendingSubscription(); requestRender(); });
  syncOrdersPendingSubscription();

  // v90: quién ve «Visualizador de piezas» (meta/partsViewerAccess). Al llegar (o cambiar) se repinta; no tiene consulta propia.
  if (unsubPartsViewerAccess) unsubPartsViewerAccess();
  unsubPartsViewerAccess = subscribeToPartsViewerAccess((groups) => { partsViewerAllowed = groups; requestRender(); });

  if (unsubMyTasks) unsubMyTasks();
  unsubMyTasks = subscribeToMyTasks(currentUser.uid, (tasks) => { myTasks = tasks; myTasksLoaded = true; requestRender(); schedulePruneOrphanTags(); });

  if (unsubProjects) unsubProjects();
  unsubProjects = subscribeToAllProjects((allProjects) => {
    rawProjects = allProjects;
    projectsLoaded = true;
    handleProjectsList(allProjects);
  });

  // Solo una vez por sesión: aterriza en la última sección que esta
  // persona visitó en este navegador, en vez de forzar siempre el primer
  // proyecto de la lista (ver restoreLastLocation).
  if (!hasRestoredLocation) {
    hasRestoredLocation = true;
    restoreLastLocation();
  }
}

/**
 * Lo que se hace cada vez que llega la lista de proyectos — y, desde la v66,
 * también cuando solo cambia el perfil (ver bootstrap()): recibe la lista SIN
 * filtrar y deja en `projects` la que esta cuenta puede ver.
 */
function handleProjectsList(allProjects) {
  // v55: filtrado por departamento ANTES de guardarlo en `projects` — el
  // único sitio donde se hace esta comprobación, así que todo lo que se
  // alimenta de esta variable (barra lateral, buscador, línea de tiempo
  // global, filtros por proyecto...) ya solo ve las secciones
  // exclusivas a las que esta cuenta tiene acceso, sin repetir la
  // comprobación en cada uno de esos sitios — ver isProjectVisibleToUser
  // en data/projects.js.
  projects = allProjects.filter((p) => isProjectVisibleToUser(p, currentUser));
  // v75: se apunta qué proyectos estaban activos ANTES de esta instantánea (y se deja ya anotada la
  // de ahora) para decidir más abajo si hay que sacar a la persona del proyecto que tiene abierto.
  const prevActiveIds = prevActiveProjectIds;
  prevActiveProjectIds = new Set(allProjects.map((p) => p.id));
  // v66: solo Ofertas (y lo que ya se pidió); ver task-loader.js. v73: el proyecto que se está
  // viendo no se suelta aunque no esté en la lista (uno archivado abierto desde «Archivo»).
  taskLoader.syncProjects(projects, isOffersProject, currentProjectId ? [currentProjectId] : []);
  // Purga de la papelera (v67): sin servidor que lo haga, el primer snapshot de
  // proyectos de una sesión de admin borra para siempre lo que lleva más de 30
  // días en la papelera. Solo un admin puede borrar lo de todo el mundo. Va antes
  // del posible «return» de abajo para que no dependa de en qué proyecto se esté.
  if (!hasPurgedTrash && currentUser.role === "admin") {
    hasPurgedTrash = true;
    purgeExpiredTrash().catch((e) => console.error("purgeExpiredTrash:", e));
    scheduleAutoBackup();
  }
  if (shouldLeaveOpenProject(allProjects, prevActiveIds)) {
    // El proyecto que se tenía abierto ya no está disponible: se archivó o se eliminó mientras se
    // miraba, o (v55) es una sección exclusiva a la que esta cuenta ya no tiene acceso. Igual que si
    // no hubiera nada guardado, el destino por defecto es "Mis tareas".
    selectMyTasks();
    return;
  }
  // Sembrado de secciones exclusivas (v55) — como mucho una vez por
  // sesión, y solo si esta cuenta es admin (así dos admins con sesión
  // abierta a la vez no intentan crear cada uno su propia copia de
  // Ofertas con el mismo primer snapshot). Se comprueba contra
  // allProjects SIN filtrar: cualquier cuenta activa ya puede LEER un
  // proyecto exclusivo aunque su departamento no la deje VERLO en la
  // interfaz (ver isProjectVisibleToUser), así que mirar la lista sin
  // filtrar es lo correcto para decidir si ya existe.
  if (!hasSeededExclusiveProjects && currentUser.role === "admin") {
    hasSeededExclusiveProjects = true;
    ensureExclusiveProjectsSeeded(allProjects, currentUser.uid)
      .catch((e) => console.error("ensureExclusiveProjectsSeeded:", e))
      .then(() => runCodeMigration(allProjects))
      .then(() => runAutomotiveIconMigration(allProjects));
  }
  renderShell();
}

/**
 * v75: ¿hay que sacar a la persona del proyecto que tiene abierto (a «Mis tareas»)? Se llama cada vez
 * que llega la lista de proyectos ACTIVOS (`allProjects`, sin filtrar por departamento; `projects` ya
 * es la filtrada) y `prevActiveIds` son los ids activos de la instantánea anterior (null si es la
 * primera). Un proyecto abierto puede no estar en `projects` por tres motivos distintos:
 *   · es de una sección exclusiva a la que esta cuenta no tiene acceso: está entre los activos pero no
 *     se puede ver → se sale siempre (también al restaurar «la última sección» al entrar);
 *   · estaba entre los activos en la instantánea anterior y ya no: alguien lo archivó o lo eliminó
 *     mientras se miraba (v55/v66, como hasta ahora) → se sale;
 *   · NUNCA estuvo entre los activos: se abrió ya archivado (desde «Archivo», o era la última sección
 *     recordada) → se queda. Antes de la v75 el primer cambio de CUALQUIER proyecto activo —de
 *     cualquier persona— expulsaba a «Mis tareas» a quien estaba consultando uno archivado. Su
 *     suscripción de tareas y la del propio proyecto siguen abiertas (taskLoader.syncProjects
 *     recibe el proyecto abierto como `keepIds`; subscribeToProject lo lee del store) hasta que
 *     navegue a otro sitio, y si el proyecto se elimina del todo, subscribeToProject avisa con `null`
 *     (ver selectProject).
 */
function shouldLeaveOpenProject(allProjects, prevActiveIds) {
  if (mode !== "project" || !currentProjectId) return false;
  if (projects.some((p) => p.id === currentProjectId)) return false; // sigue activo y visible
  if (allProjects.some((p) => p.id === currentProjectId)) return true; // activo, pero esta cuenta ya no lo ve
  return !!prevActiveIds && prevActiveIds.has(currentProjectId); // acaba de dejar de estar activo
}

function selectProject(projectId) {
  const fromAnotherMode = mode !== "project";
  mode = "project";
  saveLastLocation({ mode: "project", projectId, view: currentView });
  if (projectId === currentProjectId) {
    // v59: volver a Ofertas desde otra sección (Mis tareas, por ejemplo) sin
    // haber abierto otro proyecto entre medias: `activeFilters` es ahora el
    // de esa otra sección, y hay que recuperar los filtros recordados de
    // Ofertas. En los demás proyectos esto sigue como antes.
    if (fromAnotherMode && isOffersProjectId(projectId)) { activeFilters = loadOffersFilters(); searchText = ""; }
    renderShell();
    return;
  }
  currentProjectId = projectId;
  activeFilters = isOffersProjectId(projectId) ? loadOffersFilters() : {};
  searchText = "";
  sortState = loadSortState(`project:${projectId}`);
  if (unsubCurrentProject) unsubCurrentProject();

  // v73: UNA sola suscripción a las tareas del proyecto, la del cargador (que la
  // mantiene escuchada hasta cerrar la sesión: al volver a este proyecto no se
  // vuelve a bajar entero). Antes se abría además otra aquí, con su propia copia
  // en memoria (`currentTasks`). Si el proyecto ya se escucha, no se abre nada y
  // el aviso de onChange llega al instante con lo que hay en memoria (si no
  // llega, es que aún no ha contestado: las tareas entrarán por onChange).
  taskLoader.ensureProject(projectId);
  syncCurrentTasks();
  // v74: el proyecto sale del store (la lista de proyectos ya lo tiene al día), así que
  // el aviso suele llegar AQUÍ MISMO, con las tareas ya cambiadas arriba: el primer
  // pintado ya es el del proyecto nuevo con sus tareas, sin un cuadro intermedio.
  unsubCurrentProject = subscribeToProject(projectId, (project) => {
    currentProject = project;
    // v75: el proyecto que se está viendo ha dejado de existir (p. ej. alguien eliminó uno ARCHIVADO
    // que se tenía abierto; uno activo lo atrapa antes handleProjectsList). Antes quedaba el cuadro
    // vacío «Sin proyecto» sin más; ahora se vuelve a «Mis tareas» y se avisa.
    if (!project && mode === "project" && currentProjectId === projectId) {
      showToast("Ese proyecto ya no existe.", "error");
      selectMyTasks();
      return;
    }
    requestRender(); // v97: suele llegar aquí mismo (store) y justo debajo se repinta a mano: así no se pinta dos veces
  });
  renderShell();
}

/** v90: ¿esta cuenta ve «Visualizador de piezas»? (admin siempre; el resto, según los grupos de meta/partsViewerAccess). */
function canSeePartsViewer() {
  return !!currentUser && canViewPartsViewer(currentUser, partsViewerAllowed);
}

/** v90: único punto de entrada al modo «Visualizador de piezas» (restoreLastLocation y la barra lateral): sin permiso cae a «Mis tareas». */
function selectPartsViewer() {
  if (!canSeePartsViewer()) { selectMyTasks(); return; }
  mode = "parts-viewer";
  saveLastLocation({ mode: "parts-viewer" });
  activeFilters = {};
  searchText = "";
  taskLoader.ensureAll(); // «Visualizador de piezas» busca en los adjuntos de las tareas de todos los proyectos
  renderShell();
}

/** v86: ¿esta cuenta ve «Pedidos»? (admin siempre; el resto, según los grupos de meta/ordersAccess). */
function canSeeOrders() {
  return !!currentUser && canViewOrders(currentUser, ordersAllowed);
}

/**
 * v86: la consulta de pedidos pendientes (alimenta el contador de la barra lateral sin cargar todas las tareas, ver
 * subscribeToOrdersPending) solo está abierta mientras la cuenta puede ver «Pedidos»: se abre al ganar el permiso y se cierra al perderlo.
 */
function syncOrdersPendingSubscription() {
  const should = canSeeOrders();
  if (should && !ordersPendingSubscribed) {
    ordersPendingSubscribed = true;
    unsubOrdersPending = subscribeToOrdersPending((tasks) => { ordersPendingTasks = tasks; if (mode === "orders") requestRender(); else renderSidebarOnly(); });
  } else if (!should && ordersPendingSubscribed) {
    if (unsubOrdersPending) unsubOrdersPending();
    unsubOrdersPending = null; ordersPendingSubscribed = false; ordersPendingTasks = [];
  }
}

/** v86: todas las tareas de proyecto que se conocen ahora (las ya cargadas + los pedidos pendientes de la consulta del contador), sin repetir. */
function getKnownProjectTasks() {
  const seen = new Map();
  [...ordersPendingTasks, ...getAllProjectTasksDeduped()].forEach((t) => seen.set(t.id, t));
  return [...seen.values()];
}

/** v86: lo que sugiere el campo «Proveedor» (modal de tarea, relevo de Compra/Pedido y vista «Pedidos»): los ya escritos en cualquier tarea cargada. */
function getSupplierOptions() {
  return collectSupplierOptions([...getKnownProjectTasks(), ...myTasks, ...currentTasks]);
}
setSuggestProvider("supplier", getSupplierOptions);
setSuggestUserProvider(() => (currentUser ? currentUser.uid : null)); // v93: lo que cada persona quita de las sugerencias es suyo

/** v86: contador de la barra lateral = pedidos «Pendientes de pedir» de los proyectos activos. */
function getOrdersPendingCount() {
  if (!canSeeOrders()) return 0;
  return pendingOrdersCount(getKnownProjectTasks(), { projects, offersProjectId: (getOffersProject() || {}).id });
}

/** Único punto de entrada al modo «Pedidos» (restoreLastLocation y la barra lateral): sin permiso cae a «Mis tareas». */
function selectOrders() {
  if (!canSeeOrders()) { selectMyTasks(); return; }
  mode = "orders";
  saveLastLocation({ mode: "orders" });
  activeFilters = {};
  searchText = "";
  taskLoader.ensureAll(); // v66: «Pedidos» recoge tareas de todos los proyectos
  renderShell();
}

function selectMyTasks() {
  mode = "mytasks";
  saveLastLocation({ mode: "mytasks" });
  activeFilters = loadMyTasksFilters();
  searchText = "";
  sortState = loadSortState("mytasks");
  renderShell();
}

function selectTimeline() {
  mode = "timeline";
  saveLastLocation({ mode: "timeline" });
  activeFilters = {};
  searchText = "";
  taskLoader.ensureAll(); // v66: la línea global es de las pocas vistas que necesitan las tareas de todos los proyectos
  renderShell();
}

function selectArchive() {
  mode = "archive";
  saveLastLocation({ mode: "archive" });
  ensureArchivedProjects();
  renderShell();
}

/**
 * Papelera (v67). La suscripción a `trash` no se abre al arrancar — la papelera
 * no le cuesta lecturas a nadie hasta que se entra en ella — sino aquí, la primera
 * vez; después se queda abierta hasta cerrar sesión (cleanup).
 */
function selectTrash() {
  if (!unsubTrash && currentUser) {
    unsubTrash = subscribeToTrash({ uid: currentUser.uid, isAdmin: currentUser.role === "admin" }, (list) => {
      trashItems = list;
      if (mode === "trash") requestRender();
    });
  }
  mode = "trash";
  saveLastLocation({ mode: "trash" });
  renderShell();
}

async function restoreFromTrash(item) {
  try {
    const r = await restoreTrashItem(item, { user: currentUser });
    if (!r.ok) {
      showToast(r.reason === "exclusive-exists" ? "No se puede restaurar: ya hay una sección nueva con ese mismo nombre y quedarían duplicadas." : "No se pudo restaurar.", "error");
      return;
    }
    showToast(trashRestoreMessage({
      tasks: r.kind === "task" ? 1 : 0,
      projects: r.kind === "project" ? 1 : 0,
      projectTasks: r.kind === "project" ? r.restoredTasks : 0,
      notes: r.notes,
    }));
  } catch (err) {
    console.error(err);
    showToast("No se pudo restaurar. Inténtalo de nuevo.", "error");
  }
}

async function purgeFromTrash(items) {
  try {
    await purgeTrashItems(items, { isAdmin: currentUser.role === "admin" });
    showToast(items.length === 1 ? "Eliminado para siempre." : `${items.length} elementos eliminados para siempre.`);
  } catch (err) {
    console.error(err);
    showToast("No se pudo eliminar. Inténtalo de nuevo.", "error");
  }
}

// Eliminar un proyecto archivado desde la vista de Archivo: a la papelera, con «Deshacer».
async function deleteArchivedProject(id) {
  const project = archivedProjects.find((p) => p.id === id);
  if (!project) return;
  try {
    const { trashId } = await trashProject(project, { user: currentUser });
    offerUndoForTrash("Proyecto eliminado · 30 días en la Papelera.", [trashId], currentUser);
  } catch (err) {
    console.error(err);
    showToast(trashFailureMessage(err && err.code, 1, "project"), "error");
  }
}

/**
 * v66: la lista de proyectos archivados solo se pide al entrar en Archivo (antes
 * se bajaba entera en cada inicio de sesión aunque nadie la abriera). Se queda
 * escuchada hasta cerrar la sesión.
 */
function ensureArchivedProjects() {
  if (unsubArchivedProjects) return;
  unsubArchivedProjects = subscribeToArchivedProjects((list) => {
    archivedProjects = list;
    archivedProjectsLoaded = true;
    if (mode === "archive") requestRender();
  });
  // Si la consulta fallara (el callback de error solo escribe en la consola),
  // no dejar la pantalla en «Cargando…» para siempre.
  setTimeout(() => {
    if (archivedProjectsLoaded || !unsubArchivedProjects) return;
    archivedProjectsLoaded = true;
    if (mode === "archive") requestRender();
  }, 10000);
}

/** Aviso de «cargando» dentro del contenido principal, con los estilos de siempre (sin CSS nuevo). */
function loadingStateHtml(text) {
  return `<div class="empty-state" role="status"><p>${text}</p><div class="skeleton" aria-hidden="true"><span></span><span></span><span></span></div></div>`; // v97: el esqueleto da sensación de avance mientras llegan los datos
}

/**
 * Único punto de entrada al modo "metrics" — restoreLastLocation() y el
 * clic del botón de la barra lateral (que ya solo existe en el DOM para
 * admin y Revisor, ver sidebar.js) pasan los dos por aquí, así que la
 * comprobación de rol solo hace falta escribirla una vez.
 */
function selectMetrics() {
  if (!canViewMetrics(currentUser)) { selectMyTasks(); return; } // v81: admin, Revisor y Responsables de Departamento
  mode = "metrics";
  saveLastLocation({ mode: "metrics" });
  taskLoader.ensureAll(); // v66: Métricas cuenta las tareas de todos los proyectos
  renderShell();
}

function setTimelineZoom(zoom) {
  timelineZoom = zoom;
  if (mode === "timeline") renderShell();
  else renderMain();
}

function toggleTimelineHolidays() {
  timelineShowHolidays = !timelineShowHolidays;
  if (mode === "timeline") renderShell();
  else renderMain();
}

function setTimelineGroupBy(groupBy) {
  // v81: «Persona (carga)» solo para admin y Responsables de Departamento.
  timelineGroupBy = resolveTimelineGroupBy(currentUser, groupBy);
  renderShell();
}

function setTimelineDepartmentFilter(value) {
  timelineDepartmentFilter = value || "";
  renderShell();
}

function setTimelineViewMode(viewMode) {
  timelineViewMode = viewMode;
  if (mode === "timeline") renderShell();
  else renderMain();
}

function toggleTimelineSectionExpanded(sectionKey) {
  if (timelineExpandedSections.has(sectionKey)) timelineExpandedSections.delete(sectionKey);
  else timelineExpandedSections.add(sectionKey);
  if (mode === "timeline") renderShell();
  else renderMain();
}

function handleFilterChange(key, newSet) {
  activeFilters = { ...activeFilters, [key]: newSet };
  if (mode === "mytasks") saveMyTasksFilters(activeFilters);
  if (mode === "project" && isOffersProjectId(currentProjectId)) saveOffersFilters(activeFilters);
  if (mode === "project") renderMain();
  else renderShell();
}

/**
 * El cuadro de búsqueda de la barra de filtros llama aquí en cada
 * pulsación (con un pequeño retardo, ver filter-bar.js). A propósito NO
 * pasa por renderShell()/renderMain() enteros — esos vuelven a construir
 * la propia barra de filtros con innerHTML, lo que destruiría y
 * recrearía el <input> en cada letra y le haría perder el foco a media
 * escritura. En su lugar, cada modo tiene su propia función "…Content()"
 * que solo toca la lista de tareas de debajo (y, en Mis tareas, el
 * contador del topbar) — la barra de filtros ya no se vuelve a tocar
 * hasta el siguiente cambio de chip, proyecto o sección.
 */
function handleSearchTextChange(text) {
  searchText = text;
  if (mode === "project") renderProjectContent();
  else if (mode === "mytasks") renderMyTasksContent();
  else if (mode === "timeline") renderTimelineContent();
}

function handleSortChange(column) {
  sortState = column === sortState.column
    ? { column, direction: sortState.direction === "asc" ? "desc" : "asc" }
    : { column, direction: "asc" };
  // Se guarda en la cuenta para la próxima vez (por ámbito: este proyecto,
  // o Mis tareas) — sin esperar a que termine, igual que ya hace el ancho
  // de columna al arrastrar (ver wireColumnResize en table-columns.js). Solo
  // se llama aquí estando en "project" o "mytasks" (los únicos dos modos
  // con tabla ordenable), así que currentProjectId ya está relleno cuando
  // hace falta.
  const scopeKey = mode === "mytasks" ? "mytasks" : `project:${currentProjectId}`;
  setSortPref(currentUser.uid, scopeKey, sortState);
  if (mode === "project") renderMain();
  else renderShell();
}

/** v85: solo la barra lateral (sin tocar la topbar ni el contenido): la usa renderShell() y el cambio del filtro por sector. */
function renderSidebarOnly() {
  if (!currentUser) return;
  renderSidebar(sidebarEl, {
    projects,
    currentProjectId: mode === "project" ? currentProjectId : null,
    isMyTasksActive: mode === "mytasks",
    isTimelineActive: mode === "timeline",
    isArchiveActive: mode === "archive",
    isTrashActive: mode === "trash",
    showOrders: canSeeOrders(), isOrdersActive: mode === "orders", ordersPendingCount: getOrdersPendingCount(), // v86
    onSelectOrders: () => { selectOrders(); sidebarEl.classList.remove("is-open"); },
    showPartsViewer: canSeePartsViewer(), isPartsViewerActive: mode === "parts-viewer", // v90
    onSelectPartsViewer: () => { selectPartsViewer(); sidebarEl.classList.remove("is-open"); },
    myTasksCount: myTasks.filter((t) => !t.isComplete && !isUpcomingForUser(t, currentUser.uid, (getOffersProject() || {}).id)).length, // v84: lo que aún no me toca no cuenta
    userProfile: currentUser,
    isCollapsed: sidebarCollapsed,
    onToggleCollapse: toggleSidebarCollapse,
    isNavCollapsed: sidebarNavCollapsed,
    onToggleNav: setSidebarNavCollapsed,
    sectorFilter, onSectorFilterChange: setSectorFilter, // v85
    onSelectProject: (id) => { selectProject(id); sidebarEl.classList.remove("is-open"); },
    onSelectMyTasks: () => { selectMyTasks(); sidebarEl.classList.remove("is-open"); },
    onSelectTimeline: () => { selectTimeline(); sidebarEl.classList.remove("is-open"); },
    onSelectArchive: () => { selectArchive(); sidebarEl.classList.remove("is-open"); },
    onSelectTrash: () => { selectTrash(); sidebarEl.classList.remove("is-open"); },
    onSelectMetrics: () => { selectMetrics(); sidebarEl.classList.remove("is-open"); },
    onOpenSearch: () => openSearch(),
    onOpenAccount: () => openAccountModal({ userProfile: currentUser }),
    onOpenWhatsNew: () => openWhatsNewModal({ releases: RELEASES }),
    onOpenTeamAdmin: () => openTeamAdminModal({ teamMembers, currentUser }),
    onOpenDepartmentAccess: () => openDepartmentAccessModal({ exclusiveProjects: projects.filter((p) => p.exclusive), ordersAccess: ordersAllowed, partsViewerAccess: partsViewerAllowed, currentUser }),
    onOpenWorkCalendar: () => openWorkCalendarModal({ currentUser, teamMembers }), // v78: todas las cuentas (solo un admin edita)
    onOpenOutlookBridge: () => openOutlookBridgeModal({ currentUser }),
    onOpenDriveStorage: () => openDriveStorageModal({ currentUser }),
    onOpenBackup: () => openBackupModal({ currentUser }), // v108
    onOpenAsanaImport: () => openAsanaImportModal({ teamMembers, currentUser }),
    onOpenQuickCreateAdmin: () => openQuickCreateAdminModal({ currentUser, quickCreateEnabled, teamMembers }),
    onOpenProjectProperties: (project) => openProjectProperties(project),
    onCreateProject: () =>
      openProjectModal({
        defaultSector: (SECTOR_FILTER_OPTIONS.find((o) => o.key === sectorFilter) || {}).sector || "", // v87: con un filtro de sector activo, el proyecto nuevo nace de ese sector
        onCreate: async (data) => {
          const id = await createProject({ ...data, creatorUid: currentUser.uid });
          showToast("Proyecto creado.");
          selectProject(id);
        },
      }),
    onLogout: () => logOut(),
  });
}

function renderShell() {
  renderScheduler.cancel(); // v97: si había un repintado agrupado pendiente, este ya lo hace
  if (!currentUser) return;

  // La vuelven a poblar la vista de Lista y Mis tareas (cada una al final
  // de su propio render); si el destino es otro modo/vista, queda limpia.
  // Es barato: si sí toca mostrarla, se reconstruye igualmente unas
  // líneas más abajo.
  removeBulkToolbar();

  renderSidebarOnly();
  renderProjectAlert(); // v96

  if (mode === "archive") {
    if (!archivedProjectsLoaded) {
      topbarEl.innerHTML = `<span class="topbar__title">Archivo</span>`;
      filterbarEl.innerHTML = "";
      mainContentEl.innerHTML = loadingStateHtml("Cargando los proyectos archivados…");
      return;
    }
    topbarEl.innerHTML = `<span class="topbar__title">Archivo</span><span class="topbar__count">${archivedProjects.length} ${archivedProjects.length === 1 ? "proyecto" : "proyectos"}</span>`;
    filterbarEl.innerHTML = "";
    renderArchiveView(mainContentEl, {
      archivedProjects,
      onOpenProject: (id) => selectProject(id),
      onOpenProperties: (project) => openProjectProperties(project), // v98: «Propiedades del proyecto» también desde el Archivo
      onUnarchive: (id) => archiveProject(id, false).then(() => showToast("Proyecto restaurado.")),
      onDelete: (id) => deleteArchivedProject(id),
    });
    return;
  }

  if (mode === "trash") {
    const count = Array.isArray(trashItems) ? visibleTrashItems(trashItems).length : null;
    topbarEl.innerHTML = `<span class="topbar__title">Papelera</span>${count === null ? "" : `<span class="topbar__count">${count} ${count === 1 ? "elemento" : "elementos"}</span>`}`;
    filterbarEl.innerHTML = "";
    renderTrashView(mainContentEl, {
      items: trashItems,
      currentUser,
      onRestore: (item) => restoreFromTrash(item),
      onPurge: (item) => purgeFromTrash([item]),
      onEmpty: (items) => purgeFromTrash(items),
    });
    return;
  }

  if (mode === "metrics") {
    // selectMetrics() ya comprueba el rol antes de fijar este modo, pero
    // se repite aquí (segunda comprobación, barata) por si esta cuenta
    // dejó de ser admin/Revisor en mitad de una sesión ya abierta —
    // sidebarEl se repinta más arriba con userProfile.role actualizado en
    // cuanto cambie, así que el botón habría desaparecido, pero el modo en
    // sí podría seguir activo un instante más sin este segundo aviso.
    if (!canViewMetrics(currentUser)) { selectMyTasks(); return; } // v81
    // v77: un admin ve toda la empresa (con selector); el resto, solo su departamento.
    const metricsScope = currentUser.role === "admin" ? "" : metricsScopeFor(currentUser);
    const metricsCountText = currentUser.role === "admin" ? "todos los proyectos" : metricsScope ? `departamento de ${escapeHtml(metricsFilterLabel(metricsScope))}` : "sin departamento";
    topbarEl.innerHTML = `<span class="topbar__title">Métricas</span><span class="topbar__count">${metricsCountText}</span>`;
    filterbarEl.innerHTML = ""; // resumen global, no una lista que filtrar
    // v66: hasta que llegan las tareas de TODOS los proyectos, las cifras saldrían a medias.
    if (!taskLoader.isAllLoaded()) { mainContentEl.innerHTML = loadingStateHtml("Cargando las tareas de todos los proyectos…"); return; }
    renderMetricsView(mainContentEl, {
      tasks: getAllProjectTasksDeduped(), teamMembers, projects, onOpenTask: openTask,
      workCalendar: getWorkCalendar(), // v81: días hábiles de «Salud del flujo»
      currentUser, departmentFilter: metricsDepartmentFilter,
      onChangeDepartmentFilter: (value) => { metricsDepartmentFilter = value; },
    });
    return;
  }

  if (mode === "orders") {
    // v86: sección «Pedidos». Segunda comprobación del permiso (por si lo pierde en mitad de la sesión: el botón ya habría desaparecido).
    if (!canSeeOrders()) { selectMyTasks(); return; }
    filterbarEl.innerHTML = ""; // la barra de búsqueda y los filtros son de la propia vista
    if (!taskLoader.isAllLoaded()) {
      topbarEl.innerHTML = `<span class="topbar__title">Pedidos</span>`;
      mainContentEl.innerHTML = loadingStateHtml("Cargando las tareas de todos los proyectos…");
      return;
    }
    const orderRows = collectOrderRows(getKnownProjectTasks(), { projects, members: teamMembers, offersProjectId: (getOffersProject() || {}).id });
    const pending = orderRows.filter((r) => r.status === "pending").length;
    topbarEl.innerHTML = `<span class="topbar__title">Pedidos</span><span class="topbar__count">${pending} ${pending === 1 ? "pendiente de tramitar" : "pendientes de tramitar"}</span>`;
    renderOrdersView(mainContentEl, {
      rows: orderRows, state: ordersViewState,
      onStateChange: (st) => { ordersViewState = st; }, // solo guarda: la vista repinta por su cuenta (no se pierde el foco al buscar)
      onOpenTask: openTask, currentUser, teamMembers, projects,
      workCalendar: getWorkCalendar(), offersProjectId: (getOffersProject() || {}).id, // v88: festivos sombreados del Cronograma
    });
    return;
  }

  if (mode === "parts-viewer") {
    // v90: «Visualizador de piezas». Segunda comprobación del permiso (por si lo pierde en mitad de la sesión: el botón ya habría desaparecido).
    if (!canSeePartsViewer()) { selectMyTasks(); return; }
    filterbarEl.innerHTML = ""; // el buscador y los filtros son de la propia vista
    if (!taskLoader.isAllLoaded()) {
      topbarEl.innerHTML = `<span class="topbar__title">Visualizador de piezas</span>`;
      mainContentEl.innerHTML = loadingStateHtml("Cargando las tareas de todos los proyectos…");
      return;
    }
    if (!unsubCadParts) unsubCadParts = subscribeToCadParts((entries) => { cadPartsEntries = entries; if (mode === "parts-viewer") requestRender(); });
    const cadParts = buildPartsCatalog(getKnownProjectTasks(), projects, cadPartsEntries);
    topbarEl.innerHTML = `<span class="topbar__title">Visualizador de piezas</span><span class="topbar__count">${cadParts.length} ${cadParts.length === 1 ? "pieza" : "piezas"} con archivos CAD</span>`;
    renderPartsViewerView(mainContentEl, {
      parts: cadParts, state: partsViewerState,
      onStateChange: (st) => { partsViewerState = st; }, // solo guarda: la vista repinta por su cuenta (no se pierde el foco al buscar)
      onOpenTask: openTask, storage: driveService,
      // v93: subir piezas directamente (sin tarea) y borrar las propias (o cualquiera, si eres admin)
      onUpload: () => openPartsUploadModal({ storage: driveService, currentUser, projects }),
      canManagePart: (p) => canManageLibraryEntry({ createdBy: p.createdBy }, currentUser),
      onDeletePart: deleteLibraryPart,
    });
    return;
  }

  if (mode === "mytasks") {
    const filterDefs = buildFilterDefs({ teamMembers, tagsRegistry, projects, includeProject: true, customFieldDefs: currentUser.personalCustomFieldDefs, tasks: myTasks });
    // v93: «Mis tareas» tiene su propio buscador (en la vista, junto a los filtros nuevos); el de esta barra se quita para no tener dos.
    renderFilterBar(filterbarEl, { filterDefs, activeFilters, onChange: handleFilterChange });
    renderMyTasksContent();
    return;
  }

  if (mode === "timeline") {
    topbarEl.innerHTML = `
      <div>
        <span class="topbar__title">Línea de tiempo</span>
        <span class="topbar__count">todos los proyectos</span>
      </div>`;
    const filterDefs = buildFilterDefs({ teamMembers, tagsRegistry, includeStatus: false });
    renderFilterBar(filterbarEl, { filterDefs, activeFilters, onChange: handleFilterChange, searchText, onSearchChange: handleSearchTextChange });
    renderTimelineContent();
    return;
  }

  if (!currentProject) {
    topbarEl.innerHTML = "";
    filterbarEl.innerHTML = "";
    mainContentEl.innerHTML = `
      <div class="empty-state">
        <span class="empty-state__eyebrow">— SIN PROYECTO —</span>
        <h2>${projects.length ? "Selecciona un proyecto" : "Crea tu primer proyecto"}</h2>
        <p>Los proyectos organizan las tareas de tu equipo en secciones. Puedes verlas en lista, tablero, calendario o línea de tiempo.</p>
      </div>`;
    return;
  }

  renderProjectTopbar();
  renderMain();
}

/**
 * Contenido de "Mis tareas" (contador del topbar + la lista de debajo) —
 * separado de la rama "mytasks" de renderShell() para que el buscador por
 * texto (handleSearchTextChange) pueda refrescar SOLO esto sin volver a
 * construir la barra de filtros de al lado (ver el comentario de esa
 * función). Repintar el topbar entero aquí no tiene el mismo problema que
 * la barra de filtros: no tiene ningún campo de texto que pueda perder el
 * foco.
 */
function renderMyTasksContent() {
  // v93: además de los chips de la barra, los filtros ampliados de la propia vista (texto, tipo/proyecto, sector, comercial, etapa, proveedor, etiqueta).
  const offersProjectId = (getOffersProject() || {}).id;
  const chipFiltered = applyTaskFilters(myTasks, activeFilters, "");
  const filteredMyTasks = sortTasks(filterMyTasksItems(chipFiltered, getMyTasksViewFilters(), { projects, offersProjectId }), sortState, { teamMembers, projects });
  const countLabel = filteredMyTasks.length === myTasks.length
    ? `${myTasks.length} ${myTasks.length === 1 ? "tarea" : "tareas"}`
    : `${filteredMyTasks.length} de ${myTasks.length} ${myTasks.length === 1 ? "tarea" : "tareas"}`;

  topbarEl.innerHTML = `
    <div>
      <span class="topbar__title">Mis tareas</span>
      <span class="topbar__count">${countLabel}</span>
    </div>
    <button class="btn btn--primary btn--sm" id="btn-new-personal-task" style="margin-left:auto;">+ Tarea personal</button>`;
  topbarEl.querySelector("#btn-new-personal-task").addEventListener("click", openNewPersonalTask);

  renderMyTasksView(mainContentEl, {
    tasks: filteredMyTasks, allTasks: myTasks, totalCount: myTasks.length, teamMembers, projects, tagsRegistry, sortState,
    onSortChange: handleSortChange, onOpenTask: openTask, currentUser, onFiltersChange: renderMyTasksContent,
  });
}

/** Igual que renderMyTasksContent() pero para la línea de tiempo global — el topbar de este modo es estático, así que aquí solo hace falta la vista. */
function renderTimelineContent() {
  // v66: hasta que llegan las tareas de TODOS los proyectos, los grupos saldrían vacíos o a medias.
  if (!taskLoader.isAllLoaded()) { mainContentEl.innerHTML = loadingStateHtml("Cargando las tareas de todos los proyectos…"); return; }
  // v85: el filtro por sector (el mismo de la barra lateral) deja en la global solo los proyectos del sector elegido.
  const groups = filterProjectsBySector(projects, sectorFilter).map((p) => ({
    id: p.id,
    label: p.name,
    color: p.color,
    icon: effectiveProjectIcon(p), // v87
    // `sections` (además de `tasks`) para que en modo Secciones
    // timeline-view.js pueda repartir las tareas de este proyecto entre
    // sus propias secciones, en vez de agregar el proyecto entero de
    // golpe — ver buildSectionModeGroups en ese archivo.
    sections: p.sections,
    code: p.code || "", // v79: el YYXXX del proyecto, que la carga por persona pinta en cada barra
    tasks: applyTaskFilters((globalTasksByProject[p.id] || []).filter((t) => !t.isComplete), activeFilters, searchText),
  }));
  renderTimelineView(mainContentEl, {
    groups, zoom: timelineZoom, onZoomChange: setTimelineZoom,
    viewMode: timelineViewMode, onViewModeChange: setTimelineViewMode,
    expandedSections: timelineExpandedSections, onToggleSectionExpand: toggleTimelineSectionExpanded,
    showHolidays: timelineShowHolidays, onToggleHolidays: toggleTimelineHolidays,
    onOpenTask: openTask,
    exportTitle: "Chusy — Línea de tiempo global", groupLabel: "Proyecto", teamMembers, currentUser,
    workCalendar: getWorkCalendar(), // v78
    groupBy: resolveTimelineGroupBy(currentUser, timelineGroupBy), onGroupByChange: setTimelineGroupBy, // v79 (v81: se fuerza «project» a quien no pueda ver la carga)
    departmentFilter: timelineDepartmentFilter, onDepartmentFilterChange: setTimelineDepartmentFilter,
    sectorFilter, onSectorFilterChange: setSectorFilter, // v85
  });
}

/**
 * v96 · La alerta de un proyecto con planos cuya verificación no está completa (quién, cuándo y el documento del plano
 * verificado: drawingsAlert, js/drawings.js). Solo en un proyecto normal abierto; en cualquier otro sitio se oculta. «Completar»
 * abre sus Propiedades, donde está la tabla de planos. Se repinta con cada renderShell(), así que desaparece sola al guardar.
 */
function renderProjectAlert() {
  const alert = mode === "project" && currentProject && !currentProject.exclusive ? drawingsAlert(currentProject.properties && currentProject.properties.drawings) : null;
  if (!alert) { projectAlertEl.hidden = true; projectAlertEl.innerHTML = ""; return; }
  projectAlertEl.hidden = false;
  projectAlertEl.innerHTML = `
    <span class="project-alert__icon" aria-hidden="true">⚠️</span>
    <span class="project-alert__text"><b>Plano verificado pendiente.</b> ${escapeHtml(alert.message)}</span>
    <button type="button" class="btn btn--sm project-alert__btn" id="project-alert-btn">Completar</button>`;
  projectAlertEl.querySelector("#project-alert-btn").addEventListener("click", () => openProjectProperties(currentProject));
}

/** Repinta solo el topbar del modo proyecto (título, contador, pestañas de
 * vista, "+ Nueva tarea"). Aparte de renderShell(), también la llama el
 * propio cambio de vista (más abajo, dentro de onViewChange) — antes esa
 * pestaña activa (Lista/Tablero/Calendario/Línea de tiempo) se quedaba
 * pintada en la vista anterior al cambiar, porque solo se volvía a
 * renderMain() y este topbar nunca se tocaba hasta el siguiente render
 * completo. */
function renderProjectTopbar() {
  renderTopbar(topbarEl, {
    project: currentProject,
    taskCount: currentTasks.length,
    currentView,
    onViewChange: (v) => { currentView = v; saveLastLocation({ mode: "project", projectId: currentProjectId, view: v }); renderProjectTopbar(); renderMain(); },
    onNewTask: () => openNewProjectTask(currentProject.sections[0]?.id),
    quickCreateEnabled,
    isAdmin: currentUser.role === "admin",
    onOpenQuickCreate: () => openQuickCreateModal({ project: currentProject, currentUser, quickCreateEnabled, teamMembers }),
    onOpenProperties: () => openProjectProperties(currentProject), // v98: el botón «Propiedades» de la barra del proyecto
  });
}

function renderMain() {
  if (mode !== "project" || !currentProject) return;
  const filterDefs = buildFilterDefs({ teamMembers, tagsRegistry, customFieldDefs: filterableCustomFields(currentProject), tasks: currentTasks });
  // v59: un filtro recordado de Ofertas que la barra ya no pinta (se borró el
  // campo personalizado al que apuntaba) se descarta: no se vería ni se
  // podría quitar. Solo cuando `currentProject` es el proyecto elegido: justo
  // al cambiar de proyecto sigue siendo el anterior hasta que llega el nuevo,
  // y sus campos no valen para podar los filtros de este.
  if (currentProject.id === currentProjectId && isOffersProject(currentProject)) activeFilters = pruneFilters(activeFilters, filterDefs);
  renderFilterBar(filterbarEl, { filterDefs, activeFilters, onChange: handleFilterChange, searchText, onSearchChange: handleSearchTextChange });
  renderProjectContent();
}

/**
 * Solo el contenido de debajo de la barra de filtros (Lista/Tablero/
 * Calendario/Línea de tiempo de este proyecto) — separado de renderMain()
 * por el mismo motivo que renderMyTasksContent()/renderTimelineContent():
 * que el buscador por texto pueda refrescar esto sin reconstruir también
 * la barra de filtros de al lado (y con ella, perder el foco del cuadro
 * de búsqueda a media escritura).
 */
function renderProjectContent() {
  if (mode !== "project" || !currentProject) return;
  removeBulkToolbar(); // igual que en renderShell(): solo la vista de Lista la vuelve a mostrar

  const filteredTasks = applyTaskFilters(currentTasks, activeFilters, searchText);

  if (currentView === "board") {
    renderBoardView(mainContentEl, { project: currentProject, tasks: filteredTasks, teamMembers, tagsRegistry, onOpenTask: openTask, onAddTask: openNewProjectTask, currentUser });
  } else if (currentView === "calendar") {
    renderCalendarView(mainContentEl, {
      tasks: filteredTasks,
      viewDate: calendarViewDate,
      onOpenTask: openTask,
      onAddTaskOnDate: (dateKey) => openNewProjectTask(currentProject.sections[0]?.id, dateKey),
      onMonthChange: (d) => { calendarViewDate = d; renderMain(); },
      workCalendar: getWorkCalendar(), teamMembers, // v78: festivos sombreados y avisos de festivo/ausencia
    });
  } else if (currentView === "timeline") {
    const sectionsSorted = [...currentProject.sections].sort((a, b) => a.order - b.order);
    const bySection = sectionsSorted.map((s) => ({
      id: s.id,
      label: s.name,
      color: currentProject.color,
      // Color propio de la sección (v47, sections-modal.js) — si no se ha
      // elegido ninguno, timeline-view.js sigue asignando uno automático
      // distinto por sección, como hacía antes de la v47.
      sectionColor: s.color || null,
      // getTaskSectionForProject en vez de t.sectionId a secas: esta
      // tarea puede tener a currentProject como proyecto ADICIONAL (ver
      // extraProjectIds), en cuyo caso su sección aquí sale de
      // extraSections, no de sectionId (que es la de su proyecto
      // principal, uno distinto).
      tasks: filteredTasks.filter((t) => getTaskSectionForProject(t, currentProject.id) === s.id),
    }));
    // Antes, una tarea sin sección (o de una sección ya eliminada, huérfana
    // — ver saveProjectSections en projects.js) no encajaba en NINGÚN
    // grupo de arriba y desaparecía sin más de esta vista, aunque siguiera
    // apareciendo normal en Lista y Tablero. Mismo criterio que esas dos
    // vistas ya usan (list-view.js / board-view.js): un grupo "Sin
    // sección" aparte, solo si hay alguna tarea así.
    const noSectionTasks = filteredTasks.filter((t) => !getTaskSectionForProject(t, currentProject.id));
    const groups = noSectionTasks.length
      ? [{ id: "", label: "Sin sección", color: currentProject.color, sectionColor: null, tasks: noSectionTasks }, ...bySection]
      : bySection;
    renderTimelineView(mainContentEl, {
      groups, zoom: timelineZoom, onZoomChange: setTimelineZoom,
      viewMode: timelineViewMode, onViewModeChange: setTimelineViewMode,
      expandedSections: timelineExpandedSections, onToggleSectionExpand: toggleTimelineSectionExpanded,
      showHolidays: timelineShowHolidays, onToggleHolidays: toggleTimelineHolidays,
      onOpenTask: openTask,
      exportTitle: `${currentProject.name} — Línea de tiempo`, groupLabel: "Sección", teamMembers, project: currentProject, currentUser,
      workCalendar: getWorkCalendar(), // v78
    });
  } else {
    const sortedTasks = sortTasks(filteredTasks, sortState, { teamMembers, projects });
    renderListView(mainContentEl, { project: currentProject, tasks: sortedTasks, teamMembers, tagsRegistry, sortState, onSortChange: handleSortChange, onOpenTask: openTask, onAddTask: openNewProjectTask, currentUser, projects });
  }
}

function openNewProjectTask(sectionId, presetDueDate) {
  if (!currentProject) return;
  openTaskModal({
    taskId: null,
    project: currentProject,
    isPersonal: false,
    defaultSectionId: sectionId,
    presetDueDate,
    teamMembers,
    allProjects: projects,
    tagsRegistry,
    currentUserProfile: currentUser,
    getCommercialOptions,
    getProjectAttachments: getProjectCadAttachments, // v90: STEP gemelo de un .ipt/.iam en otra tarea del proyecto
    onConvertOffer: openOfferConversion,
    onOpenProject: openConvertedProject,
    onSaved: () => showToast(isOffersProject(currentProject) ? "Oferta creada." : "Tarea creada."),
    onClosed: () => {},
  });
}

function openNewPersonalTask() {
  openTaskModal({
    taskId: null,
    isPersonal: true,
    teamMembers,
    allProjects: projects,
    tagsRegistry,
    currentUserProfile: currentUser,
    getCommercialOptions,
    getProjectAttachments: getProjectCadAttachments, // v90: STEP gemelo de un .ipt/.iam en otra tarea del proyecto
    onConvertOffer: openOfferConversion,
    onOpenProject: openConvertedProject,
    onSaved: () => showToast("Recordatorio creado."),
    onClosed: () => {},
  });
}

/**
 * A diferencia de las dos funciones de arriba (crear), aquí no hace falta
 * localizar de antemano en qué proyecto vive la tarea ni si es personal:
 * el modal la carga él solo con getTask(taskId) y resuelve sus proyectos
 * (principal y adicionales) contra `allProjects` — por eso puede abrirse
 * igual desde Mis tareas, la línea de tiempo global, el buscador o la
 * lista de un proyecto, sin importar de cuál.
 */
function openTask(taskId) {
  openTaskModal({
    taskId,
    allProjects: projects,
    teamMembers,
    tagsRegistry,
    currentUserProfile: currentUser,
    getCommercialOptions,
    getProjectAttachments: getProjectCadAttachments, // v90: STEP gemelo de un .ipt/.iam en otra tarea del proyecto
    onConvertOffer: openOfferConversion,
    onOpenProject: openConvertedProject,
    onSaved: () => {},
    onClosed: () => {},
  });
}

// ----------------------------------------------------------------------------
// v57: Propiedades de un proyecto y oferta → proyecto
// ----------------------------------------------------------------------------

/**
 * Los valores de "Comercial" que ya existen, para sugerirlos al escribir
 * (campo Comercial de una oferta en task-modal.js y de las Propiedades de
 * un proyecto): el de cada oferta (tareas de Ofertas, que se
 * escuchan desde el arranque para quien la ve — v66, ver task-loader.js y
 * handleProjectsList) más el de
 * las propiedades de cada proyecto. Sin proyectos archivados: esos no se
 * cargan fuera de la vista Archivo. Ofertas solo está en `projects` para
 * quien puede verla (admin o el departamento con acceso), así que quien no
 * la ve sugiere solo lo que hay en las propiedades de proyectos.
 */
/**
 * v90: los adjuntos CAD de Drive (.step, .stp, .ipt, .iam) de las demás tareas YA CARGADAS de esos proyectos, con su tarea y proyecto, para que el 👁️
 * de un .ipt/.iam encuentre su STEP gemelo aunque esté en otra tarea del mismo proyecto (ver findCompanionStepAttachment).
 */
function getProjectCadAttachments(projectIds, exceptTaskId) {
  const ids = new Set(projectIds || []);
  if (!ids.size) return [];
  const out = [];
  getKnownProjectTasks().forEach((t) => {
    if (!t || t.id === exceptTaskId) return;
    const projectId = [t.projectId, ...(Array.isArray(t.extraProjectIds) ? t.extraProjectIds : [])].find((id) => ids.has(id));
    if (!projectId) return;
    (Array.isArray(t.attachments) ? t.attachments : []).forEach((a) => {
      if (isDriveAttachment(a) && isCadFileName(a.name)) out.push({ ...a, taskId: t.id, projectId });
    });
  });
  return out;
}

function getCommercialOptions() {
  const values = [];
  const offers = projects.find((p) => isOffersProject(p));
  const field = offers ? findOfferCommercialField(offers) : null;
  if (offers && field) {
    (globalTasksByProject[offers.id] || []).forEach((t) => values.push(t.customFields && t.customFields[field.id]));
  }
  projects.forEach((p) => values.push(p.properties && p.properties.comercial));
  return collectSuggestions(values);
}

/** «Propiedades del proyecto» (v98: nombre, icono, color y propiedades en una sola ventana): clic derecho en la barra lateral y en el Archivo, y botón de la barra superior. */
function openProjectProperties(project) {
  openProjectPropertiesModal({
    project,
    getCommercialOptions,
    // v96: la verificación del plano (el documento se sube a la carpeta de Drive del proyecto).
    drawingsEnv: {
      storage: driveService,
      currentUser,
      taskId: "",
      getOwner: () => (project.code ? { code: project.code, name: project.name, kind: "project", folderId: project.driveFolderId || null } : { id: project.id, name: project.name }),
    },
    // v98: una sola ventana con nombre, icono y color (`basics`) y las propiedades; en Ofertas (sección exclusiva) `properties` es null.
    onSave: (properties, basics) => updateProject(project.id, { ...(properties ? { properties } : {}), ...basics }),
  });
}

/**
 * "Convertir en proyecto" del modal de una oferta (task-modal.js): carga la
 * oferta tal como está guardada y abre la ventana de conversión ya
 * rellena; al confirmar se crea el proyecto, la oferta queda enlazada y
 * completada (data/offer-conversion.js) y se abre el proyecto nuevo.
 */
async function openOfferConversion(taskId) {
  const offersProject = projects.find((p) => isOffersProject(p));
  let offer = null;
  try { offer = await getTask(taskId); } catch (e) { console.error(e); }
  if (!offer || !offersProject) { showToast("No se pudo cargar la oferta.", "error"); return; }
  openOfferConversionModal({
    offer,
    offersProject,
    today: toDateInputValue(new Date()),
    getCommercialOptions,
    // v96: el plano verificado se sube a la carpeta de Drive de la oferta, que la conversión pasa a «Proyectos» con todo dentro.
    drawingsEnv: {
      storage: driveService,
      currentUser,
      taskId: offer.id,
      getOwner: () => (offer.offerCode ? { code: offer.offerCode, name: plainTitleText(offer.title).trim(), kind: "offer", folderId: offer.driveFolderId || null } : null),
    },
    onConfirm: async ({ name, properties, icon, color }) => {
      // v85: el icono y el color elegidos en la ventana de conversión pasan tal cual al proyecto nuevo.
      const { projectId, linked, folder } = await convertOfferToProject({ offer, name, properties, creatorUid: currentUser.uid, offersProject, icon, color });
      // v75: además de si se enlazó la oferta, se cuenta qué pasó con su carpeta de Drive (pasó a «Proyectos» o no).
      const message = conversionMessage({ linked, folder });
      showToast(message.text, message.kind);
      selectProject(projectId);
    },
  });
}

/** "Abrir proyecto" en una oferta ya convertida. */
function openConvertedProject(projectId) {
  selectProject(projectId);
}

/**
 * Todas las tareas de TODOS los proyectos, sin duplicados — una tarea en
 * varios proyectos a la vez (ver extraProjectIds) sale una vez por cada
 * uno dentro de globalTasksByProject, así que hace falta quedarse con una
 * sola entrada por id antes de usarlas en conjunto. NO incluye tareas
 * personales bajo ningún concepto (ver el aviso al principio de
 * metrics-view.js) — quien necesite añadirlas aparte lo hace por su lado,
 * como ya hacía openSearch().
 */
function getAllProjectTasksDeduped() {
  const seen = new Map();
  Object.values(globalTasksByProject).flat().forEach((t) => seen.set(t.id, t));
  return [...seen.values()];
}

// v93 · Etiquetas huérfanas. `pruneOrphanTags` (data/tags.js) borra del registro las etiquetas que ya no está en ninguna tarea,
// pero SOLO cuando sabe que ve todas las tareas activas: aquí se le dice qué tareas hay y cuándo están todas cargadas. Solo
// actúa quien ve todos los proyectos (un admin): quien no ve «Ofertas», por ejemplo, vería huérfanas las etiquetas que solo
// usan las ofertas. Espera unos segundos tras el último cambio para no actuar a mitad de una racha de datos.
function allKnownTasksForTags() {
  const seen = new Map();
  [...getAllProjectTasksDeduped(), ...myTasks].forEach((t) => seen.set(t.id, t));
  return [...seen.values()];
}
function seesEveryProject() {
  return rawProjects.every((p) => projects.some((v) => v.id === p.id));
}
registerTagTasksProvider({
  getTasks: allKnownTasksForTags,
  isComplete: () => !!currentUser && projectsLoaded && myTasksLoaded && taskLoader.isAllLoaded(),
  // Para contar usos o corregir una etiqueta hay que tener TODAS las tareas activas: se piden (una vez por sesión) y se espera.
  ensureComplete: () => new Promise((resolve) => { taskLoader.ensureAll(); taskLoader.whenAllLoaded(() => resolve()); }),
});
let pruneTagsTimer = null;
function schedulePruneOrphanTags() {
  clearTimeout(pruneTagsTimer);
  pruneTagsTimer = setTimeout(async () => {
    if (!currentUser || !tagsRegistry.length || !projectsLoaded || !myTasksLoaded || !seesEveryProject()) return;
    try { await pruneOrphanTags(); } catch (e) { console.warn("pruneOrphanTags:", e); }
  }, 4000);
}
setTagsReleasedHook(schedulePruneOrphanTags);

/** v93: borra una subida directa del visualizador: el documento y (a la papelera de Drive) todos sus archivos. */
async function deleteLibraryPart(part) {
  const entry = cadPartsEntries.find((e) => e.id === part.libraryId);
  if (!entry || !canManageLibraryEntry(entry, currentUser)) return;
  const n = (entry.attachments || []).length;
  if (!confirm(`¿Eliminar esta subida (${n} ${n === 1 ? "archivo" : "archivos"}) del visualizador? Los archivos irán a la papelera de Drive.`)) return;
  try {
    await deleteCadPart(entry.id);
    const ids = (entry.attachments || []).flatMap((a) => [a.driveId, a.thumbId]).filter(Boolean);
    if (ids.length) driveService.trashFiles(ids);
    showToast("Subida eliminada.");
  } catch (e) {
    console.error("cadParts:", e);
    showToast("No se pudo eliminar la subida.", "error");
  }
}

function goToPersonFilter(uid) {
  selectTimeline();
  activeFilters = { assignee: new Set([uid]) };
  renderShell();
}

function openSearch() {
  // v66: el buscador mira las tareas de TODOS los proyectos, que ya no se bajan al
  // iniciar sesión: la primera vez de cada sesión las pide ahora y abre cuando llegan
  // (con un tope de espera, por si una consulta falla). Las siguientes veces ya están.
  if (searchLoadPending) return;
  taskLoader.ensureAll();
  if (taskLoader.isAllLoaded()) { openSearchNow(); return; }
  searchLoadPending = true;
  showToast("Cargando las tareas de todos los proyectos…");
  taskLoader.whenAllLoaded(() => {
    searchLoadPending = false;
    if (currentUser) openSearchNow();
  }, 8000);
}

function openSearchNow() {
  const everyTask = [...getAllProjectTasksDeduped(), ...myTasks.filter((t) => !t.projectId)];

  openSearchModal({
    tasks: everyTask,
    projects,
    teamMembers,
    currentUser,
    onOpenTask: openTask,
    onOpenProject: (id) => selectProject(id),
    onFilterByPerson: goToPersonFilter,
  });
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (currentUser) openSearch();
  }
});

// ============================================================================
// Barra lateral desplegable en pantallas estrechas (v95): ☰ fijo para TODAS las secciones, telón, Escape… (components/sidebar-drawer.js)
// ============================================================================
setupSidebarDrawer({ sidebarEl, toggleBtn: document.getElementById("btn-toggle-sidebar"), backdropEl: document.getElementById("sidebar-backdrop") });

// ============================================================================
// Pantalla de autenticación
// ============================================================================
const loginForm = document.getElementById("login-form");
const signupForm = document.getElementById("signup-form");

// v95: un ojo en cada campo de contraseña de esta pantalla (entrar y crear cuenta) para comprobar lo que se escribe.
const passwordToggles = [loginForm, signupForm].map((f) => addPasswordToggle(f.querySelector('input[name="password"]'))).filter(Boolean);

document.querySelectorAll(".auth-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    passwordToggles.forEach((t) => t.hide()); // al cambiar de pestaña, la contraseña vuelve a ocultarse
    document.querySelectorAll(".auth-tab").forEach((t) => t.classList.toggle("is-active", t === tab));
    loginForm.classList.toggle("hidden", tab.dataset.tab !== "login");
    signupForm.classList.toggle("hidden", tab.dataset.tab !== "signup");
  });
});

document.getElementById("btn-forgot-password").addEventListener("click", () => {
  const email = loginForm.querySelector('[name="email"]').value.trim();
  openResetPasswordModal({ prefillEmail: email });
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorEl = loginForm.querySelector("[data-error]");
  errorEl.textContent = "";
  const fd = new FormData(loginForm);
  const btn = loginForm.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    await logIn({ email: fd.get("email"), password: fd.get("password") });
  } catch (err) {
    errorEl.textContent = err.message;
  }
  btn.disabled = false;
});

signupForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorEl = signupForm.querySelector("[data-error]");
  errorEl.textContent = "";
  const fd = new FormData(signupForm);
  const btn = signupForm.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    await signUp({ name: fd.get("name"), email: fd.get("email"), password: fd.get("password") });
  } catch (err) {
    errorEl.textContent = err.message;
  }
  btn.disabled = false;
});
