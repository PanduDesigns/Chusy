// v97 · Modernización general: repintado agrupado, arranque, ventanas accesibles, aviso de conexión y capa de CSS.
//  1) Planificador de repintado (render-scheduler.js): agrupa, cancela, vacía, no se atasca; y su cableado en app.js.
//  2) Gestor de ventanas modales (modal-manager.js, jsdom): rol/título, foco, Tab, retorno del foco, sin tocar Escape.
//  3) Aviso de conexión (connection-status.js, jsdom).
//  4) Tema: theme-color por tema = --color-void de cada tema; pistas de arranque de index.html (+ pruebas de mutación de check-integrity).
//  5) CSS: módulo 15, scrollbar estándar con contraste, foco, esqueleto, variables que existen, sin pisar temas.
//  6) Entrega: ?v=97, package.json, Novedades, README y sin cambios de datos ni de reglas.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom, tick } from "./support/dom.mjs";

setupDom();
globalThis.MutationObserver = window.MutationObserver;
const rootDir = new URL("../", import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const $ = (sel, root = document) => root.querySelector(sel);

// ---------------------------------------------------------------- 1) planificador de repintado
const { createRenderScheduler } = await import("../js/render-scheduler.js");
{
  const queue = [];
  const schedule = (fn) => { queue.push(fn); return () => { const i = queue.indexOf(fn); if (i >= 0) queue.splice(i, 1); }; };
  let renders = 0;
  const sched = createRenderScheduler(() => { renders++; }, { schedule });
  eq("recién creado no hay nada pendiente", [sched.isPending(), renders], [false, 0]);
  eq("la primera petición programa un repintado y las siguientes no", [sched.request(), sched.request(), sched.request(), queue.length, sched.isPending()], [true, false, false, 1, true]);
  queue.shift()();
  eq("al llegar el fotograma, 10 peticiones hacen UN repintado", [renders, sched.isPending()], [1, false]);
  eq("después de repintar se puede volver a pedir (y se repinta otra vez)", [sched.request(), queue.length], [true, 1]);
  queue.shift()();
  eq("segundo repintado", renders, 2);

  sched.request();
  eq("cancel() descarta el pendiente (devuelve true) y no queda nada programado", [sched.cancel(), queue.length, sched.isPending(), renders], [true, 0, false, 2]);
  eq("cancel() sin nada pendiente no hace nada (devuelve false)", [sched.cancel(), renders], [false, 2]);
  sched.request();
  eq("flush() repinta YA y solo una vez, y deja la cola vacía", [sched.flush(), renders, queue.length, sched.isPending()], [true, 3, 0, false]);
  eq("flush() sin pendiente no repinta", [sched.flush(), renders], [false, 3]);

  // Si el temporizador ya estaba en marcha cuando se cancela (se ejecuta igualmente), no repinta: el pendiente está descartado.
  let late;
  const sched2 = createRenderScheduler(() => { renders++; }, { schedule: (fn) => { late = fn; return () => {}; } });
  sched2.request(); sched2.cancel(); late();
  eq("un fotograma que llega tras cancel() no repinta", renders, 3);

  // Programador síncrono: no debe dejar «pendiente» para siempre.
  let syncRenders = 0;
  const sched3 = createRenderScheduler(() => { syncRenders++; }, { schedule: (fn) => { fn(); return () => {}; } });
  eq("con un programador síncrono repinta y no se atasca", [sched3.request(), syncRenders, sched3.isPending(), sched3.request(), syncRenders], [true, 1, false, true, 2]);

  // Si el repintado falla, la siguiente petición sigue funcionando.
  let boom = true, ok = 0;
  const q2 = [];
  const sched4 = createRenderScheduler(() => { if (boom) { boom = false; throw new Error("fallo de prueba"); } ok++; }, { schedule: (fn) => { q2.push(fn); return () => {}; } });
  sched4.request();
  try { q2.shift()(); } catch (e) { /* esperado */ }
  eq("tras un error en el repintado no queda pendiente y se puede volver a pedir", [sched4.isPending(), sched4.request()], [false, true]);
  q2.shift()();
  eq("y el siguiente repintado funciona", ok, 1);

  // Programador por defecto (requestAnimationFrame de jsdom = setTimeout 0).
  let n = 0;
  const real = createRenderScheduler(() => { n++; });
  for (let i = 0; i < 10; i++) real.request();
  await tick(20);
  eq("(por defecto) 10 peticiones seguidas = 1 repintado", n, 1);
  real.request(); real.cancel();
  await tick(20);
  eq("(por defecto) cancelado antes del fotograma = no repinta", n, 1);

  // Pestaña oculta: temporizador corto (50 ms) en vez de requestAnimationFrame.
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  const hiddenSched = createRenderScheduler(() => { n++; });
  hiddenSched.request(); hiddenSched.request();
  await tick(20);
  eq("(pestaña oculta) aún no ha pasado el temporizador", n, 1);
  await tick(80);
  eq("(pestaña oculta) repinta una vez pasado el temporizador", n, 2);
  delete document.hidden;
}

// Cableado en app.js (el archivo se lee como texto: arrancarlo exige Firebase de verdad).
{
  const app = read("js/app.js");
  check("app.js importa el planificador, el gestor de ventanas y el aviso de conexión", /import \{ createRenderScheduler \} from "\.\/render-scheduler\.js"/.test(app) && /import \{ installModalManager \} from "\.\/modal-manager\.js"/.test(app) && /import \{ installConnectionStatus \} from "\.\/connection-status\.js"/.test(app));
  check("app.js crea el planificador sobre renderShell() y expone requestRender()", /const renderScheduler = createRenderScheduler\(\(\) => renderShell\(\)\);/.test(app) && /const requestRender = \(\) => renderScheduler\.request\(\);/.test(app));
  check("app.js instala las mejoras de interfaz sin poder tumbar el arranque (try/catch)", /for \(const install of \[installModalManager, installConnectionStatus\]\) \{\s*try \{ install\(\); \} catch \(err\)/.test(app));
  check("renderShell() empieza cancelando el repintado agrupado pendiente", /function renderShell\(\) \{\n  renderScheduler\.cancel\(\);/.test(app));
  check("cleanup() (cerrar sesión) también cancela el pendiente", /function cleanup\(\) \{\n  renderScheduler\.cancel\(\);/.test(app));

  const converted = [
    ["personas", /subscribeToAllUsers\(\(users\) => \{ teamMembers = users; requestRender\(\); \}\)/, /teamMembers = users; renderShell\(\)/],
    ["etiquetas", /tagsRegistry = tags; requestRender\(\); schedulePruneOrphanTags\(\)/, /tagsRegistry = tags; renderShell\(\)/],
    ["Creación Rápida", /quickCreateEnabled = !!cfg\.enabled; requestRender\(\)/, /quickCreateEnabled = !!cfg\.enabled; renderShell\(\)/],
    ["calendario laboral", /subscribeToWorkCalendar\(\(\) => requestRender\(\)\)/, /subscribeToWorkCalendar\(\(\) => renderShell\(\)\)/],
    ["permisos de Pedidos", /ordersAllowed = groups; syncOrdersPendingSubscription\(\); requestRender\(\)/, /ordersAllowed = groups; syncOrdersPendingSubscription\(\); renderShell\(\)/],
    ["permisos del Visualizador", /partsViewerAllowed = groups; requestRender\(\)/, /partsViewerAllowed = groups; renderShell\(\)/],
    ["Mis tareas", /myTasks = tasks; myTasksLoaded = true; requestRender\(\); schedulePruneOrphanTags\(\)/, /myTasksLoaded = true; renderShell\(\)/],
    ["tareas por proyecto (taskLoader.onChange)", /\(mode === "project" && isCurrent\)\) requestRender\(\);/, /\(mode === "project" && isCurrent\)\) renderShell\(\);/],
    ["pedidos pendientes", /if \(mode === "orders"\) requestRender\(\); else renderSidebarOnly\(\);/, /ordersPendingTasks = tasks; renderSidebarOnly\(\); if \(mode === "orders"\) renderShell\(\)/],
    ["papelera", /if \(mode === "trash"\) requestRender\(\);/, /if \(mode === "trash"\) renderShell\(\);/],
    ["archivo", /if \(mode === "archive"\) requestRender\(\);/, /if \(mode === "archive"\) renderShell\(\);/],
    ["visor de piezas", /if \(mode === "parts-viewer"\) requestRender\(\); \}\)/, /if \(mode === "parts-viewer"\) renderShell\(\); \}\)/],
  ];
  for (const [name, now, before] of converted) check(`app.js: el aviso de datos de ${name} pide el repintado agrupado y ya no repinta directo`, now.test(app) && !before.test(app));
  check("app.js: el aviso del proyecto abierto es agrupado y el repintado manual de selectProject() se conserva", /requestRender\(\); \/\/ v97[^\n]*\n  \}\);\n  renderShell\(\);\n\}/.test(app));
  check("app.js: hay al menos 14 sitios con requestRender()", (app.match(/\brequestRender\(\)/g) || []).length >= 14);
  check("app.js: lo que hace la persona sigue repintando directo (selectMyTasks, selectMetrics, bootstrap…)", /function selectMyTasks\(\)[\s\S]*?\n  renderShell\(\);/.test(app) && /handleProjectsList\(rawProjects\); \/\/ \(ya repinta\)\n    else renderShell\(\);/.test(app));
  check("loadingStateHtml() lleva el esqueleto de carga (aria-hidden) y role=status", /function loadingStateHtml\(text\) \{\n  return `<div class="empty-state" role="status"><p>\$\{text\}<\/p><div class="skeleton" aria-hidden="true"><span><\/span><span><\/span><span><\/span><\/div><\/div>`;/.test(app));
}

