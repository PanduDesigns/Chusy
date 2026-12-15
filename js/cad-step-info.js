// ============================================================================
// Estructura y descripciones que viajan DENTRO del STEP (v103). Lógica pura (sin DOM ni Three.js).
//
// El lector 3D (occt-import-js) solo devuelve geometría y NOMBRES, y además APLANA los subensamblajes: un subconjunto llega como un único
// nodo con todas sus mallas (los sub-subconjuntos desaparecen) y sin descripción. Pero el STEP trae más:
//     PRODUCT('referencia', 'nombre', 'descripción', …)              la pieza o el conjunto (la descripción es la de Inventor)
//     PRODUCT_DEFINITION_FORMATION(…, #producto)  /  PRODUCT_DEFINITION(…, #formación, …)
//     NEXT_ASSEMBLY_USAGE_OCCURRENCE('id', 'nombre de instancia', 'descripción', #padre, #hijo, $)     quién cuelga de quién
// Con eso se recupera (1) la descripción de cada pieza/conjunto y (2) la jerarquía real de los subensamblajes.
//
//   scanStepInfo(buffer, { signal, chunkBytes })  →  Promise<info | null>      lee el archivo por trozos (no bloquea la pestaña)
//   createStepInfoCollector()  →  { feed(texto), finish() }                    lo mismo con texto ya decodificado (pruebas)
//   parseStepInfoText(texto)   →  info | null
//       info = { v: 1, products: [[nombre, referencia, descripción]], uses: [[índice padre, índice hijo, nombre de instancia]] }   (JSON simple: va a la caché)
//   buildInfoIndex(info)       →  índice para consultar
//   describeName(index, nombre)           →  descripción de una pieza/conjunto por su nombre («Perfil:3» vale como «Perfil»), o ""
//   expandFlattened(index, nombre, nombresDeMallas) →  [{ name, mesh } | { name, kids: [...] }] o null
//       Reconstruye los niveles de un subconjunto aplanado: `mesh` es el índice dentro de `nombresDeMallas`.
// ============================================================================

export const STEP_INFO_VERSION = 1;
const MAX_ARG_CHARS = 30000;
const MAX_EXPANDED_NODES = 30000;

const fold = (s) => String(s || "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** «Tornillo M8:12» → «Tornillo M8» (igual que baseInstanceName de cad-assembly.js, que no se importa para no crear un ciclo). */
const stripInstance = (name) => String(name || "").trim().replace(/\s*(?::\s*\d+|<\s*\d+\s*>|\(\s*\d+\s*\))\s*$/, "").trim();
const key = (name) => fold(stripInstance(name));

/** Los textos de STEP: '' es un apóstrofo y \X2\00F1\X0\ / \X\F1 son letras fuera de ASCII (así escribe Inventor las tildes y la ñ). */
export function decodeStepString(raw) {
  let s = String(raw ?? "");
  s = s.replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (m, hex) => {
    let out = "";
    for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    return out;
  });
  s = s.replace(/\\X4\\([0-9A-Fa-f]+)\\X0\\/g, (m, hex) => {
    let out = "";
    for (let i = 0; i + 8 <= hex.length; i += 8) out += String.fromCodePoint(parseInt(hex.slice(i, i + 8), 16));
    return out;
  });
  s = s.replace(/\\X\\([0-9A-Fa-f]{2})/g, (m, hex) => String.fromCharCode(parseInt(hex, 16)));
  return s.replace(/''/g, "'").replace(/\\\\/g, "\\");
}

