// ============================================================================
// Departamentos (v55): una capa de acceso ADICIONAL al rol (admin/revisor/
// miembro), pensada de cara a que Chusy crezca a más departamentos y a más
// secciones propias de cada uno. Fijos (v94: Diseño, Técnicos, Producción y
// Almacén) — añadir otro más adelante es solo añadir una entrada aquí (y en
// DEPARTMENT_GROUPS), no hace falta tocar nada más de este archivo.
//
// Por sí solo, el departamento de una persona NO cambia nada de lo que ya
// existía antes de la v55: todo proyecto normal sigue abierto a todo el
// equipo, tenga quien sea el departamento que tenga (o ninguno). Solo
// importa para una "sección exclusiva" como Ofertas (ver
// EXCLUSIVE_PROJECT_SEEDS en data/projects.js) — qué departamentos pueden
// acceder a cada una se configura aparte, desde la ventana de
// administración "Accesos por departamento" (department-access-modal.js).
//
// Se asigna por persona desde "Administrar equipo" (team-admin-modal.js,
// solo admin — lo exige también firestore.rules) y vive en
// users/{uid}.department: uno de los `value` de abajo, o null/ausente si
// todavía no se le ha asignado ninguno.
//
// v63 — «Diseño» se reparte en dos departamentos, «Diseño - Industria» y
// «Diseño - Automoción». Para el ACCESO siguen siendo uno solo: cada
// departamento declara a qué GRUPO de acceso pertenece (`access`) y los
// `allowedDepartments` de una sección exclusiva guardan grupos («diseno»,
// «tecnicos», «produccion»), no departamentos sueltos — por eso Ofertas, que
// ya tenía ["diseno"], no ha necesitado ningún cambio de datos y los dos
// Diseño entran igual que el Diseño de antes. (departmentHasAccess() también
// acepta el valor del departamento tal cual, por si algún día una sección
// debe abrirse solo a uno de los dos: bastaría con guardarlo en su
// `allowedDepartments` y ofrecerlo en «Accesos por departamento».)
//
// Lo único que de momento distingue a un Diseño del otro es el SECTOR por
// defecto de las ofertas que crea (`defaultSector`): Industria o Automoción,
// tanto con «+ Nueva oferta» como con la macro de Outlook. Quien lo crea
// puede cambiarlo después a mano.
//
// El valor antiguo «diseno» (el Diseño de antes de la v63, sin sector) sigue
// siendo válido para no dejar sin acceso a quien lo tenga ya asignado: se
// trata como Diseño a efectos de acceso, no lleva sector por defecto y solo
// se ofrece en «Administrar equipo» mientras alguien lo tenga. Un admin lo
// sustituye por uno de los dos nuevos cuando quiera, persona a persona.
// ============================================================================
/**
 * Los grupos de ACCESO: lo que se marca en «Accesos por departamento» y lo
 * que guardan los `allowedDepartments` de una sección exclusiva (v63).
 */
export const DEPARTMENT_GROUPS = [
  { value: "diseno", label: "Diseño" },
  { value: "tecnicos", label: "Técnicos" },
  { value: "produccion", label: "Producción" },
  { value: "almacen", label: "Almacén" }, // v94
];

/**
 * Los departamentos que se pueden asignar a una persona. `access` = su grupo
 * de acceso (si falta, él mismo); `defaultSector` = el Sector con el que
 * nacen las ofertas que crea (uno de los de SECTOR_OPTIONS, offers.js).
 */
export const DEPARTMENTS = [
  { value: "diseno-industria", label: "Diseño - Industria", access: "diseno", defaultSector: "Industria" },
  { value: "diseno-automocion", label: "Diseño - Automoción", access: "diseno", defaultSector: "Automoción" },
  { value: "tecnicos", label: "Técnicos" },
  { value: "produccion", label: "Producción" },
  { value: "almacen", label: "Almacén" }, // v94: grupo de acceso propio (como Técnicos y Producción); sin sector por defecto
];

/** El «Diseño» de antes de la v63 (sin sector): válido, pero ya no se ofrece para asignar. */
export const LEGACY_DEPARTMENT = { value: "diseno", label: "Diseño", access: "diseno" };

/** El departamento de un valor guardado (incluido el antiguo «diseno»), o undefined si no existe. */
export function findDepartment(value) {
  return DEPARTMENTS.find((d) => d.value === value) || (value === LEGACY_DEPARTMENT.value ? LEGACY_DEPARTMENT : undefined);
}

/** Etiqueta legible de un valor de departamento (o "Sin departamento" si es null/no reconocido). */
export function departmentLabel(value) {
  const found = findDepartment(value);
  return found ? found.label : "Sin departamento";
}

