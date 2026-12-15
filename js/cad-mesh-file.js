// ============================================================================
// Malla 3D precalculada (v103). Archivo auxiliar que se guarda en Drive junto a cada STEP y que el visor descarga en lugar de leer el STEP.
//
// Por qué existe: leer un STEP con OpenCascade (WebAssembly) necesita decenas de veces su tamaño en memoria, y en un iPad el sistema cierra la pestaña
// antes de terminar (ver 3.35 del README). Si la malla ya está calculada —por un ordenador, una sola vez— la tablet solo tiene que descargarla y dibujarla:
// sin OpenCascade, sin leer el STEP y casi sin memoria. Las medidas siguen siendo exactas (la malla lleva las caras B-Rep, igual que la caché de la v94).
//
// Contenido = exactamente lo que ya produce el lector (`cad-parse.js`) y guarda la caché (`cad-cache.js`): las mallas con sus colores y caras B-Rep, y el
// árbol del ensamblaje. Así el visor lo trata como una lectura más del STEP (`buildCadModelAsync` no distingue de dónde viene).
//
// Formato (todo en little-endian; el que usan todos los navegadores y procesadores actuales):
//   bytes 0-7    «CHUSYMSH»
//   bytes 8-11   versión del formato (uint32)                    → MESH_FILE_VERSION
//   bytes 12-15  longitud H de la cabecera JSON (uint32)
//   bytes 16…    cabecera JSON en UTF-8 (H bytes) y relleno hasta múltiplo de 4
//   después      por cada malla y en este orden: posiciones (Float32 × p), normales (Float32 × n; n = 0 si no hay) e índices (Uint32 × i)
// La cabecera: { v, tess, srcName, srcSize, srcId, createdAt, root, info?, meshes: [{ name, color, brep_faces, p, n, i }] }.
// `info` (v104, opcional: NO cambia la versión del formato; una malla anterior no lo trae y se abre igual) = los nombres, descripciones y subconjuntos que viajan
// en el STEP (cad-step-info.js): sin él la tablet, que no lee el STEP, no podría enseñar descripciones ni abrir los subconjuntos anidados.
// El archivo entero puede ir comprimido con gzip (empieza por 0x1F 0x8B): se detecta al leerlo, no hace falta ninguna marca aparte.
//
//   encodeMeshFile(datos) / decodeMeshFile(bytes)              sin comprimir (síncronas)
//   packMeshFile(datos, { compress }) / unpackMeshFile(bytes)  con gzip si el navegador lo sabe y compensa (asíncronas)
//   meshFileToOcctResult(decodificado)                         la forma de occt-import-js que entiende buildCadModelAsync
// ============================================================================
import { workerMeshesToOcctResult } from "./cad-parse.js";

export const MESH_FILE_MAGIC = "CHUSYMSH";
export const MESH_FILE_VERSION = 1;
export const MESH_FILE_EXTENSION = ".chusymesh";
/** `appProperties.role` del archivo de Drive que contiene una malla. */
export const MESH_FILE_ROLE = "mesh";

export class MeshFileError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MeshFileError";
    this.code = code;
  }
}

/** El nombre del archivo de malla de un STEP: «pieza.step» → «pieza.step.chusymesh». */
export function meshFileNameFor(stepName) {
  const base = String(stepName || "pieza").trim() || "pieza";
  return `${base}${MESH_FILE_EXTENSION}`;
}

const HEAD = 16;
const pad4 = (n) => (4 - (n % 4)) % 4;