// ---------------------------------------------------------------- 2) gestor de ventanas modales
document.body.innerHTML = "<div id=\"app-shell\"><button id=\"opener\" type=\"button\">Abrir</button><button id=\"other\" type=\"button\">Otro</button></div><div id=\"modal-root\"></div><div id=\"toast-root\"></div>";
const { installModalManager } = await import("../js/modal-manager.js");
{
  const modalRoot = $("#modal-root");
  const mm = installModalManager();
  const makeModal = (id, { wrapper = "" } = {}) => {
    const o = document.createElement("div");
    o.className = "modal-overlay";
    o.id = id;
    o.innerHTML = `<div class="modal"><div class="modal__header"><h3>Editar ${id}</h3><button type="button" class="modal__close" id="${id}-close" aria-label="Cerrar">✕</button></div>`
      + `<div class="modal__body"><input id="${id}-name" type="text"><button type="button" id="${id}-save">Guardar</button>`
      + `<button type="button" id="${id}-hidden" class="hidden">oculto</button><button type="button" id="${id}-off" disabled>off</button>`
      + `<div hidden><button type="button" id="${id}-wrap">en bloque oculto</button></div><button type="button" id="${id}-neg" tabindex="-1">no tabulable</button>${wrapper}</div></div>`;
    return o;
  };
  const press = (key, { shift = false } = {}) => {
    const ev = new window.KeyboardEvent("keydown", { key, shiftKey: shift, bubbles: true, cancelable: true });
    (document.activeElement || document.body).dispatchEvent(ev);
    return ev;
  };
  const active = () => document.activeElement && document.activeElement.id;

  const opener = $("#opener");
  opener.focus();
  eq("(jsdom) el botón de abrir tiene el foco", active(), "opener");
  const m1 = makeModal("m1");
  modalRoot.appendChild(m1);
  await tick(30);
  eq("la ventana se anuncia como diálogo modal", [m1.getAttribute("role"), m1.getAttribute("aria-modal")], ["dialog", "true"]);
  const title = $("h3", m1);
  check("aria-labelledby apunta al título (que recibe un id)", !!title.id && m1.getAttribute("aria-labelledby") === title.id);
  eq("si la ventana no pone el foco dentro, lo recibe ella misma (tabindex -1)", [document.activeElement === m1, m1.getAttribute("tabindex")], [true, "-1"]);

  let ev = press("Tab");
  eq("Tab desde la ventana va al primer control (el ✕) y no se escapa", [ev.defaultPrevented, active()], [true, "m1-close"]);
  $("#m1-save").focus();
  ev = press("Tab");
  eq("Tab en el ÚLTIMO control da la vuelta al primero (saltándose oculto, desactivado, bloque oculto y tabindex -1)", [ev.defaultPrevented, active()], [true, "m1-close"]);
  ev = press("Tab", { shift: true });
  eq("Mayús+Tab en el PRIMER control va al último tabulable (Guardar)", [ev.defaultPrevented, active()], [true, "m1-save"]);
  $("#m1-name").focus();
  ev = press("Tab");
  eq("Tab en medio de la ventana no se toca (lo resuelve el navegador)", ev.defaultPrevented, false);
  ev = press("Escape");
  check("Escape NO lo gestiona el gestor (cada ventana lo hace a su manera): la ventana sigue y el evento no se cancela", !ev.defaultPrevented && m1.isConnected);
  const ctrlTab = new window.KeyboardEvent("keydown", { key: "Tab", ctrlKey: true, bubbles: true, cancelable: true });
  $("#m1-save").focus();
  $("#m1-save").dispatchEvent(ctrlTab);
  eq("Ctrl+Tab (cambio de pestaña del navegador) no se toca", ctrlTab.defaultPrevented, false);

  // Una ventana que ya puso el foco en un campo propio no lo pierde.
  const m2 = makeModal("m2");
  modalRoot.appendChild(m2);
  $("#m2-name").focus();
  await tick(30);
  eq("si la ventana enfocó su campo, el gestor no le quita el foco", active(), "m2-name");
  ev = press("Tab");
  check("con dos ventanas apiladas, el Tab trabaja en la de ARRIBA (m2): no salta a m1", m2.contains(document.activeElement) || ev.defaultPrevented === false);
  $("#m2-save").focus();
  ev = press("Tab");
  eq("…y da la vuelta dentro de m2 (no entra en m1)", [ev.defaultPrevented, active()], [true, "m2-close"]);

  m2.remove();
  await tick(30);
  eq("al cerrar la de arriba, el foco perdido pasa a la ventana de debajo", document.activeElement === m1, true);
  m1.remove();
  await tick(30);
  eq("al cerrar la última, el foco vuelve a quien la abrió", active(), "opener");

  // No pisa un foco puesto por la app justo al cerrar.
  opener.focus();
  const m3 = makeModal("m3");
  modalRoot.appendChild(m3);
  await tick(30);
  m3.remove();
  $("#other").focus();
  await tick(30);
  eq("si la app pone el foco en otro sitio al cerrar, no se lo quita", active(), "other");

  // Quien abrió ya no está en pantalla (la barra se repintó): sin error y sin forzar nada.
  opener.focus();
  const m4 = makeModal("m4");
  modalRoot.appendChild(m4);
  await tick(30);
  opener.remove();
  let threw = false;
  try { m4.remove(); await tick(30); } catch (e) { threw = true; }
  eq("si el botón que abrió la ventana ya no existe, cerrar no falla", threw, false);
  $("#app-shell").insertAdjacentHTML("afterbegin", "<button id=\"opener\" type=\"button\">Abrir</button>");

  // Ventanas que ya traen su propio role="dialog": no se duplica el rol y reciben foco.
  const m5 = document.createElement("div");
  m5.className = "modal-overlay";
  m5.innerHTML = "<div class=\"modal\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Propia\"><button type=\"button\" id=\"m5-a\">A</button></div>";
  modalRoot.appendChild(m5);
  await tick(30);
  eq("con role=\"dialog\" propio dentro, el contenedor no recibe otro rol", m5.getAttribute("role"), null);
  eq("…y la ventana propia recibe el foco", document.activeElement === $("[role=\"dialog\"]", m5), true);
  m5.remove();
  await tick(30);

  // Título que llega tarde (la ventana de tarea pinta «Cargando…» y luego su contenido).
  const m6 = document.createElement("div");
  m6.className = "modal-overlay";
  m6.innerHTML = "<div class=\"modal\">Cargando…</div>";
  modalRoot.appendChild(m6);
  await tick(30);
  check("sin título todavía: queda el rol y aún no hay aria-labelledby", m6.getAttribute("role") === "dialog" && !m6.hasAttribute("aria-labelledby"));
  m6.innerHTML = "<div class=\"modal\"><div class=\"modal__header\"><h3>Nueva tarea</h3></div><button type=\"button\" id=\"m6-a\">A</button></div>";
  press("Tab");
  check("al pulsar Tab con el título ya pintado, la ventana se enlaza con él", !!m6.getAttribute("aria-labelledby") && document.getElementById(m6.getAttribute("aria-labelledby")).textContent === "Nueva tarea");
  m6.innerHTML = "<div class=\"modal\"><div class=\"modal__header\"><h3>Otro título</h3></div></div>";
  press("Tab");
  eq("si el título se repinta (id viejo ya no existe), se vuelve a enlazar", document.getElementById(m6.getAttribute("aria-labelledby")) && document.getElementById(m6.getAttribute("aria-labelledby")).textContent, "Otro título");
  m6.remove();
  await tick(30);

  // Ventana sin título de texto (tarea/oferta: campo de título editable): se nombra con el texto guía del campo.
  const m9 = document.createElement("div");
  m9.className = "modal-overlay";
  m9.innerHTML = "<div class=\"modal\"><div class=\"modal__header\"><button type=\"button\" id=\"m9-check\"></button><textarea class=\"modal__title-input\" id=\"m9-title\" aria-label=\"Título\" placeholder=\"Título de la tarea\">Mi tarea</textarea></div></div>";
  modalRoot.appendChild(m9);
  await tick(30);
  eq("sin h1–h4, la ventana se nombra con el placeholder del campo de título (aria-label) y no inventa aria-labelledby", [m9.getAttribute("aria-label"), m9.hasAttribute("aria-labelledby")], ["Título de la tarea", false]);
  m9.remove();
  await tick(30);

  // Capas que cuelgan de <body> (visor CAD, vista previa de archivos) también se adoptan.
  const cad = document.createElement("div");
  cad.className = "cad-viewer-overlay";
  cad.innerHTML = "<h2>Visor 3D</h2><button type=\"button\" id=\"cad-a\">A</button>";
  document.body.appendChild(cad);
  await tick(30);
  eq("una capa añadida directamente a <body> también se anuncia como diálogo", [cad.getAttribute("role"), cad.getAttribute("aria-modal")], ["dialog", "true"]);
  cad.remove();
  await tick(30);

  // Una capa envuelta en otro contenedor (se añade el contenedor, no la capa).
  const wrap = document.createElement("div");
  wrap.innerHTML = "<div class=\"modal-overlay\" id=\"inwrap\"><h3>Dentro</h3><button type=\"button\">x</button></div>";
  modalRoot.appendChild(wrap);
  await tick(30);
  eq("una capa dentro de un contenedor añadido también se adopta", $("#inwrap").getAttribute("role"), "dialog");
  wrap.remove();
  await tick(30);

  // Foco perdido (body) con una ventana abierta: el primer Tab entra en la ventana, no en la página de detrás.
  const m7 = makeModal("m7");
  modalRoot.appendChild(m7);
  $("#m7-name").focus();
  await tick(30);
  document.activeElement.blur();
  eq("(jsdom) el foco quedó en <body>", document.activeElement === document.body, true);
  ev = press("Tab");
  eq("con el foco perdido, Tab lleva al primer control de la ventana", [ev.defaultPrevented, active()], [true, "m7-close"]);
  document.activeElement.blur();
  ev = press("Tab", { shift: true });
  eq("…y Mayús+Tab al último", [ev.defaultPrevented, active()], [true, "m7-save"]);

  // Foco en una capa flotante propia (menú, aviso) que no es la ventana: no se le quita.
  const menu = document.createElement("div");
  menu.innerHTML = "<button type=\"button\" id=\"menu-a\">Opción</button>";
  document.body.appendChild(menu);
  $("#menu-a").focus();
  ev = press("Tab");
  eq("Tab dentro de un menú flotante (fuera de la ventana) no se redirige", ev.defaultPrevented, false);
  menu.remove();
  m7.remove();
  await tick(30);

  mm.uninstall();
  const m8 = makeModal("m8");
  modalRoot.appendChild(m8);
  await tick(30);
  eq("tras uninstall() las ventanas nuevas ya no se tocan", [m8.getAttribute("role"), m8.getAttribute("aria-modal")], [null, null]);
  m8.remove();
}

