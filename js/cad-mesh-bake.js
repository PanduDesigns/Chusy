// ============================================================================
// Calcular la malla de un STEP para dejarla en Drive (v103). Lo hace un ORDENADOR (nunca una tablet): lee el STEP con el mismo lector en segundo plano
// que usa el visor (cad-parse.js → js/workers/step-worker.js), lo malla con el teselado que cabe en una tablet y lo empaqueta (cad-mesh-file.js).
//
//   bakeTessFor(bytes)                 el teselado de la malla precalculada: el de una TABLET para ese tamaño (cad-engine.js, tessellationFor con constrained)
//   isBakeableStepName(name)           .step / .stp
//   bakeStepBuffer(buffer, opciones)   → { bytes, tess, meshes, triangles }
//
// Un solo nivel de teselado para todos: el de tablet. Así lo que baja una tablet cabe en su memoria y un ordenador abre lo mismo al instante; el que quiera
// más detalle en un ordenador sigue teniendo «Calidad alta» (lee el STEP entero, como antes). Las medidas no dependen del teselado (cad-engine.js, v94).
// Sin DOM: el lector, la compresión y el Worker se inyectan en `deps` para probarlo en Node.
// ============================================================================
import { parseStepAsync, occtResultToWorkerMeshes } from "./cad-parse.js";
import { tessellationFor, tessellationParams, CAD_MAX_FILE_BYTES } from "./cad-engine.js";
import { packMeshFile } from "./cad-mesh-file.js";
import { scanStepInfo } from "./cad-step-info.js";

/** Teselado de la malla precalculada de un STEP de `bytes` bytes. */
export const bakeTessFor = (bytes) => tessellationFor(bytes, { constrained: true });

export const isBakeableStepName = (name) => /\.(step|stp)$/i.test(String(name || "").trim());

/**
 * Lee el STEP y devuelve la malla ya empaquetada. `deps` (pruebas): `{ parse: { workerFactory, loadEngine… } (para parseStepAsync), compress }`.
 * Lanza un Error en castellano si el STEP no se puede leer o es demasiado grande; `AbortError` si se cancela.
 */
export async function bakeStepBuffer(buffer, { name = "", size = 0, id = "", onStatus, signal, deps = {} } = {}) {
  const length = buffer && buffer.byteLength !== undefined ? buffer.byteLength : Number(size) || 0;
  if (length > CAD_MAX_FILE_BYTES) throw new Error(`«${name || "El archivo"}» es demasiado grande para calcularle la malla (máximo ${Math.round(CAD_MAX_FILE_BYTES / 1048576)} MB).`);
  const tess = bakeTessFor(length);
  const { result } = await parseStepAsync(buffer, { params: tessellationParams(tess), onStatus, signal, deps: deps.parse || {} });
  const meshes = occtResultToWorkerMeshes(result);
  // v104: descripciones y subconjuntos del STEP (la tablet no lee el STEP, así que viajan dentro de la malla). Si no se pueden leer, la malla sale igual.
  if (onStatus) { try { onStatus("Leyendo nombres y descripciones…"); } catch (e) { /* un fallo al pintar no para el cálculo */ } }
  let info = null;
  try { info = await scanStepInfo(buffer, { signal }); } catch (e) { if (e && e.name === "AbortError") throw e; }
  let triangles = 0;
  for (const m of meshes) triangles += Math.floor(m.index.length / 3);
  const bytes = await packMeshFile(
    { meshes, root: result && result.root ? result.root : null, info, tess, srcName: name, srcSize: Number(size) || length, srcId: id },
    "compress" in deps ? { compress: deps.compress } : undefined,
  );
  return { bytes, tess, meshes: meshes.length, triangles, hasInfo: !!info };
}
