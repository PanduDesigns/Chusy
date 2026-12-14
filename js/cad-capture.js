// ============================================================================
// Captura de imagen del visor 3D (v102). Compone la imagen del lienzo WebGL con las etiquetas HTML (cotas, marcadores, notas) y un pie con el nombre
// de la pieza y la fecha; la entrega como PNG para copiar, descargar o adjuntar. Lógica con el DOM inyectable (para probarla sin navegador).
//
//   composeCapture(source, { labels, caption, createCanvas })   → canvas con la imagen final (el 3D tal cual + etiquetas + pie)
//   canvasToBlob(canvas)                                        → Promise<Blob PNG>
//   captureFileName(name, date)                                 → «pieza-20261210-1530.png»
//   copyImageToClipboard(blob, nav) / downloadBlob(blob, fileName, doc)
//
// `labels` = [{ x, y, lines: [texto, …], kind }] en píxeles del visor; `ratio` = píxeles del lienzo por píxel del visor.
// ============================================================================
export function captureFileName(name, date = new Date()) {
  const base = String(name || "pieza").replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") || "pieza";
  const p = (n) => String(n).padStart(2, "0");
  return `${base}-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.png`;
}

export function composeCapture(source, { labels = [], caption = "", ratio = 1, createCanvas = () => document.createElement("canvas") } = {}) {
  const w = source.width, h = source.height;
  const footer = caption ? Math.round(26 * Math.max(1, ratio)) : 0;
  const out = createCanvas();
  out.width = w; out.height = h + footer;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Este navegador no puede componer la imagen.");
  ctx.drawImage(source, 0, 0);
  const fs = Math.round(12 * Math.max(1, ratio));
  ctx.font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textBaseline = "middle";
  for (const lab of labels) {
    const lines = (lab.lines || []).filter(Boolean);
    if (!lines.length) continue;
    const padX = 6 * ratio, lineH = fs * 1.3;
    const widest = Math.max(...lines.map((t) => ctx.measureText(t).width));
    const bw = widest + padX * 2, bh = lines.length * lineH + 4 * ratio;
    const bx = lab.x * ratio - bw / 2, by = lab.y * ratio - bh / 2;
    ctx.fillStyle = lab.kind === "pin" ? "#e8590c" : "rgba(33, 37, 41, 0.88)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = "#ffffff";
    lines.forEach((t, i) => ctx.fillText(t, bx + padX, by + 2 * ratio + lineH * (i + 0.5)));
  }
  if (footer) {
    ctx.fillStyle = "#212529";
    ctx.fillRect(0, h, w, footer);
    ctx.fillStyle = "#f1f3f5";
    ctx.font = `500 ${Math.round(12 * Math.max(1, ratio))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillText(caption, 10 * ratio, h + footer / 2);
  }
  return out;
}

export function canvasToBlob(canvas, type = "image/png") {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === "function") canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo crear la imagen."))), type);
    else reject(new Error("No se pudo crear la imagen."));
  });
}

export async function copyImageToClipboard(blob, nav = typeof navigator !== "undefined" ? navigator : null, ClipboardItemCtor = typeof ClipboardItem !== "undefined" ? ClipboardItem : null) {
  if (!nav || !nav.clipboard || typeof nav.clipboard.write !== "function" || !ClipboardItemCtor) throw new Error("Este navegador no permite copiar imágenes: usa «Descargar».");
  await nav.clipboard.write([new ClipboardItemCtor({ [blob.type || "image/png"]: blob })]);
}

export function downloadBlob(blob, fileName, doc = document, urlApi = URL) {
  const url = urlApi.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url; a.download = fileName; a.style.display = "none";
  doc.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => urlApi.revokeObjectURL(url), 4000);
}