// ---------------------------------------------------------------- 3) aviso de conexión
const { installConnectionStatus, OFFLINE_TEXT, RECOVERED_TEXT } = await import("../js/connection-status.js");
{
  const cs = installConnectionStatus({ win: window, recoveredMs: 40 });
  const box = cs.element;
  check("el aviso empieza oculto, con role=status y colgado de <body>", box.hidden === true && box.getAttribute("role") === "status" && box.parentElement === document.body);
  window.dispatchEvent(new window.Event("online"));
  eq("«online» sin haber estado sin conexión no enseña nada", box.hidden, true);
  window.dispatchEvent(new window.Event("offline"));
  eq("al perder la red se ve y lo dice", [box.hidden, $(".connection-status__text", box).textContent, box.classList.contains("is-offline")], [false, OFFLINE_TEXT, true]);
  check("el texto de «sin conexión» explica qué pasa con los cambios", /Sin conexión/.test(OFFLINE_TEXT) && /cambios/.test(OFFLINE_TEXT));
  window.dispatchEvent(new window.Event("offline"));
  eq("un segundo «offline» no lo duplica", document.querySelectorAll(".connection-status").length, 1);
  window.dispatchEvent(new window.Event("online"));
  eq("al volver la red dice «Conexión recuperada» y sigue visible unos instantes", [box.hidden, $(".connection-status__text", box).textContent, box.classList.contains("is-online"), box.classList.contains("is-offline")], [false, RECOVERED_TEXT, true, false]);
  await tick(90);
  eq("…y se oculta solo pasado el tiempo", [box.hidden, box.classList.contains("is-online")], [true, false]);
  window.dispatchEvent(new window.Event("offline"));
  window.dispatchEvent(new window.Event("online"));
  window.dispatchEvent(new window.Event("offline"));
  await tick(90);
  eq("si se vuelve a cortar durante el «recuperada», el temporizador viejo no lo oculta", [box.hidden, box.classList.contains("is-offline")], [false, true]);
  cs.uninstall();
  eq("uninstall() quita el aviso del documento", document.querySelectorAll(".connection-status").length, 0);
  window.dispatchEvent(new window.Event("offline"));
  eq("…y ya no escucha los eventos", document.querySelectorAll(".connection-status").length, 0);

  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => false });
  const cs2 = installConnectionStatus({ win: window, recoveredMs: 40 });
  eq("si ya no hay red al arrancar, se enseña desde el principio", [cs2.element.hidden, cs2.element.classList.contains("is-offline")], [false, true]);
  cs2.uninstall();
  delete window.navigator.onLine;
}