/** El grupo de acceso de un departamento («diseno-industria» → «diseno»). Un valor desconocido se devuelve tal cual. */
export function accessGroupOf(value) {
  const found = findDepartment(value);
  return found ? found.access || found.value : value;
}

/**
 * ¿Entra una persona con este departamento en una sección cuyos
 * `allowedDepartments` son estos? Sí si está su grupo («diseno») o, por si
 * una sección se abre algún día a uno solo, el departamento mismo.
 */
export function departmentHasAccess(departmentValue, allowedDepartments) {
  if (!departmentValue) return false;
  const allowed = allowedDepartments || [];
  return allowed.includes(departmentValue) || allowed.includes(accessGroupOf(departmentValue));
}

/** El Sector con el que nacen las ofertas de este departamento ("" si no tiene uno por defecto). */
export function defaultSectorOf(departmentValue) {
  const found = findDepartment(departmentValue);
  return (found && found.defaultSector) || "";
}

/**
 * Las opciones del desplegable de departamento de una persona: los
 * departamentos de siempre y, solo si ella aún tiene el «Diseño» antiguo, ese
 * mismo — para que el desplegable muestre su valor real en vez de aparentar
 * «Sin departamento» y no se lo cambie nadie sin querer.
 */
export function departmentOptionsFor(currentValue) {
  return currentValue === LEGACY_DEPARTMENT.value ? [{ ...LEGACY_DEPARTMENT, label: `${LEGACY_DEPARTMENT.label} (sin sector)` }, ...DEPARTMENTS] : DEPARTMENTS;
}

// ============================================================================
// Personas agrupadas por departamento (v97)
//
// Con un equipo grande, un selector de responsables que lista a todo el mundo
// seguido se hace inmanejable. `groupMembersByDepartment()` clasifica a las
// personas por su `users/{uid}.department` para que los selectores (modal de
// tarea, asignación masiva, Creación Rápida, desplegables de etapa) las
// enseñen en grupos: primero los departamentos de `DEPARTMENTS`, en ese orden;
// luego el «Diseño» antiguo si alguien aún lo tiene; y al final «Sin
// departamento» (incluye cuentas sin departamento o con un valor que ya no
// existe). Los grupos vacíos no salen y dentro de cada grupo se ordena por
// nombre (sin distinguir mayúsculas ni tildes). Es puro: no toca el DOM.
// ============================================================================
const MEMBER_NAME_COLLATOR = new Intl.Collator("es", { sensitivity: "base", numeric: true });

/**
 * @param {Array<{uid?: string, name?: string, department?: string}>} members
 * @returns {{value: string, label: string, members: object[]}[]}  `value` "" = «Sin departamento»
 */
export function groupMembersByDepartment(members) {
  const buckets = new Map();
  for (const m of members || []) {
    if (!m) continue;
    const found = findDepartment(m.department);
    const key = found ? found.value : "";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(m);
  }
  const order = [...DEPARTMENTS.map((d) => d.value), LEGACY_DEPARTMENT.value, ""];
  return order
    .filter((key) => buckets.has(key))
    .map((key) => ({
      value: key,
      label: key === LEGACY_DEPARTMENT.value ? `${LEGACY_DEPARTMENT.label} (sin sector)` : key ? departmentLabel(key) : "Sin departamento",
      members: buckets.get(key).sort((a, b) => MEMBER_NAME_COLLATOR.compare(a.name || "", b.name || "")),
    }));
}

// ============================================================================
// Alcance de Métricas por departamento (v77)
//
// Quién pertenece a qué departamento ya estaba claro desde la v55: cada
// persona tiene UN solo `users/{uid}.department` (lo asigna un admin desde
// «Administrar equipo»; no hay lista de departamentos por persona). Métricas
// lo usa así:
//  · Admin: ve a todo el mundo y puede acotar con un selector por
//    departamento (`metricsDepartmentOptions()`).
//  · Revisor (el único rol no-admin con Métricas): solo ve a las personas de
//    su propio GRUPO DE ACCESO (`accessGroupOf`), así que un «Diseño -
//    Industria» ve también a «Diseño - Automoción» — para el acceso son un
//    solo departamento (v63). Para ceñirlo al departamento exacto bastaría
//    con cambiar `accessGroupOf(user.department)` por el `value` de
//    `findDepartment(user.department)` en `metricsScopeFor()`.
//  · Un Revisor sin departamento asignado (o con un valor que ya no existe)
//    no ve a nadie: sin departamento no hay a quién enseñar.
//
// «Filtro» es un string: "" = todos; "none" = personas sin departamento
// (solo lo elige un admin); un grupo («diseno») o un departamento
// («diseno-industria») = solo esas personas; null = nadie.
// ============================================================================
/** Valor del filtro «Sin departamento» (solo en el selector del admin). */
export const METRICS_NO_DEPARTMENT = "none";

