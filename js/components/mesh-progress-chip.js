// ============================================================================
// Indicador de las mallas 3D (v103): una pastilla abajo en el centro que dice qué está calculando este ordenador (el barrido del administrador o la malla de
// un STEP recién subido) y deja pararlo. Solo se ve mientras hay trabajo. La lógica está en cad-mesh-service.js; esto solo pinta su estado.
//   mountMeshProgressChip(service, { root }) → función para quitarlo
// ============================================================================
import { formatBytes } from "../drive-files.js";

/** La frase del indicador para un estado del servicio (aparte para poder probarla). */
export function meshChipText(s) {
  if (!s || !s.busy) return "";
  const name = s.name ? `«${s.name}»` : "";
  if (s.kind === "upload") return `Preparando la malla 3D ${name}${s.text && s.text !== "Preparando la malla 3D…" ? ` · ${s.text}` : "…"}`.replace(/\s+/g, " ").trim();
  const count = s.total ? `${s.index} de ${s.total} · ` : "";
  const progress = s.bytes && s.loaded ? ` (${formatBytes(s.loaded)} de ${formatBytes(s.bytes)})` : "";
  return `Mallas 3D para las tablets · ${count}${name ? `${name} · ` : ""}${s.text || ""}${progress}`.replace(/\s+/g, " ").trim();
}

export function mountMeshProgressChip(service, { root = document.body } = {}) {
  const chip = document.createElement("div");
  chip.className = "mesh-chip";
  chip.setAttribute("role", "status");
  chip.hidden = true;
  const text = document.createElement("span");
  text.className = "mesh-chip__text";
  const stopBtn = document.createElement("button");
  stopBtn.type = "button";
  stopBtn.className = "mesh-chip__stop";
  stopBtn.textContent = "Detener";
  stopBtn.addEventListener("click", () => service.stop());
  chip.append(text, stopBtn);
  root.appendChild(chip);
  const paint = (s) => {
    const t = meshChipText(s);
    chip.hidden = !t;
    text.textContent = t;
    text.title = t;
  };
  const off = service.subscribe(paint);
  paint(service.getState());
  return () => { off(); chip.remove(); };
}