// ---------------------------------------------------------------- 4) tema (theme-color) y pistas de arranque
const css = (f) => read(`css/${f}`);
const voidOf = (block) => (block.match(/--color-void:\s*(#[0-9A-Fa-f]{6})/) || [])[1];
const blockOf = (src, selector) => { const i = src.indexOf(selector); return i < 0 ? "" : src.slice(i, src.indexOf("}", i)); };
const vars = css("01-variables.css");
const voids = { dark: voidOf(blockOf(vars, ":root {")), light: voidOf(blockOf(vars, ":root[data-theme=\"light\"] {")), classic: voidOf(blockOf(vars, ":root[data-theme=\"classic\"] {")) };
{
  const { applyTheme, BROWSER_CHROME_COLORS } = await import("../js/theme.js");
  document.head.insertAdjacentHTML("beforeend", "<meta name=\"theme-color\" content=\"#000000\">");
  const meta = () => document.querySelector("meta[name=\"theme-color\"]").getAttribute("content");
  eq("los tres colores existen en 01-variables.css (--color-void de cada tema)", Object.values(voids).every((v) => /^#[0-9A-Fa-f]{6}$/.test(v)), true);
  eq("BROWSER_CHROME_COLORS coincide con --color-void de cada tema (oscuro, claro, clásico)", [BROWSER_CHROME_COLORS.dark, BROWSER_CHROME_COLORS.light, BROWSER_CHROME_COLORS.classic].map((c) => c.toUpperCase()), [voids.dark, voids.light, voids.classic].map((c) => c.toUpperCase()));
  applyTheme("light");
  eq("applyTheme('light') ajusta el theme-color", [document.documentElement.dataset.theme, meta()], ["light", BROWSER_CHROME_COLORS.light]);
  applyTheme("classic");
  eq("applyTheme('classic') ajusta el theme-color", [document.documentElement.dataset.theme, meta()], ["classic", BROWSER_CHROME_COLORS.classic]);
  applyTheme("loquesea");
  eq("un tema desconocido cae al oscuro, también en el theme-color", [document.documentElement.dataset.theme, meta()], ["dark", BROWSER_CHROME_COLORS.dark]);
  document.querySelector("meta[name=\"theme-color\"]").remove();
  let ok = true;
  try { applyTheme("light"); } catch (e) { ok = false; }
  eq("sin <meta name=theme-color> en la página, applyTheme no falla", ok, true);
  applyTheme("dark");
}
const html = read("index.html");
{
  const headEnd = html.indexOf("</head>");
  const head = html.slice(0, headEnd);
  const importedFirebase = new Set([...[...fs.readdirSync(path.join(rootDir, "js"), { recursive: true })].filter((f) => String(f).endsWith(".js")).flatMap((f) => [...fs.readFileSync(path.join(rootDir, "js", String(f)), "utf8").matchAll(/https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/firebase-[a-z-]+\.js/g)].map((m) => m[0]))]);
  const hinted = [...head.matchAll(/<link rel="modulepreload" href="(https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+)" crossorigin>/g)].map((m) => m[1]);
  eq("index.html precarga (modulepreload) app, auth y firestore del SDK de Firebase", hinted.map((u) => u.split("/").pop()).sort(), ["firebase-app.js", "firebase-auth.js", "firebase-firestore.js"]);
  check("…con la MISMA URL (versión incluida) que los imports reales de js/", hinted.every((u) => importedFirebase.has(u)), { hinted, importedFirebase: [...importedFirebase] });
  check("index.html hace preconnect a www.gstatic.com con crossorigin (los módulos se piden en modo CORS)", /<link rel="preconnect" href="https:\/\/www\.gstatic\.com" crossorigin>/.test(head));
  check("las pistas de red van ANTES de las hojas de estilo propias (se descubren antes)", head.indexOf("modulepreload") > 0 && head.indexOf("modulepreload") < head.indexOf("css/01-variables.css"));
  check("el logo de la pantalla de carga (lo primero que se ve) lleva fetchpriority=\"high\" y NO loading=\"lazy\"", /<img src="assets\/chusy-badge\.png" alt="" class="loading-screen__logo" fetchpriority="high"[^>]*>/.test(html) && !/loading-screen__logo[^>]*loading="lazy"/.test(html));
  check("index.html tiene <meta name=\"theme-color\"> (oscuro por defecto) y <meta name=\"description\">", /<meta name="theme-color" content="#17181A">/.test(head) && /<meta name="description" content="[^"]+">/.test(head));
  const scriptAt = head.indexOf("<script>");
  check("el <meta theme-color> va ANTES del script del tema (que lo ajusta antes del primer pintado) y éste usa los colores de claro y clásico", head.indexOf("name=\"theme-color\"") < scriptAt && /querySelector\('meta\[name="theme-color"\]'\)\.setAttribute\('content', cachedTheme === 'light' \? '#FCFCFB' : '#FFFFFF'\)/.test(head) && '#FCFCFB'.toUpperCase() === voids.light.toUpperCase() && '#FFFFFF' === voids.classic.toUpperCase());

  // Pruebas de mutación de check-integrity sobre una copia del proyecto (sin node_modules, dist ni .git).
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chusy-v97-"));
  fs.cpSync(rootDir, tmp, { recursive: true, filter: (src) => !/[\\/](node_modules|dist|\.git)([\\/]|$)/.test(src) });
  const run = () => spawnSync(process.execPath, [path.join(tmp, "scripts", "check-integrity.mjs")], { encoding: "utf8" });
  const base = run();
  eq("check-integrity pasa en una copia sin tocar", base.status, 0);
  const indexTmp = path.join(tmp, "index.html");
  const original = fs.readFileSync(indexTmp, "utf8");
  fs.writeFileSync(indexTmp, original.replace("firebasejs/12.15.0/firebase-app.js\" crossorigin>", "firebasejs/12.14.0/firebase-app.js\" crossorigin>"));
  let r = run();
  check("(mutación) un modulepreload de otra versión del SDK hace fallar check-integrity", r.status === 1 && /modulepreload/.test(r.stderr), r.stderr.slice(0, 200));
  fs.writeFileSync(indexTmp, original.replace("<link rel=\"preconnect\" href=\"https://www.gstatic.com\" crossorigin>\n", ""));
  r = run();
  check("(mutación) quitar el preconnect a www.gstatic.com hace fallar check-integrity", r.status === 1 && /preconnect/.test(r.stderr), r.stderr.slice(0, 200));
  fs.writeFileSync(indexTmp, original);
  const appTmp = path.join(tmp, "js", "app.js");
  const appOriginal = fs.readFileSync(appTmp, "utf8");
  fs.writeFileSync(appTmp, appOriginal + "\nconst lazyRota = () => import(\"./components/no-existe.js\");\n");
  r = run();
  check("(mutación) un import() dinámico a un archivo que no existe hace fallar check-integrity", r.status === 1 && /import\(\) dinámico roto/.test(r.stderr), r.stderr.slice(0, 200));
  fs.writeFileSync(appTmp, appOriginal + "\nconst lazyBuena = () => import(\"./theme.js\");\n");
  eq("…y uno que sí existe no molesta", run().status, 0);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 5) CSS
{
  const modern = css("15-modern.css");
  const base = css("02-base.css");
  const entry = css("styles.css");
  const imports = [...entry.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@import\s+'\.\/([^']+)'/g)].map((m) => m[1]);
  eq("15-modern.css es el ÚLTIMO módulo de styles.css (la capa va al final de la cascada)", imports[imports.length - 1], "15-modern.css");
  const linked = [...html.matchAll(/<link rel="stylesheet" href="css\/([^"?]+)\?v=(\d+)"/g)].map((m) => m[1]);
  eq("index.html enlaza los 15 módulos en el mismo orden que styles.css", linked, imports);
  eq("hay 15 módulos", imports.length, 15);

  // Variables: todo var(--x) de la capa nueva existe en 01-variables.css; la capa no define ni pisa variables de color de los temas.
  const used = [...new Set([...modern.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))];
  const missing = used.filter((v) => !new RegExp(`${v}\\s*:`).test(vars));
  eq("todas las variables que usa 15-modern.css existen en 01-variables.css", missing, []);
  check("15-modern.css no redefine variables de color (no pisa los temas) ni usa !important (solo aditiva)", !/--color-[\w-]+\s*:/.test(modern) && !/!important/.test(modern));

  check("accent-color de la marca en :root con --color-signal-text (el legible en los tres temas)", /:root \{ accent-color: var\(--color-signal-text\); \}/.test(modern));
  check("títulos con text-wrap: balance y párrafos con text-wrap: pretty", /h1, h2, h3, h4 \{ text-wrap: balance; \}/.test(modern) && /p, \.field__hint \{ text-wrap: pretty; \}/.test(modern));
  check("cifras tabulares en Lista, métricas y Gantt", /\.list-row, \.metrics, \.timeline__scroll[^{]*\{\s*font-variant-numeric: tabular-nums;/.test(modern));
  check("touch-action: manipulation en lo pulsable", /touch-action: manipulation;/.test(modern));
  check("overscroll-behavior contenido en ventanas y listas, y en x para Lista/Gantt/Tablero", /\.modal-overlay[^{]*\{ overscroll-behavior: contain; \}/.test(modern) && /\.list-table-scroll, \.timeline__scroll, \.board[^{]*\{ overscroll-behavior-x: contain; \}/.test(modern));
  check("las clases que cita la capa existen en el CSS o el JS de la app (no se escriben reglas al aire)", [".list-row", ".timeline__scroll", ".list-table-scroll", ".modal__body", ".sidebar__list", ".search-modal__results", ".notif-panel__list", ".drawing-table-scroll", ".orders-chips"].every((c) => imports.some((f) => css(f).includes(c))), null);
  check("pulsar un .btn/.chip usa scale (independiente de transform) y no transición propia que pise las existentes", /\.btn:active:not\(:disabled\), \.chip:active \{ scale: 0\.97; \}/.test(modern) && !/\.btn[^{]*\{[^}]*transition/.test(modern));
  check("esqueleto de carga: .skeleton con 3 barras y animación skeleton-shimmer", /\.skeleton \{/.test(modern) && /@keyframes skeleton-shimmer/.test(modern) && /\.skeleton > span:nth-child\(3\)/.test(modern));
  check("NO se quita ningún anillo de foco (outline: none): lo que recibe el foco por teclado siempre se ve", !/outline:\s*(none|0)\b/.test(modern));
  const zOf = (src, sel) => Number((src.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{[^}]*z-index:\\s*(\\d+)")) || [])[1]);
  const zPill = zOf(modern, ".connection-status");
  check("aviso de conexión: fijo ABAJO y centrado (arriba tapaba las pestañas de vista), respeta la zona segura y [hidden] lo oculta de verdad", /\.connection-status \{[^}]*position: fixed; bottom: calc\(18px \+ env\(safe-area-inset-bottom/.test(modern) && !/\.connection-status \{[^}]*\btop:/.test(modern) && /\.connection-status\[hidden\] \{ display: none; \}/.test(modern));
  check(`aviso de conexión: capa ${zPill} — por encima de la barra de selección (${zOf(css("10-components.css"), ".bulk-toolbar-anchor")}), por debajo de las ventanas (${zOf(css("07-modals.css"), ".modal-overlay")}) y del toast (${zOf(css("10-components.css"), ".toast-root")})`, zPill > zOf(css("10-components.css"), ".bulk-toolbar-anchor") && zPill < zOf(css("07-modals.css"), ".modal-overlay") && zPill < zOf(css("10-components.css"), ".toast-root"));
  check("si hay tareas seleccionadas (barra de selección múltiple) el aviso sube para no taparla", /body:has\(\.bulk-toolbar\) \.connection-status \{ bottom: calc\(84px/.test(modern));
  check("el movimiento reducido ya lo cubre 02-base.css (apaga el brillo del esqueleto y la entrada del aviso)", /prefers-reduced-motion: reduce[\s\S]*animation-duration: 0\.001ms !important/.test(base));

  // Barras de desplazamiento: propiedad estándar + contraste ≥ 3:1 contra los fondos de cada tema; los navegadores sin scrollbar-color conservan ::-webkit-scrollbar.
  const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const thumbDark = (base.match(/:root \{[^}]*--scrollbar-thumb:\s*(#[0-9A-Fa-f]{6})/) || [])[1];
  const thumbLight = (base.match(/:root\[data-theme="light"\],\s*:root\[data-theme="classic"\] \{ --scrollbar-thumb:\s*(#[0-9A-Fa-f]{6})/) || [])[1];
  check("02-base.css usa scrollbar-color estándar en :root con el pulgar y la pista como variables", /:root \{[^}]*scrollbar-color: var\(--scrollbar-thumb\) var\(--scrollbar-track\);/.test(base) && !!thumbDark && !!thumbLight, { thumbDark, thumbLight });
  const panelOf = (selector) => (blockOf(vars, selector).match(/--color-panel:\s*(#[0-9A-Fa-f]{6})/) || [])[1];
  const bgs = { dark: [voids.dark, panelOf(":root {")], light: [voids.light, panelOf(":root[data-theme=\"light\"] {")], classic: [voids.classic, panelOf(":root[data-theme=\"classic\"] {")] };
  for (const [theme, thumb] of [["dark", thumbDark], ["light", thumbLight], ["classic", thumbLight]]) {
    const worst = Math.min(...bgs[theme].filter(Boolean).map((bg) => contrast(thumb, bg)));
    check(`barra de desplazamiento (${theme}): el pulgar ${thumb} tiene ≥ 3:1 contra el fondo y el panel (peor caso ${worst.toFixed(2)}:1)`, worst >= 3, { thumb, bgs: bgs[theme] });
  }
  check("los navegadores sin scrollbar-color conservan ::-webkit-scrollbar dentro de @supports not", /@supports not \(scrollbar-color: auto\) \{[^@]*::-webkit-scrollbar \{ width: 10px; height: 10px; \}[^@]*::-webkit-scrollbar-thumb \{ background: var\(--scrollbar-thumb\); border-radius: 8px; \}/.test(base) && !/^::-webkit-scrollbar/m.test(base));
  check("no se usa scrollbar-width distinto de auto en ningún módulo CSS, salvo la lista del calendario laboral (.wc-list: barra fina fijada a propósito en la v82, con prueba propia)", imports.every((f) => !/scrollbar-width:\s*(thin|none)/.test(css(f).replace(/\.wc-list\s*\{[^}]*\}/g, ""))));
  check("…y esa lista usa ahora el pulgar con contraste (--scrollbar-thumb) en vez de un gris claro fijo, sin perder su barra fina ni la regla de WebKit", /\.wc-list \{[^}]*scrollbar-width: thin; scrollbar-color: var\(--scrollbar-thumb\) transparent;/.test(css("07-modals.css")) && /\.wc-list::-webkit-scrollbar-thumb \{ background: var\(--scrollbar-thumb\); border-radius: 4px; \}/.test(css("07-modals.css")));
  check("el anillo de foco ya no fuerza border-radius (el contorno sigue la forma del elemento)", /:focus-visible \{\s*outline: 2px solid var\(--color-signal-text\);\s*outline-offset: 2px;\s*\}/.test(base));
  // El acento de los controles nativos se ve en los tres temas (≥ 3:1 contra el fondo).
  const accents = { dark: (blockOf(vars, ":root {").match(/--color-signal-text:\s*(#[0-9A-Fa-f]{6})/) || [])[1], light: (blockOf(vars, ":root[data-theme=\"light\"] {").match(/--color-signal-text:\s*(#[0-9A-Fa-f]{6})/) || [])[1], classic: (blockOf(vars, ":root[data-theme=\"classic\"] {").match(/--color-signal-text:\s*(#[0-9A-Fa-f]{6})/) || [])[1] };
  for (const theme of ["dark", "light", "classic"]) check(`accent-color (${theme}): ${accents[theme]} tiene ≥ 3:1 contra el fondo ${voids[theme]}`, !!accents[theme] && contrast(accents[theme], voids[theme]) >= 3, { accent: accents[theme], bg: voids[theme] });
}

// ---------------------------------------------------------------- 6) entrega
{
  const linkVersions = [...html.matchAll(/css\/[\w-]+\.css\?v=(\d+)/g)].map((m) => Number(m[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 97)", new Set(linkVersions).size + ":" + linkVersions.length + ":" + (linkVersions[0] >= 97), "1:15:true");
  const major = (f) => parseInt(JSON.parse(read(f)).version, 10);
  check("package.json y package-lock.json: versión ≥ 97, la misma, y a la par con el ?v= de index.html", major("package.json") >= 97 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version && major("package.json") === linkVersions[0]);
  const { RELEASES } = await import("../js/whats-new.js");
  const r97 = RELEASES.find((r) => r.id === 97);
  check("Novedades: entrada id 97 con fecha, título y frases, y no es posterior a la más reciente", !!r97 && RELEASES[0].id >= 97 && /^\d{4}-\d{2}-\d{2}$/.test(r97.date) && r97.title.length > 10 && r97.items.length >= 3 && r97.items.every((t) => t.length > 20));
  check("Novedades: los ids siguen estrictamente descendentes (sin repetir)", RELEASES.every((r, i) => i === 0 || r.id < RELEASES[i - 1].id));
  const readme = read("README.md");
  check("README: historial v96 → v97 (Chusy-97.zip) y la sección 3.28 (v97)", /v96 → v97 \(Chusy-97\.zip\)/.test(readme) && /### 3\.28 [^\n]*\(v97\)/.test(readme));
  check("README: documenta los tres módulos JS nuevos y el CSS nuevo", ["render-scheduler.js", "modal-manager.js", "connection-status.js", "15-modern.css"].every((f) => readme.includes(f)));
  check("README: recuerda que al subir el SDK de Firebase hay que cambiar las URLs de modulepreload y deja constancia de lo evaluado y descartado", /URLs de `modulepreload`/.test(readme) && /Evaluado y dejado fuera/.test(readme));
  check("README: la estructura ya habla de 15 módulos CSS", /15-modern\.css\s+Los 15 módulos CSS/.test(readme));
  check("sin firestore.rules nuevas: no se toca el archivo en la v97 (no hay que republicar)", !/v97/.test(read("firestore.rules")));
  check("js/firebase-config.js no se menciona ni se toca en los módulos nuevos", ["js/render-scheduler.js", "js/modal-manager.js", "js/connection-status.js"].every((f) => !/firebase-config/.test(read(f))));
  check("los tres módulos nuevos son puros respecto a Firebase (no importan nada del SDK ni de la app)", ["js/render-scheduler.js", "js/modal-manager.js", "js/connection-status.js"].every((f) => !/^\s*import\s/m.test(read(f))));
}

done("v97 · Modernización general: repintado agrupado, arranque, ventanas accesibles, aviso de conexión y capa de CSS");
