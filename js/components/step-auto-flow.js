// ============================================================================
// Conversión automática a STP al subir un .ipt/.iam (v98) — la misma para TODOS los sitios donde se suben archivos.
//
// Hasta la v97 esta lógica vivía dentro de file-attachments.js (adjuntos de una tarea) y el «Visualizador de piezas» («⬆ Subir piezas»,
// parts-upload-modal.js) se saltaba la conversión. Ahora los dos usan este módulo:
//
//   const flow = createStepAutoFlow({ enqueue, getKnown, onPendingChange, labels });
//   flow.addFiles(files)   reparte el lote: lo que ya está listo se encola; un .ipt/.iam sin su .STEP/.STP (ni en el lote, ni ya subido, ni en
//                          cola) hace, según la preferencia recordada (step-bridge.js): preguntar la primera vez, convertir solo, o solo subir el nativo.
//   flow.pending()         conversiones en curso (para no dar por terminada la subida mientras se crea el STP)
//   flow.destroy()         cierra la pregunta y cancela las conversiones (al cerrar la ventana)
//
//   enqueue(file)          añade un archivo a la subida del sitio que lo usa (adjunto de tarea, lista de «Subir piezas»…)
//   getKnown()             `[{ name }]` de lo que ya hay (para saber si el .ipt/.iam ya trae su STEP gemelo)
//   onPendingChange(n)     opcional: avisa al cambiar el número de conversiones en curso
//   labels.target          a dónde va el STP al crearse («a la tarea», «a la subida»…) — solo para el aviso
//
// El STP creado vuelve a pasar por `addFiles` (es un STEP: va directo a `enqueue`). Si falla, el aviso ofrece «Reintentar» y «Subir el .STP a mano».
// Este archivo no habla con Drive ni con Firestore.
// ============================================================================
import { partitionUploadBatch } from "../cad-viewer.js";
import { openCadUploadAssistant } from "./cad-upload-assistant.js";
import { startStepConversion, describeStepStatus, getStepAutoMode, setStepAutoMode, isStepHelperPlatform } from "../step-bridge.js";
import { createConversionNotice } from "./step-convert-tray.js";
import { launchStepUrl } from "./convert-step-launcher.js";

export function createStepAutoFlow({ enqueue, getKnown = () => [], onPendingChange = null, labels = {}, deps = {} }) {
  const target = labels.target || "a la subida";
  const startConversion = deps.startStepConversion || startStepConversion;
  const platformOk = deps.isStepHelperPlatform || isStepHelperPlatform;
  let destroyed = false;
  let assistant = null; // la pregunta de la primera vez abierta
  const conversions = new Set();
  const changed = () => { if (onPendingChange) onPendingChange(conversions.size); };

  function addFiles(files) {
    if (destroyed) return;
    const list = Array.from(files || []).filter(Boolean);
    const { ready, needsStep } = partitionUploadBatch(list, getKnown());
    if (!needsStep.length) { ready.forEach((f) => enqueue(f)); return; }
    const mode = platformOk() ? getStepAutoMode() : "off";
    if (mode === "ask") { ready.forEach((f) => enqueue(f)); askForStep(needsStep); return; }
    const natives = new Set(needsStep);
    list.forEach((f) => { enqueue(f); if (natives.has(f) && mode === "on") convertAutomatically(f); }); // en el orden elegido

  }

  /** La pregunta de la primera vez: activar la conversión automática, subir solo el nativo esta vez, o no convertir nunca. */
  function askForStep(natives) {
    const handle = openCadUploadAssistant({ files: natives });
    if (handle.merged) return;
    assistant = handle;
    handle.result.then(({ action, files: asked }) => {
      if (assistant === handle) assistant = null;
      if (destroyed || action === "cancel") return;
      if (action === "enable") setStepAutoMode("on");
      if (action === "disable") setStepAutoMode("off");
      asked.forEach((f) => { enqueue(f); if (action === "enable") convertAutomatically(f); });
    });
  }

  /** Crea el STP de un .ipt/.iam con el ayudante de Windows y, en cuanto llega, lo manda a la subida. */
  function convertAutomatically(file) {
    const notice = createConversionNotice(file.name);
    notice.update(describeStepStatus({ status: "launching" }));
    const job = startConversion({
      fileName: file.name, size: file.size, lastModified: file.lastModified, launch: launchStepUrl,
      onStatus: (st) => notice.update(describeStepStatus(st)),
    });
    conversions.add(job);
    changed();
    job.promise.then((res) => {
      conversions.delete(job);
      changed();
      if (res.ok) {
        notice.success(`${res.file.name} creado: se sube ${target}.`);
        if (!destroyed) addFiles([res.file]);
        return;
      }
      if (res.reason === "cancelled") { notice.close(); return; }
      notice.fail(res.message, [
        ...(res.reason === "unsupported" ? [] : [{ label: "Reintentar", onClick: () => { if (!destroyed) convertAutomatically(file); } }]),
        { label: "Subir el .STP a mano", onClick: () => pickStepManually() },
      ]);
    });
  }

  function pickStepManually() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".step,.stp";
    input.multiple = true;
    input.style.display = "none";
    input.addEventListener("change", () => { const picked = Array.from(input.files || []); input.remove(); if (!destroyed) addFiles(picked); });
    document.body.appendChild(input);
    input.click();
  }

  return {
    addFiles,
    pending: () => conversions.size,
    destroy() {
      destroyed = true;
      if (assistant) { assistant.close(); assistant = null; }
      conversions.forEach((job) => job.cancel());
      conversions.clear();
      changed();
    },
  };
}