/** Los argumentos de primer nivel de una entidad STEP a partir del «(» en `open`: devuelve `{ args, end }` o `null`. Respeta comillas y paréntesis anidados. */
function readArgs(text, open) {
  const args = [];
  let depth = 0, cur = "", inStr = false;
  const limit = Math.min(text.length, open + MAX_ARG_CHARS);
  for (let i = open; i < limit; i++) {
    const c = text[i];
    if (inStr) {
      cur += c;
      if (c === "'") { if (text[i + 1] === "'") { cur += "'"; i++; } else inStr = false; }
      continue;
    }
    if (c === "'") { inStr = true; cur += c; continue; }
    if (c === "(") { depth++; if (depth > 1) cur += c; continue; }
    if (c === ")") {
      depth--;
      if (depth === 0) { args.push(cur.trim()); return { args, end: i + 1 }; }
      cur += c;
      continue;
    }
    if (c === "," && depth === 1) { args.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  return null;
}

const isString = (a) => typeof a === "string" && a.length >= 2 && a[0] === "'" && a[a.length - 1] === "'";
const str = (a) => (isString(a) ? decodeStepString(a.slice(1, -1)).trim() : "");
const ref = (a) => { const m = /^#(\d+)$/.exec(String(a || "").trim()); return m ? Number(m[1]) : 0; };
// «design», «none», «$»… no son descripciones.
const meaningful = (d, ...names) => {
  const t = String(d || "").trim();
  if (!t || /^(design|none|n\/a|\$|part|assembly|product)$/i.test(t)) return "";
  return names.some((n) => n && fold(n) === fold(t)) ? "" : t;
};

const HEAD = /#(\d+)\s*=\s*(PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE|PRODUCT_DEFINITION_FORMATION|PRODUCT_DEFINITION|PRODUCT|NEXT_ASSEMBLY_USAGE_OCCURRENCE)\s*\(/g;

export function createStepInfoCollector() {
  const products = new Map(); // id de entidad → { id, name, desc }
  const formations = new Map(); // → { product, desc }
  const definitions = new Map(); // → { formation, desc }
  const usages = []; // { parent, child, name, desc }
  return {
    /** Texto que acaba en el límite de una entidad (o el resto del archivo). */
    feed(text) {
      HEAD.lastIndex = 0;
      let m;
      while ((m = HEAD.exec(text))) {
        const got = readArgs(text, m.index + m[0].length - 1);
        if (!got) continue;
        HEAD.lastIndex = got.end;
        const id = Number(m[1]);
        const a = got.args;
        switch (m[2]) {
          case "PRODUCT": products.set(id, { id: str(a[0]), name: str(a[1]), desc: str(a[2]) }); break;
          case "PRODUCT_DEFINITION_FORMATION":
          case "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE": formations.set(id, { product: ref(a[2]), desc: str(a[1]) }); break;
          case "PRODUCT_DEFINITION": definitions.set(id, { formation: ref(a[2]), desc: str(a[1]) }); break;
          case "NEXT_ASSEMBLY_USAGE_OCCURRENCE": usages.push({ parent: ref(a[3]), child: ref(a[4]), name: str(a[1]), desc: str(a[2]) }); break;
          default: break;
        }
      }
    },
    finish() {
      const byDef = new Map(); // id de PRODUCT_DEFINITION → índice en `list`
      const list = [];
      for (const [defId, def] of definitions) {
        const form = formations.get(def.formation);
        const prod = form && products.get(form.product);
        if (!prod) continue;
        const name = prod.name || prod.id;
        if (!name) continue;
        const desc = meaningful(prod.desc, name, prod.id) || meaningful(form.desc, name, prod.id) || meaningful(def.desc, name, prod.id);
        byDef.set(defId, list.length);
        list.push([name, prod.id && prod.id !== name ? prod.id : "", desc]);
      }
      if (!list.length) return null;
      const uses = [];
      for (const u of usages) {
        const p = byDef.get(u.parent), c = byDef.get(u.child);
        if (p === undefined || c === undefined || p === c) continue;
        uses.push([p, c, u.name || ""]);
      }
      return { v: STEP_INFO_VERSION, products: list, uses };
    },
  };
}

export function parseStepInfoText(text) {
  const c = createStepInfoCollector();
  c.feed(String(text || ""));
  return c.finish();
}

const abortError = () => { const e = new Error("Cancelado"); e.name = "AbortError"; return e; };

/**
 * Lee el STEP (ArrayBuffer o Uint8Array) por trozos de `chunkBytes`, cortando en el final de una entidad, y cede el hilo entre trozos.
 * Un fallo (archivo raro, sin memoria) devuelve `null`: el visor sigue sin descripciones ni jerarquía, como antes.
 */
export async function scanStepInfo(buffer, { signal = null, chunkBytes = 8 * 1024 * 1024, yieldFn = null } = {}) {
  try {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const decoder = new TextDecoder("latin1");
    const collector = createStepInfoCollector();
    const pause = yieldFn || (() => new Promise((r) => setTimeout(r, 0)));
    let carry = "";
    for (let pos = 0; pos < bytes.length; pos += chunkBytes) {
      if (signal && signal.aborted) throw abortError();
      const text = carry + decoder.decode(bytes.subarray(pos, Math.min(bytes.length, pos + chunkBytes)));
      const last = pos + chunkBytes >= bytes.length;
      let cut = text.length;
      if (!last) {
        cut = Math.max(text.lastIndexOf(";\n"), text.lastIndexOf(";\r"));
        if (cut < 0) cut = text.lastIndexOf(";");
        cut = cut < 0 ? 0 : cut + 1;
      }
      collector.feed(text.slice(0, cut));
      carry = text.slice(cut);
      if (!last) await pause();
    }
    return collector.finish();
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------- consulta

export function buildInfoIndex(info) {
  if (!info || !Array.isArray(info.products) || !info.products.length) return null;
  const byKey = new Map(); // nombre/referencia/instancia sin sufijo → índices de producto
  const add = (k, i) => { if (!k) return; const l = byKey.get(k); if (l) { if (!l.includes(i)) l.push(i); } else byKey.set(k, [i]); };
  info.products.forEach((p, i) => { add(fold(p[0]), i); add(key(p[0]), i); if (p[1]) { add(fold(p[1]), i); add(key(p[1]), i); } });
  const children = new Map();
  const instance = new Map(); // nombre de instancia → índice del hijo
  for (const [p, c, name] of info.uses || []) {
    if (!children.has(p)) children.set(p, []);
    children.get(p).push({ child: c, inst: name || "" });
    if (name) { add(fold(name), c); instance.set(fold(name), c); }
  }
  return { info, byKey, children, instance };
}

/** Los productos que pueden llamarse así: por nombre o referencia exactos, por instancia o sin el sufijo de instancia. */
function candidates(index, name) {
  const out = [];
  const push = (l) => (l || []).forEach((i) => { if (!out.includes(i)) out.push(i); });
  push(index.byKey.get(fold(name)));
  push(index.byKey.get(key(name)));
  return out;
}

export function describeName(index, name) {
  if (!index || !name) return "";
  const c = candidates(index, name);
  for (const i of c) { const d = index.info.products[i][2]; if (d) return d; }
  return "";
}

/**
 * Los niveles de un subconjunto que el lector aplanó. `meshNames` son los nombres de sus mallas, en orden. Recorre la estructura del STEP
 * desde ese producto y asigna a cada pieza la primera malla libre con su nombre; si alguna pieza no encuentra malla, `null` (el visor
 * cae a una lista plana). Las mallas que no se reparten (piezas con varios cuerpos) cuelgan al final.
 */
export function expandFlattened(index, name, meshNames) {
  if (!index || !meshNames || meshNames.length < 2) return null;
  const folded = meshNames.map((n) => key(n));
  for (const start of candidates(index, name)) {
    if (!(index.children.get(start) || []).length) continue;
    const used = new Array(meshNames.length).fill(false);
    let ok = true, budget = MAX_EXPANDED_NODES;
    const walk = (p, depth) => {
      const out = [];
      for (const use of index.children.get(p) || []) {
        if (!ok) return out;
        if (--budget < 0 || depth > 40) { ok = false; return out; }
        const prod = index.info.products[use.child];
        const kids = index.children.get(use.child) || [];
        if (kids.length) {
          const inner = walk(use.child, depth + 1);
          if (inner.length) out.push({ name: prod[0], kids: inner });
        } else {
          const wanted = [key(prod[0]), prod[1] ? key(prod[1]) : "", use.inst ? key(use.inst) : ""];
          const j = folded.findIndex((f, k) => !used[k] && wanted.includes(f));
          if (j < 0) { ok = false; return out; }
          used[j] = true;
          out.push({ name: prod[0], mesh: j });
        }
      }
      return out;
    };
    const tree = walk(start, 0);
    if (!ok || !tree.length) continue;
    used.forEach((u, j) => { if (!u) tree.push({ name: meshNames[j], mesh: j }); });
    return tree;
  }
  return null;
}