/**
 * Las opciones del selector de Métricas del admin: todos, cada grupo y, bajo
 * el grupo que los contiene, sus departamentos concretos (hoy, los dos
 * Diseño), y al final «Sin departamento».
 */
export function metricsDepartmentOptions() {
  const options = [{ value: "", label: "Todos los departamentos" }];
  for (const group of DEPARTMENT_GROUPS) {
    options.push({ value: group.value, label: group.label });
    for (const d of DEPARTMENTS) {
      if (d.access === group.value && d.value !== group.value) options.push({ value: d.value, label: d.label, indent: true });
    }
  }
  options.push({ value: METRICS_NO_DEPARTMENT, label: "Sin departamento" });
  return options;
}

/**
 * El filtro de Métricas que de verdad se aplica a `user`: el elegido por un
 * admin (si es una opción válida; si no, «todos»), o el de su propio grupo
 * para cualquier otro rol — ignora lo que pida, así que un Revisor no puede
 * ampliar su alcance ni a la fuerza. `null` = nadie (sin departamento
 * reconocido). Sin usuario, también nadie.
 */
export function metricsScopeFor(user, requested) {
  if (!user) return null;
  if (user.role === "admin") {
    const valid = metricsDepartmentOptions().some((o) => o.value === (requested || ""));
    return valid ? requested || "" : "";
  }
  return findDepartment(user.department) ? accessGroupOf(user.department) : null;
}

/** ¿Entra esta persona en el filtro? (`filter`: ver arriba; `null` no deja entrar a nadie). */
export function memberMatchesDepartmentFilter(member, filter) {
  if (filter === null || filter === undefined) return false;
  if (filter === "") return true;
  const dept = member ? findDepartment(member.department) : undefined;
  if (filter === METRICS_NO_DEPARTMENT) return !dept;
  return !!dept && (dept.value === filter || (dept.access || dept.value) === filter);
}

/** Texto del filtro para mostrar («Diseño», «Diseño - Industria», «Sin departamento»); "" para «todos». */
export function metricsFilterLabel(filter) {
  if (!filter) return "";
  if (filter === METRICS_NO_DEPARTMENT) return "Sin departamento";
  const found = DEPARTMENT_GROUPS.find((g) => g.value === filter) || findDepartment(filter);
  return found ? found.label : "";
}

// ============================================================================
// Responsables de departamento y «Persona (carga)» (v81)
//
// La carga de trabajo por persona (línea de tiempo global, modo «Persona
// (carga)») es información sobre COMPAÑEROS, así que no está abierta a todo el
// mundo: solo la ven los administradores (todos los departamentos) y los
// Responsables de Departamento (únicamente a las personas de su departamento,
// con el mismo alcance que Métricas: `metricsScopeFor`).
//
// Quién es Responsable: una marca por persona, `users/{uid}.isDepartmentHead`
// (true), que pone un admin en «Administrar equipo» junto al departamento. Una
// marca ausente (todas las cuentas anteriores a la v81) = no es Responsable, así
// que nada cambia para nadie hasta que un admin la active. Sin departamento
// reconocido la marca no vale: no habría a quién enseñar.
// ============================================================================
/** ¿Es esta persona Responsable de su departamento? (marca + un departamento que exista) */
export function isDepartmentHead(user) {
  return !!user && user.isDepartmentHead === true && !!findDepartment(user.department);
}

/** ¿Puede esta persona abrir la carga por persona? Solo admin y Responsables de Departamento. */
export function canViewWorkload(user) {
  return !!user && (user.role === "admin" || isDepartmentHead(user));
}

/**
 * ¿Puede esta persona abrir Métricas? Admin y Revisor (v54) y, desde la v81, los
 * Responsables de Departamento: ven las métricas de SU departamento (el alcance lo
 * fija metricsScopeFor, igual que para el Revisor; nunca pueden ampliarlo).
 */
export function canViewMetrics(user) {
  return !!user && (user.role === "admin" || user.role === "revisor" || isDepartmentHead(user));
}

