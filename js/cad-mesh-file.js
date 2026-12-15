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

// ---------------------------------------------------------------------------------------------- gunzip puro en JS (navegadores sin DecompressionStream, p. ej. iPadOS < 16.4)

const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

const FIXED_LIT = (() => {
  const l = new Uint8Array(288);
  l.fill(8, 0, 144);
  l.fill(9, 144, 256);
  l.fill(7, 256, 280);
  l.fill(8, 280, 288);
  return l;
})();
const FIXED_DIST = new Uint8Array(32).fill(5);

function buildHuff(lengths) {
  const maxBits = 15;
  const count = new Uint16Array(maxBits + 1);
  let maxLen = 0;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i];
    if (len > 0) {
      if (len > maxBits) throw new Error("huff_bits");
      count[len]++;
      if (len > maxLen) maxLen = len;
    }
  }
  const nextCode = new Uint16Array(maxBits + 1);
  let code = 0;
  for (let b = 1; b <= maxBits; b++) {
    code = (code + count[b - 1]) << 1;
    nextCode[b] = code;
  }
  const fastBits = 9;
  const fast = new Int32Array(1 << fastBits);
  const slowCodes = [];
  const slowLens = [];
  const slowSyms = [];
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym];
    if (!len) continue;
    const c = nextCode[len]++;
    let rev = 0;
    for (let k = 0; k < len; k++) rev = (rev << 1) | ((c >>> k) & 1);
    if (len <= fastBits) {
      const val = (sym << 4) | len;
      const step = 1 << len;
      for (let idx = rev; idx < 512; idx += step) fast[idx] = val;
    } else {
      slowCodes.push(rev);
      slowLens.push(len);
      slowSyms.push(sym);
    }
  }
  return { fast, maxLen, slowCodes, slowLens, slowSyms };
}

const FIXED_LIT_TREE = buildHuff(FIXED_LIT);
const FIXED_DIST_TREE = buildHuff(FIXED_DIST);