/** Las mallas (con la forma de `occtResultToWorkerMeshes`: arrays tipados) y su árbol → bytes sin comprimir. */
export function encodeMeshFile({ meshes, root = null, info = null, tess = "normal", srcName = "", srcSize = 0, srcId = "", createdAt = new Date().toISOString() } = {}) {
  const list = Array.isArray(meshes) ? meshes : [];
  if (!list.length) throw new MeshFileError("empty", "No hay ninguna malla que guardar.");
  const heads = list.map((m) => {
    const p = m && m.position ? m.position.length : 0;
    const n = m && m.normal && m.normal.length === p ? m.normal.length : 0;
    const i = m && m.index ? m.index.length : 0;
    return {
      name: String((m && m.name) || ""),
      color: (m && m.color) || null,
      brep_faces: Array.isArray(m && m.brep_faces) ? m.brep_faces : [],
      p, n, i,
    };
  });
  const headerBytes = new TextEncoder().encode(JSON.stringify({ v: MESH_FILE_VERSION, tess, srcName: String(srcName), srcSize: Number(srcSize) || 0, srcId: String(srcId), createdAt, root: root && typeof root === "object" ? root : null, ...(info && typeof info === "object" ? { info } : {}), meshes: heads }));
  const dataStart = HEAD + headerBytes.length + pad4(headerBytes.length);
  const dataBytes = heads.reduce((n, h) => n + (h.p + h.n + h.i) * 4, 0);
  const out = new Uint8Array(dataStart + dataBytes);
  out.set(new TextEncoder().encode(MESH_FILE_MAGIC), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(8, MESH_FILE_VERSION, true);
  dv.setUint32(12, headerBytes.length, true);
  out.set(headerBytes, HEAD);
  let off = dataStart;
  list.forEach((m, k) => {
    const h = heads[k];
    if (h.p) { new Float32Array(out.buffer, off, h.p).set(m.position); off += h.p * 4; }
    if (h.n) { new Float32Array(out.buffer, off, h.n).set(m.normal); off += h.n * 4; }
    if (h.i) { new Uint32Array(out.buffer, off, h.i).set(m.index); off += h.i * 4; }
  });
  return out;
}

/**
 * Bytes sin comprimir → `{ meta, meshes, root }`. Cada array sale en su PROPIO ArrayBuffer (no una vista sobre el archivo entero): IndexedDB, al guardar un
 * array tipado, copia el búfer completo del que es vista, y la caché de la v94 guarda cada malla por separado.
 */
export function decodeMeshFile(input) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8.length < HEAD) throw new MeshFileError("short", "El archivo de malla está incompleto.");
  if (new TextDecoder().decode(u8.subarray(0, 8)) !== MESH_FILE_MAGIC) throw new MeshFileError("magic", "No es un archivo de malla de Chusy.");
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const version = dv.getUint32(8, true);
  if (version !== MESH_FILE_VERSION) throw new MeshFileError("version", `El archivo de malla es de otra versión (${version}).`);
  const headerLength = dv.getUint32(12, true);
  if (HEAD + headerLength > u8.length) throw new MeshFileError("short", "El archivo de malla está incompleto.");
  let header;
  try { header = JSON.parse(new TextDecoder().decode(u8.subarray(HEAD, HEAD + headerLength))); } catch (e) { throw new MeshFileError("header", "La cabecera del archivo de malla no se puede leer."); }
  if (!header || !Array.isArray(header.meshes) || !header.meshes.length) throw new MeshFileError("header", "El archivo de malla no trae ninguna malla.");
  let off = HEAD + headerLength + pad4(headerLength);
  const total = header.meshes.reduce((n, h) => n + ((Number(h.p) || 0) + (Number(h.n) || 0) + (Number(h.i) || 0)) * 4, 0);
  if (off + total > u8.length) throw new MeshFileError("short", "El archivo de malla está incompleto.");
  const take = (count, Type) => {
    const copy = u8.slice(off, off + count * 4); // copia en un búfer propio y alineado
    off += count * 4;
    return new Type(copy.buffer);
  };
  const meshes = header.meshes.map((h) => {
    const p = Number(h.p) || 0, n = Number(h.n) || 0, i = Number(h.i) || 0;
    return {
      name: String(h.name || ""),
      color: h.color || null,
      position: take(p, Float32Array),
      normal: n ? take(n, Float32Array) : null,
      index: take(i, Uint32Array),
      brep_faces: Array.isArray(h.brep_faces) ? h.brep_faces : [],
    };
  });
  return {
    meta: { version, tess: String(header.tess || "normal"), srcName: String(header.srcName || ""), srcSize: Number(header.srcSize) || 0, srcId: String(header.srcId || ""), createdAt: header.createdAt || null },
    meshes,
    root: header.root && typeof header.root === "object" ? header.root : null,
    info: header.info && typeof header.info === "object" ? header.info : null,
  };
}

/** Lo decodificado → el resultado con la forma de occt-import-js (lo que espera `buildCadModelAsync` y la caché). */
export function meshFileToOcctResult(decoded) {
  return workerMeshesToOcctResult(decoded.meshes, decoded.root, decoded.info || null);
}

// ---------------------------------------------------------------------------------------------- gzip (si el navegador lo sabe)

async function through(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** gzip con `CompressionStream` (Chrome, Edge, Safari 16.4+, Firefox 113+); `null` si no existe. */
export function defaultCompress() {
  return typeof CompressionStream === "function" && typeof Response === "function" && typeof Blob === "function" ? (bytes) => through(bytes, new CompressionStream("gzip")) : null;
}
export function defaultDecompress() {
  return typeof DecompressionStream === "function" && typeof Response === "function" && typeof Blob === "function" ? (bytes) => through(bytes, new DecompressionStream("gzip")) : null;
}

const isGzip = (u8) => u8.length > 2 && u8[0] === 0x1f && u8[1] === 0x8b;

/** `encodeMeshFile` + gzip si se puede y el archivo sale más pequeño. `compress` (para pruebas): `(Uint8Array) => Promise<Uint8Array>` o `null`. */
export async function packMeshFile(data, { compress = defaultCompress() } = {}) {
  const raw = encodeMeshFile(data);
  if (!compress) return raw;
  try {
    const gz = await compress(raw);
    return gz && gz.length < raw.length ? gz : raw;
  } catch (e) {
    return raw; // sin compresión: el archivo es igual de válido
  }
}

/** Bytes del archivo (con gzip o sin él) → `{ meta, meshes, root }`. Lanza MeshFileError si no se puede (p. ej. gzip y este navegador no descomprime). */
export async function unpackMeshFile(input, { decompress = defaultDecompress() } = {}) {
  let u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (isGzip(u8)) {
    if (!decompress) throw new MeshFileError("no_gunzip", "Este navegador no sabe descomprimir la malla precalculada.");
    try { u8 = await decompress(u8); } catch (e) { throw new MeshFileError("gunzip", "La malla precalculada está dañada."); }
  }
  return decodeMeshFile(u8);
}