// ============================================================================
// Acceso a la sección «Pedidos» (v86)
//
// «Pedidos» (js/orders.js, js/views/orders-view.js) es una vista TRANSVERSAL —recoge tareas de todos los proyectos—,
// no un proyecto: no tiene `allowedDepartments` propio como Ofertas. Su permiso se guarda en UN documento,
// `meta/ordersAccess` ({ allowedDepartments: [grupos…] }, ver data/orders-access.js), y se configura desde el mismo
// modal «Accesos por departamento» que Ofertas, con las mismas casillas de GRUPO de acceso (Diseño, Técnicos,
// Producción).
//  · Sin documento (nadie lo ha configurado nunca) rige el valor por defecto: los Técnicos (la Oficina Técnica, que
//    es quien gestiona las compras; no existe un departamento «Compras» aparte). Un admin entra SIEMPRE.
//  · Con documento, vale lo que diga, también una lista vacía (= solo admins).
// Es una puerta de INTERFAZ (barra lateral y selectOrders), como Métricas y Ofertas: las tareas de proyecto ya las lee
// cualquier cuenta activa por firestore.rules, así que no es una regla de seguridad de datos.
// ============================================================================
/** Los grupos con acceso a «Pedidos» mientras nadie lo haya configurado. */
export const DEFAULT_ORDERS_GROUPS = Object.freeze(["tecnicos"]);

/**
 * Lo que hay en `meta/ordersAccess` (o `null`/sin campo = no configurado) → la lista de grupos con acceso.
 * Se quedan solo valores conocidos (un grupo o un departamento que existan), sin repetir.
 */
export function normalizeOrdersAllowed(doc) {
  if (!doc || !Array.isArray(doc.allowedDepartments)) return [...DEFAULT_ORDERS_GROUPS];
  const known = new Set([...DEPARTMENT_GROUPS.map((g) => g.value), ...DEPARTMENTS.map((d) => d.value)]);
  return [...new Set(doc.allowedDepartments.filter((v) => typeof v === "string" && known.has(v)))];
}

/** ¿Ve esta persona «Pedidos» en su barra lateral y puede entrar? Admin siempre; el resto, según `allowedGroups` (los de normalizeOrdersAllowed). */
export function canViewOrders(user, allowedGroups) {
  if (!user) return false;
  if (user.role === "admin") return true;
  const allowed = Array.isArray(allowedGroups) ? allowedGroups : [...DEFAULT_ORDERS_GROUPS];
  return departmentHasAccess(user.department, allowed);
}

// ============================================================================
// Acceso a la sección «Visualizador de piezas» (v90)
//
// Misma idea que «Pedidos» (arriba): una vista TRANSVERSAL —busca en los archivos CAD de todos los proyectos—, con su
// permiso en UN documento, `meta/partsViewerAccess` ({ allowedDepartments: [grupos…] }, ver data/parts-viewer-access.js),
// que se marca desde el mismo modal «Accesos por departamento». Un admin entra SIEMPRE.
//  · Sin documento rige el valor por defecto: los tres grupos (Diseño, Técnicos y Producción), porque medir una pieza lo
//    necesita también quien la fabrica o la almacena; un admin puede quitar grupos cuando quiera.
//  · Con documento, vale lo que diga, también una lista vacía (= solo admins).
// Es una puerta de INTERFAZ (barra lateral y selectPartsViewer): las tareas y sus adjuntos ya los lee cualquier cuenta
// activa por firestore.rules, así que no es una regla de seguridad de datos.
// ============================================================================
/** Los grupos con acceso a «Visualizador de piezas» mientras nadie lo haya configurado. */
export const DEFAULT_PARTS_VIEWER_GROUPS = Object.freeze(DEPARTMENT_GROUPS.map((g) => g.value));

/** Lo que hay en `meta/partsViewerAccess` (o `null`/sin campo = no configurado) → la lista de grupos con acceso (solo valores conocidos, sin repetir). */
export function normalizePartsViewerAllowed(doc) {
  if (!doc || !Array.isArray(doc.allowedDepartments)) return [...DEFAULT_PARTS_VIEWER_GROUPS];
  const known = new Set([...DEPARTMENT_GROUPS.map((g) => g.value), ...DEPARTMENTS.map((d) => d.value)]);
  return [...new Set(doc.allowedDepartments.filter((v) => typeof v === "string" && known.has(v)))];
}

/** ¿Ve esta persona «Visualizador de piezas» en su barra lateral y puede entrar? Admin siempre; el resto, según `allowedGroups`. */
export function canViewPartsViewer(user, allowedGroups) {
  if (!user) return false;
  if (user.role === "admin") return true;
  const allowed = Array.isArray(allowedGroups) ? allowedGroups : [...DEFAULT_PARTS_VIEWER_GROUPS];
  return departmentHasAccess(user.department, allowed);
}