/** Descomprime un archivo gzip (RFC 1952 + RFC 1951) en JS puro, sin depender de `DecompressionStream`. */
export function gunzipBytes(input) {
  const src = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (src.length < 18 || src[0] !== 0x1f || src[1] !== 0x8b || src[2] !== 8) throw new Error("gzip_header");
  const flg = src[3];
  let pos = 10;
  if (flg & 4) {
    if (pos + 2 > src.length) throw new Error("gzip_short");
    pos += 2 + (src[pos] | (src[pos + 1] << 8));
  }
  if (flg & 8) { while (pos < src.length && src[pos] !== 0) pos++; pos++; }
  if (flg & 16) { while (pos < src.length && src[pos] !== 0) pos++; pos++; }
  if (flg & 2) pos += 2;
  if (pos >= src.length - 8) throw new Error("gzip_short");

  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const isizeHint = dv.getUint32(src.length - 4, true);
  const outCap = isizeHint > 0 && isizeHint <= 256 * 1024 * 1024 ? isizeHint : Math.min(256 * 1024 * 1024, Math.max(65536, src.length * 4));
  let out = new Uint8Array(outCap);
  let outPos = 0;

  const ensure = (extra) => {
    if (outPos + extra <= out.length) return;
    let next = out.length * 2;
    while (next < outPos + extra) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(out.subarray(0, outPos));
    out = grown;
  };

  let bitBuf = 0;
  let bitCount = 0;
  const limit = src.length - 8;

  const fill = (n) => {
    while (bitCount < n) {
      if (pos >= limit) throw new Error("deflate_eof");
      bitBuf |= src[pos++] << bitCount;
      bitCount += 8;
    }
  };
  const readBits = (n) => {
    if (!n) return 0;
    fill(n);
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCount -= n;
    return v;
  };
  const decodeSym = (tree) => {
    if (bitCount < tree.maxLen) {
      while (bitCount <= 24 && pos < limit) {
        bitBuf |= src[pos++] << bitCount;
        bitCount += 8;
      }
    }
    const entry = tree.fast[bitBuf & 511];
    if (entry > 0) {
      const len = entry & 15;
      if (bitCount < len) throw new Error("deflate_eof");
      bitBuf >>>= len;
      bitCount -= len;
      return entry >>> 4;
    }
    const { slowCodes, slowLens, slowSyms } = tree;
    for (let i = 0; i < slowCodes.length; i++) {
      const len = slowLens[i];
      if (bitCount >= len && (bitBuf & ((1 << len) - 1)) === slowCodes[i]) {
        bitBuf >>>= len;
        bitCount -= len;
        return slowSyms[i];
      }
    }
    throw new Error("deflate_huff");
  };

  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      bitBuf = 0;
      bitCount = 0;
      if (pos + 4 > limit) throw new Error("deflate_eof");
      const len = src[pos] | (src[pos + 1] << 8);
      const nlen = src[pos + 2] | (src[pos + 3] << 8);
      pos += 4;
      if ((len ^ 0xffff) !== nlen || pos + len > limit) throw new Error("deflate_stored");
      ensure(len);
      out.set(src.subarray(pos, pos + len), outPos);
      pos += len;
      outPos += len;
    } else if (btype === 1 || btype === 2) {
      let litTree = FIXED_LIT_TREE;
      let distTree = FIXED_DIST_TREE;
      if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = readBits(3);
        const clTree = buildHuff(clLens);
        const totalCodes = hlit + hdist;
        const codeLens = new Uint8Array(totalCodes);
        let idx = 0;
        while (idx < totalCodes) {
          const sym = decodeSym(clTree);
          if (sym < 16) {
            codeLens[idx++] = sym;
          } else if (sym === 16) {
            if (!idx) throw new Error("deflate_cl");
            const rep = 3 + readBits(2);
            if (idx + rep > totalCodes) throw new Error("deflate_cl");
            const prev = codeLens[idx - 1];
            for (let r = 0; r < rep; r++) codeLens[idx++] = prev;
          } else if (sym === 17) {
            const rep = 3 + readBits(3);
            if (idx + rep > totalCodes) throw new Error("deflate_cl");
            for (let r = 0; r < rep; r++) codeLens[idx++] = 0;
          } else if (sym === 18) {
            const rep = 11 + readBits(7);
            if (idx + rep > totalCodes) throw new Error("deflate_cl");
            for (let r = 0; r < rep; r++) codeLens[idx++] = 0;
          } else {
            throw new Error("deflate_cl");
          }
        }
        litTree = buildHuff(codeLens.subarray(0, hlit));
        distTree = buildHuff(codeLens.subarray(hlit));
      }
      for (;;) {
        const sym = decodeSym(litTree);
        if (sym < 256) {
          if (outPos >= out.length) ensure(1);
          out[outPos++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const li = sym - 257;
          if (li >= LEN_BASE.length) throw new Error("deflate_len");
          const length = LEN_BASE[li] + readBits(LEN_EXTRA[li]);
          const ds = decodeSym(distTree);
          if (ds >= DIST_BASE.length) throw new Error("deflate_dist");
          const dist = DIST_BASE[ds] + readBits(DIST_EXTRA[ds]);
          if (dist > outPos) throw new Error("deflate_dist");
          ensure(length);
          let srcIdx = outPos - dist;
          if (dist >= length) {
            out.copyWithin(outPos, srcIdx, srcIdx + length);
            outPos += length;
          } else {
            for (let k = 0; k < length; k++) out[outPos++] = out[srcIdx++];
          }
        }
      }
    } else {
      throw new Error("deflate_btype");
    }
  }
  return outPos === out.length ? out : out.subarray(0, outPos);
}

// ---------------------------------------------------------------------------------------------- gzip (nativo si existe, con respaldo JS)

async function through(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** gzip con `CompressionStream` (Chrome, Edge, Safari 16.4+, Firefox 113+); `null` si no existe. */
export function defaultCompress() {
  return typeof CompressionStream === "function" && typeof Response === "function" && typeof Blob === "function" ? (bytes) => through(bytes, new CompressionStream("gzip")) : null;
}
export function defaultDecompress() {
  if (typeof DecompressionStream === "function" && typeof Response === "function" && typeof Blob === "function") {
    return async (bytes) => {
      try {
        return await through(bytes, new DecompressionStream("gzip"));
      } catch (e) {
        return gunzipBytes(bytes);
      }
    };
  }
  return async (bytes) => gunzipBytes(bytes);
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
