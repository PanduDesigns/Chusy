// ============================================================================
// Copia de seguridad (v108) — el CÓDEC: de lo que devuelve Firestore a JSON y vuelta, sin perder los tipos.
// Puro (sin Firebase ni DOM): se prueba en Node. Lo usan backup-engine.js (guardar) y data/backup.js (restaurar).
//
//   encodeValue(v)            Timestamp → { $t: "ts", s, n } · GeoPoint → { $t: "geo", lat, lng } · referencia → { $t: "ref", path }
//                             · Bytes → { $t: "bytes", b64 } · NaN/±Infinity → { $t: "num", v } · un mapa que ya trae la clave «$t» → { $t: "obj", v }
//                             (los tipos se reconocen por sus campos, así no hace falta importar el SDK de Firestore)
//   decodeValue(v, ctx)       lo contrario; `ctx` aporta los constructores de Firestore: { Timestamp, GeoPoint, ref(path), bytes(b64) }
//   collectDriveAttachments   los adjuntos de Drive (kind «drive») que hay en cualquier parte de un valor: Map(driveId → { id, name, size })
//   remapDriveIds             el mismo valor con otros ids de Drive en `driveId` (al recuperar archivos perdidos de la copia)
//   chunkDocs(docs, maxBytes) trocea la lista de documentos para que cada archivo JSON de la copia no pase de `maxBytes`
// ============================================================================
import { isDriveAttachment } from "./drive-files.js";

export const CODEC_VERSION = 1;

const isObject = (v) => v !== null && typeof v === "object";

export function encodeValue(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : { $t: "num", v: String(v) };
  if (typeof v === "string" || typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.map(encodeValue);
  if (v instanceof Date) return { $t: "ts", s: Math.floor(v.getTime() / 1000), n: (v.getTime() % 1000) * 1e6 };
  if (isObject(v)) {
    if (typeof v.seconds === "number" && typeof v.nanoseconds === "number") return { $t: "ts", s: v.seconds, n: v.nanoseconds };
    if (typeof v.latitude === "number" && typeof v.longitude === "number" && Object.keys(v).length <= 4 && typeof v.toDate !== "function") return { $t: "geo", lat: v.latitude, lng: v.longitude };
    if (typeof v.path === "string" && ("firestore" in v || v.type === "document")) return { $t: "ref", path: v.path };
    if (typeof v.toBase64 === "function") return { $t: "bytes", b64: v.toBase64() };
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = encodeValue(val);
    return Object.prototype.hasOwnProperty.call(v, "$t") ? { $t: "obj", v: out } : out;
  }
  return null;
}

export function decodeValue(v, ctx = {}) {
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, ctx));
  if (!isObject(v)) return v;
  switch (v.$t) {
    case "ts": return ctx.Timestamp ? new ctx.Timestamp(v.s, v.n) : { seconds: v.s, nanoseconds: v.n };
    case "geo": return ctx.GeoPoint ? new ctx.GeoPoint(v.lat, v.lng) : { latitude: v.lat, longitude: v.lng };
    case "ref": return ctx.ref ? ctx.ref(v.path) : { path: v.path };
    case "bytes": return ctx.bytes ? ctx.bytes(v.b64) : v.b64;
    case "num": return Number(v.v);
    case "obj": { const o = {}; for (const [k, val] of Object.entries(v.v || {})) o[k] = decodeValue(val, ctx); return o; }
    default: {
      const out = {};
      for (const [k, val] of Object.entries(v)) out[k] = decodeValue(val, ctx);
      return out;
    }
  }
}

export function collectDriveAttachments(value, into = new Map()) {
  if (Array.isArray(value)) { value.forEach((x) => collectDriveAttachments(x, into)); return into; }
  if (!isObject(value)) return into;
  if (isDriveAttachment(value) && !into.has(value.driveId)) into.set(value.driveId, { id: value.driveId, name: typeof value.name === "string" ? value.name : "", size: Number(value.size) || 0 });
  for (const val of Object.values(value)) if (isObject(val)) collectDriveAttachments(val, into);
  return into;
}

export function remapDriveIds(value, map) {
  if (!map || !map.size) return value;
  if (Array.isArray(value)) return value.map((x) => remapDriveIds(x, map));
  if (!isObject(value)) return value;
  const out = {};
  for (const [k, val] of Object.entries(value)) out[k] = isObject(val) ? remapDriveIds(val, map) : val;
  if (isDriveAttachment(value) && map.has(value.driveId)) out.driveId = map.get(value.driveId);
  return out;
}

export function chunkDocs(docs, maxBytes = 3.5 * 1024 * 1024) {
  const parts = [];
  let cur = [], size = 0;
  for (const d of docs) {
    const n = JSON.stringify(d).length + 1;
    if (cur.length && size + n > maxBytes) { parts.push(cur); cur = []; size = 0; }
    cur.push(d); size += n;
  }
  if (cur.length || !parts.length) parts.push(cur);
  return parts;
}
