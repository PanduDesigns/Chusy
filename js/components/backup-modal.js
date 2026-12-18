// ============================================================================
// Modal (solo administradores): «Copias de seguridad» (v108). Enseña cuándo fue la última copia en Drive y cuándo toca la próxima, deja hacer
// una ahora, ajustar cada cuántos días y cuántas se guardan, y RESTAURAR desde una copia (colecciones a elegir, «solo lo que falta» o «volver a
// como estaba», y opcionalmente un solo proyecto). El motor está en backup-engine.js y el servicio en backup-service.js; ver el apartado 3.42 del README.
// `deps.service` (pruebas) sustituye al servicio real.
// ============================================================================
import { el, escapeHtml, showToast } from "../utils.js";
import { RESTORABLE_COLLECTIONS, COLLECTION_LABELS, nextBackupAt } from "../backup-engine.js";

const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" }) : "—");
const fmtMB = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const EVERY_OPTIONS = [1, 3, 7, 14, 30];
const KEEP_OPTIONS = [4, 8, 12, 24, 52];

export async function openBackupModal({ currentUser, deps = {} }) {
  const root = document.getElementById("modal-root");
  const service = deps.service || (await (await import("../backup-service.js")).getBackupService());
  let state = await service.readState();
  let backups = null, chosen = null, running = false, controller = null, projectsOfBackup = [];

  const overlay = el(`
    <div class="modal-overlay">
      <div class="modal bk-modal">
        <div class="modal__header">
          <h3 style="font-size:16px;">Copias de seguridad</h3>
          <button class="modal__close" id="bk-close">✕</button>
        </div>
        <div class="modal__body">
          <div class="bk-status" id="bk-status" aria-live="polite"></div>
          <div class="bk-row">
            <button class="btn btn--primary btn--sm" id="bk-run">Hacer una copia ahora</button>
            <button class="btn btn--ghost btn--sm" id="bk-cancel" hidden>Cancelar</button>
          </div>
          <div class="bk-progress" id="bk-progress" aria-live="polite" hidden></div>

          <div class="bk-box">
            <div class="bk-box__title">Copia automática</div>
            <label class="bk-check"><input type="checkbox" id="bk-enabled"> Hacerla sola (la lanza el primer administrador que abra Chusy cuando toque)</label>
            <div class="bk-row">
              <label class="bk-inline">Cada <select id="bk-every" class="field__input">${EVERY_OPTIONS.map((n) => `<option value="${n}">${n === 1 ? "día" : `${n} días`}</option>`).join("")}</select></label>
              <label class="bk-inline">Guardar las últimas <select id="bk-keep" class="field__input">${KEEP_OPTIONS.map((n) => `<option value="${n}">${n} copias</option>`).join("")}</select></label>
              <button class="btn btn--ghost btn--sm" id="bk-save">Guardar</button>
            </div>
            <p class="field__hint" style="margin:0;">Cada copia guarda la base de datos entera (proyectos, tareas con sus comentarios, etiquetas, piezas y notas del visor, papelera y ajustes) en Drive, en
              «Copias de seguridad». Los archivos adjuntos se copian dentro de Drive una sola vez y no se borran solos. Las notificaciones y las cuentas de acceso no se guardan.</p>
          </div>

          <div class="bk-box">
            <div class="bk-box__title">Restaurar</div>
            <div class="bk-row"><button class="btn btn--ghost btn--sm" id="bk-list">Ver las copias que hay en Drive</button></div>
            <div id="bk-backups"></div>
            <div id="bk-restore" hidden></div>
          </div>
          <div class="bk-result" id="bk-result" aria-live="polite"></div>
        </div>
        <div class="modal__footer"><button class="btn btn--ghost" id="bk-done" style="margin-left:auto;">Cerrar</button></div>
      </div>
    </div>
  `);
  root.appendChild(overlay);
  const $ = (sel) => overlay.querySelector(sel);

  function renderState() {
    const next = nextBackupAt(state);
    const parts = [];
    if (state.running) parts.push(`<div class="bk-pill bk-pill--run">⏳ Se está haciendo una copia (${escapeHtml(state.running.name || "otro administrador")}, desde ${fmtDate(state.running.since)}).</div>`);
    parts.push(state.lastSuccessAt
      ? `<div>Última copia buena: <b>${fmtDate(state.lastSuccessAt)}</b>${state.lastSummary ? ` — ${state.lastSummary.tasks} tareas, ${state.lastSummary.projects} proyectos${state.lastSummary.files ? `, ${state.lastSummary.files.referenced} archivos (${state.lastSummary.files.copied} nuevos)` : ""}${state.lastSummary.bytes ? `, ${fmtMB(state.lastSummary.bytes)} de datos` : ""}` : ""}.</div>`
      : `<div><b>Todavía no se ha hecho ninguna copia.</b></div>`);
    parts.push(state.enabled ? `<div>Próxima: <b>${next ? fmtDate(next) : "en cuanto entre un administrador"}</b>${next && next < Date.now() ? " (toca ya)" : ""}.</div>` : `<div class="bk-warn">⚠️ La copia automática está apagada.</div>`);
    if (state.lastError) parts.push(`<div class="bk-warn">⚠️ El último intento falló (${fmtDate(state.lastAttemptAt)}): ${escapeHtml(state.lastError)}</div>`);
    if (state.lastSummary && state.lastSummary.omitted) parts.push(`<div class="bk-warn">⚠️ La última copia no pudo leer ${state.lastSummary.omitted} cosas (mira el detalle al hacer otra a mano).</div>`);
    $("#bk-status").innerHTML = parts.join("");
    $("#bk-enabled").checked = state.enabled;
    $("#bk-every").value = String(state.everyDays);
    $("#bk-keep").value = String(state.keep);
  }
  renderState();

  const setBusy = (busy) => {
    running = busy;
    $("#bk-run").disabled = busy; $("#bk-list").disabled = busy;
    $("#bk-cancel").hidden = !busy;
    $("#bk-progress").hidden = !busy;
    overlay.querySelectorAll("[data-bk-action]").forEach((b) => { b.disabled = busy; });
  };
  const progress = (p) => { $("#bk-progress").textContent = p.message || ""; };
  const result = (html, kind = "ok") => { const r = $("#bk-result"); r.className = `bk-result bk-result--${kind}`; r.innerHTML = html; };

  $("#bk-run").addEventListener("click", async () => {
    if (running) return;
    controller = new AbortController();
    setBusy(true); result("");
    try {
      const r = await service.runNow({ uid: currentUser.uid, name: currentUser.name || currentUser.email || "", onProgress: progress, signal: controller.signal });
      if (r.ok) {
        const s = r.summary;
        const omitted = (s.omitted || []).map((o) => `<li><b>${escapeHtml(o.name)}</b>: ${escapeHtml(o.reason)}</li>`).join("");
        result(`✅ Copia hecha: <b>${escapeHtml(s.name)}</b> — ${s.counts.tasks ?? 0} tareas, ${s.counts.projects ?? 0} proyectos, ${s.counts.comments ?? 0} comentarios, ${s.files.referenced} archivos (${s.files.copied} copiados ahora, ${s.files.reused} ya estaban)` +
          `${s.files.failed ? `. <b>${s.files.failed} archivos no se pudieron copiar</b> (su original ya no existe)` : ""}${s.pruned ? `. Se retiraron ${s.pruned} copias antiguas` : ""}.${omitted ? `<ul>${omitted}</ul>` : ""}`);
        showToast("Copia de seguridad hecha", "success");
      } else if (r.skipped === "running") result("Ya hay una copia en marcha (otro administrador).", "warn");
      else result(escapeHtml(r.error || "No se pudo hacer la copia."), r.cancelled ? "warn" : "error");
    } catch (e) { result(escapeHtml(e.message || String(e)), "error"); }
    finally { controller = null; setBusy(false); state = await service.readState().catch(() => state); renderState(); }
  });
  $("#bk-cancel").addEventListener("click", () => { if (controller) controller.abort(); });

  $("#bk-save").addEventListener("click", async () => {
    try {
      const data = await import("../data/backup.js");
      await (deps.saveSettings || data.saveBackupSettings)({ enabled: $("#bk-enabled").checked, everyDays: Number($("#bk-every").value), keep: Number($("#bk-keep").value) }, currentUser.uid);
      state = await service.readState(); renderState();
      showToast("Ajustes de la copia guardados", "success");
    } catch (e) { result(`No se pudieron guardar los ajustes: ${escapeHtml(e.message || e)}`, "error"); }
  });

  // ---------------------------------------------------------------- restaurar
  $("#bk-list").addEventListener("click", async () => {
    setBusy(true); progress({ message: "Buscando copias en Drive…" }); result("");
    try { backups = await service.listBackups(); } catch (e) { backups = []; result(`No se pudo leer la lista: ${escapeHtml(e.message || e)}`, "error"); }
    setBusy(false);
    const box = $("#bk-backups");
    if (!backups.length) { box.innerHTML = `<p class="field__hint">No hay copias en Drive.</p>`; return; }
    box.innerHTML = backups.map((b, i) => b.manifest
      ? `<label class="bk-item"><input type="radio" name="bk-pick" value="${i}"> <b>${escapeHtml(b.name)}</b> <span>${b.manifest.counts.tasks ?? 0} tareas · ${b.manifest.counts.projects ?? 0} proyectos · ${b.manifest.files.referenced} archivos${b.manifest.omitted && b.manifest.omitted.length ? " · ⚠️ con avisos" : ""}</span></label>`
      : `<div class="bk-item bk-item--bad">${escapeHtml(b.name)} <span>incompleta (se cortó): no se puede restaurar</span></div>`).join("");
    box.querySelectorAll("input[name=bk-pick]").forEach((r) => r.addEventListener("change", () => pick(backups[Number(r.value)])));
  });

  async function pick(b) {
    chosen = b;
    projectsOfBackup = [];
    try { const engineDocs = await service.readParts(b, "projects"); projectsOfBackup = engineDocs.map((d) => ({ id: d.id, name: (d.data && d.data.name) || d.id })).sort((x, y) => String(x.name).localeCompare(String(y.name), "es")); } catch (e) { projectsOfBackup = []; }
    const box = $("#bk-restore");
    box.hidden = false;
    box.innerHTML = `
      <div class="bk-box__sub">Restaurar desde <b>${escapeHtml(b.name)}</b></div>
      <div class="bk-cols">${RESTORABLE_COLLECTIONS.map((c) => `<label class="bk-check"><input type="checkbox" data-col="${c}" ${c === "meta" ? "" : "checked"}> ${escapeHtml(COLLECTION_LABELS[c])}${b.manifest.counts[c] !== undefined ? ` <span>(${b.manifest.counts[c]})</span>` : ""}</label>`).join("")}</div>
      <label class="bk-inline">Solo este proyecto <select id="bk-project" class="field__input"><option value="">— todos —</option>${projectsOfBackup.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join("")}</select></label>
      <div class="bk-modes">
        <label class="bk-check"><input type="radio" name="bk-mode" value="missing" checked> <b>Solo lo que falta</b> — recupera lo que ahora no existe (borrados) y no toca nada de lo que hay.</label>
        <label class="bk-check"><input type="radio" name="bk-mode" value="overwrite"> <b>Volver a como estaba</b> — lo que existe se sobrescribe con la copia (se pierden los cambios hechos después). No borra lo creado después.</label>
      </div>
      <div class="bk-row">
        <button class="btn btn--ghost btn--sm" data-bk-action id="bk-preview">Ver qué se restauraría</button>
        <button class="btn btn--primary btn--sm" data-bk-action id="bk-do">Restaurar</button>
      </div>`;
    box.querySelector("#bk-preview").addEventListener("click", () => doRestore(true));
    box.querySelector("#bk-do").addEventListener("click", () => doRestore(false));
    box.querySelector("[name=bk-mode]:checked");
  }

  function restoreOptions() {
    const box = $("#bk-restore");
    return {
      backup: chosen,
      collections: [...box.querySelectorAll("[data-col]")].filter((c) => c.checked).map((c) => c.dataset.col),
      mode: box.querySelector("[name=bk-mode]:checked").value,
      projectId: box.querySelector("#bk-project").value || null,
    };
  }

  async function doRestore(dryRun) {
    if (running || !chosen) return;
    const opts = restoreOptions();
    if (!opts.collections.length) { result("Marca al menos una cosa que restaurar.", "warn"); return; }
    if (!dryRun) {
      const msg = opts.mode === "overwrite"
        ? `Se van a SOBRESCRIBIR los datos actuales con los de la copia «${chosen.name}». Los cambios hechos después de esa fecha, en lo que se restaure, se perderán. ¿Seguir?`
        : `Se van a recuperar los datos que faltan de la copia «${chosen.name}». ¿Seguir?`;
      if (!window.confirm(msg)) return;
    }
    controller = new AbortController();
    setBusy(true); result("");
    try {
      const r = await service.restore({ ...opts, dryRun, onProgress: progress, signal: controller.signal });
      const lines = Object.entries(r.counts).map(([k, n]) => `${escapeHtml(COLLECTION_LABELS[k] || k)}: <b>${n}</b>${r.skippedExisting[k] ? ` (${r.skippedExisting[k]} ya existían)` : ""}`);
      if (dryRun) result(`Se restaurarían: ${lines.join(" · ") || "nada (todo está ya en su sitio)"}.`);
      else {
        const f = r.files;
        result(`✅ Restaurado: ${lines.join(" · ") || "nada"}.${f && f.recovered ? ` ${f.recovered} archivos recuperados desde la copia (carpeta «Archivos recuperados»).` : ""}${f && f.lost.length ? ` <b>${f.lost.length} archivos no se pudieron recuperar.</b>` : ""}` +
          `${r.errors.length ? `<ul>${r.errors.map((e) => `<li><b>${escapeHtml(e.path)}</b>: ${escapeHtml(e.message)}</li>`).join("")}</ul>` : ""}`, r.errors.length ? "warn" : "ok");
        if (!r.errors.length) showToast("Restauración terminada", "success");
      }
    } catch (e) { result(escapeHtml(e.message || String(e)), e && e.name === "AbortError" ? "warn" : "error"); }
    finally { controller = null; setBusy(false); }
  }

  const close = () => { if (controller) controller.abort(); overlay.remove(); };
  $("#bk-close").addEventListener("click", close);
  $("#bk-done").addEventListener("click", close);
  overlay.addEventListener("mousedown", (ev) => { if (ev.target === overlay && !running) close(); });
  return { close };
}
