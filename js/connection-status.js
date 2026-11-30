// ============================================================================
// Aviso discreto de conexión (v97).
//
// Desde la v72 Firestore guarda una copia local: sin red, Chusy sigue
// enseñando lo último que cargó y los cambios se quedan en cola hasta que
// vuelve la conexión. Pero nada lo decía, y alguien que edita una tarea sin red
// podía creer que se había guardado (o que Chusy se había colgado). Esto pone una
// pastilla pequeña abajo, solo mientras no hay conexión, y un «Conexión
// recuperada» de unos segundos al volver.
//
// Se apoya en los eventos online/offline del navegador: detectan que el
// ordenador pierde la red, no que internet «no llegue» detrás de un wifi sin
// salida. Para eso último Firestore ya reintenta solo.
// ============================================================================

export const OFFLINE_TEXT = "Sin conexión · los cambios se enviarán al volver la red";
export const RECOVERED_TEXT = "Conexión recuperada";

/**
 * @param {{win?: Window, recoveredMs?: number}} [options]
 * @returns {{element: HTMLElement, uninstall: () => void}}
 */
export function installConnectionStatus({ win = window, recoveredMs = 2800 } = {}) {
  const doc = win.document;
  const box = doc.createElement("div");
  box.className = "connection-status";
  box.setAttribute("role", "status");
  box.hidden = true;
  box.innerHTML = "<span class=\"connection-status__dot\" aria-hidden=\"true\"></span><span class=\"connection-status__text\"></span>";
  doc.body.appendChild(box);
  const text = box.querySelector(".connection-status__text");
  let timer = null;

  function goOffline() {
    win.clearTimeout(timer);
    box.classList.remove("is-online");
    box.classList.add("is-offline");
    text.textContent = OFFLINE_TEXT;
    box.hidden = false;
  }

  function goOnline() {
    if (!box.classList.contains("is-offline")) return; // no había aviso de «sin conexión»: nada que recuperar
    win.clearTimeout(timer);
    box.classList.remove("is-offline");
    box.classList.add("is-online");
    text.textContent = RECOVERED_TEXT;
    timer = win.setTimeout(() => { box.hidden = true; box.classList.remove("is-online"); }, recoveredMs);
  }

  win.addEventListener("offline", goOffline);
  win.addEventListener("online", goOnline);
  if (win.navigator && win.navigator.onLine === false) goOffline();

  return {
    element: box,
    uninstall() {
      win.clearTimeout(timer);
      win.removeEventListener("offline", goOffline);
      win.removeEventListener("online", goOnline);
      box.remove();
    },
  };
}
