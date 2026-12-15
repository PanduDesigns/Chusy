// ============================================================================
// Aviso «se acaba de subir un STEP» (v103). Los sitios que suben archivos (file-attachments.js, parts-upload-modal.js) lo anuncian con un evento del
// navegador y el servicio de mallas (cad-mesh-service.js) lo escucha: así los componentes no dependen de Drive ni de Firebase y se prueban igual que antes.
//   detail = { file: File, driveId, name, size }
// ============================================================================
export const STEP_UPLOADED_EVENT = "chusy:step-uploaded";

export function announceStepUploaded({ file, driveId, name, size } = {}) {
  if (!file || !driveId || !/\.(step|stp)$/i.test(String(name || file.name || "")) || typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try { window.dispatchEvent(new window.CustomEvent(STEP_UPLOADED_EVENT, { detail: { file, driveId, name: String(name || file.name || ""), size: Number(size) || Number(file.size) || 0 } })); } catch (e) { /* un aviso que no sale no impide la subida */ }
}
