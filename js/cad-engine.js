// ============================================================================
// Motor del visor 3D (v90): carga PEREZOSA de Three.js, OrbitControls y occt-import-js (OpenCascade compilado a
// WebAssembly). Nada de esto se descarga hasta que alguien abre el visor por primera vez: quien nunca mide una pieza no
// paga ni un byte (mismo criterio que SheetJS y jsPDF en la exportación del Gantt, ver gantt-export.js).
//
//   · Three.js y OrbitControls son módulos ES que se piden a un CDN con una versión FIJA. Los dos salen del MISMO
//     proveedor (OrbitControls importa `three` por nombre y el CDN lo resuelve a su propia copia: así comparten
//     instancia). Si el primero falla se prueba el segundo.
//   · occt-import-js (v0.0.23) es un script clásico que define `occtimportjs()`; el .wasm se pide junto a él (`locateFile`).
//
// Sin DOM salvo en `defaultLoadScript`, y todo inyectable para probarlo en Node sin red.
// ============================================================================

export const CAD_LIB_VERSIONS = Object.freeze({ three: "0.160.0", occt: "0.0.23" });

const T = CAD_LIB_VERSIONS.three;
const O = CAD_LIB_VERSIONS.occt;

/** Proveedores de Three.js + OrbitControls, en orden de preferencia (cada uno trae los DOS módulos). */
export const CAD_THREE_PROVIDERS = Object.freeze([
  Object.freeze({
    name: "jsDelivr",
    three: `https://cdn.jsdelivr.net/npm/three@${T}/+esm`,
    controls: `https://cdn.jsdelivr.net/npm/three@${T}/examples/jsm/controls/OrbitControls.js/+esm`,
  }),
  Object.freeze({
    name: "esm.sh",
    three: `https://esm.sh/three@${T}`,
    controls: `https://esm.sh/three@${T}/examples/jsm/controls/OrbitControls.js`,
  }),
]);

/** Proveedores de occt-import-js: `base` es la carpeta de `occt-import-js.js` y de `occt-import-js.wasm`. */
export const CAD_OCCT_PROVIDERS = Object.freeze([
  Object.freeze({ name: "jsDelivr", base: `https://cdn.jsdelivr.net/npm/occt-import-js@${O}/dist/` }),
  Object.freeze({ name: "unpkg", base: `https://unpkg.com/occt-import-js@${O}/dist/` }),
]);

/** Por encima de este tamaño el STEP no se abre en el navegador (la memoria de WebAssembly se agota). */
export const CAD_MAX_FILE_BYTES = 150 * 1024 * 1024;

// ---------------------------------------------------------------------------
// v94 · Teselado según el tamaño del archivo. occt-import-js convierte el STEP en triángulos con una desviación lineal (fracción de la
// caja envolvente) y una angular (radianes). Los valores por defecto de la librería (0,001 y 0,5) están pensados para piezas sueltas:
// un ensamblaje de 20 MB con decenas de miles de caras puede salir en 3 millones de triángulos y tardar minutos en abrirse. Con un teselado
// más grueso salen muchos menos triángulos, y NO se pierde exactitud en las medidas: todos los vértices están sobre la superficie real, así
// que los planos, los cilindros y los diámetros se calculan igual de bien (solo el contorno de las curvas se ve más «poligonal»).
//   normal   los valores de siempre (`null`): piezas pequeñas
//   medium   piezas medianas
//   fast     ensamblajes y piezas muy pesadas: «vista simplificada»
// ---------------------------------------------------------------------------
const preset = (linearDeflection, angularDeflection) => Object.freeze({ linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection, angularDeflection });
//   ultra    (v102) último recurso en tablets y móviles: la memoria de un iPad no aguanta un ensamblaje grande con el teselado «fast» y la pestaña se cierra sola
export const CAD_TESSELLATION = Object.freeze({ normal: null, medium: preset(0.004, 0.7), fast: preset(0.015, 1.0), ultra: preset(0.035, 1.4) });
export const CAD_MEDIUM_FROM_BYTES = 3 * 1024 * 1024;
export const CAD_FAST_FROM_BYTES = 10 * 1024 * 1024;
// v102 · En tablets (iPad, Android) los umbrales bajan: la pestaña tiene bastante menos memoria que un ordenador y, si se agota, el navegador la recarga sin avisar.
export const CAD_MEDIUM_FROM_BYTES_MOBILE = 1.5 * 1024 * 1024;
export const CAD_FAST_FROM_BYTES_MOBILE = 4 * 1024 * 1024;
export const CAD_ULTRA_FROM_BYTES_MOBILE = 12 * 1024 * 1024;
export const CAD_TESSELLATION_LADDER = Object.freeze(["normal", "medium", "fast", "ultra"]);

/**
 * ¿Es un dispositivo con poca memoria por pestaña (iPad, iPhone, tablets y móviles Android, o con `navigator.deviceMemory` ≤ 4 GB)? Un iPad con Safari de
 * escritorio se presenta como «MacIntel» con pantalla táctil. `nav` es para pruebas.
 */
export function isMemoryConstrainedDevice(nav = typeof navigator !== "undefined" ? navigator : null) {
  if (!nav) return false;
  const ua = String(nav.userAgent || "");
  if (/iPad|iPhone|iPod|Android/i.test(ua)) return true;
  if (nav.platform === "MacIntel" && Number(nav.maxTouchPoints) > 1) return true; // iPadOS
  const gb = Number(nav.deviceMemory);
  return Number.isFinite(gb) && gb > 0 && gb <= 4;
}

/** El teselado que se usa para un STEP de `byteLength` bytes: `'normal' | 'medium' | 'fast' | 'ultra'` (más grueso en dispositivos con poca memoria). */
export function tessellationFor(byteLength, { constrained = false } = {}) {
  const n = Number(byteLength) || 0;
  if (constrained) return n >= CAD_ULTRA_FROM_BYTES_MOBILE ? "ultra" : n >= CAD_FAST_FROM_BYTES_MOBILE ? "fast" : n >= CAD_MEDIUM_FROM_BYTES_MOBILE ? "medium" : "normal";
  return n >= CAD_FAST_FROM_BYTES ? "fast" : n >= CAD_MEDIUM_FROM_BYTES ? "medium" : "normal";
}

/** El siguiente teselado más grueso (`null` si ya es el más grueso o no se conoce). */
export function coarserTessellation(name) {
  const i = CAD_TESSELLATION_LADDER.indexOf(name);
  return i >= 0 && i < CAD_TESSELLATION_LADDER.length - 1 ? CAD_TESSELLATION_LADDER[i + 1] : null;
}

/** Los parámetros de `ReadStepFile` de un teselado (`null` = los de la librería). */
export function tessellationParams(name) {
  return Object.prototype.hasOwnProperty.call(CAD_TESSELLATION, name) ? CAD_TESSELLATION[name] : null;
}

const defaultImport = (url) => import(/* @vite-ignore */ url);

function defaultLoadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); reject(new Error(`No se pudo cargar ${url}`)); };
    document.head.appendChild(script);
  });
}

let enginePromise = null;

/** Olvida el motor cargado (las pruebas lo usan para empezar de cero). */
export function resetCadEngine() {
  enginePromise = null;
  threePromise = null;
}

async function loadThree(importModule, errors) {
  for (const p of CAD_THREE_PROVIDERS) {
    try {
      const THREE = await importModule(p.three);
      const controls = await importModule(p.controls);
      if (!THREE || typeof THREE.Scene !== "function") throw new Error("el módulo de Three.js no es el esperado");
      if (!controls || typeof controls.OrbitControls !== "function") throw new Error("OrbitControls no está en el módulo");
      return { THREE, OrbitControls: controls.OrbitControls };
    } catch (e) {
      errors.push(`${p.name}: ${(e && e.message) || e}`);
    }
  }
  throw new Error(`No se pudo cargar Three.js (${errors.join(" · ")}). Comprueba la conexión a Internet.`);
}

async function loadOcct(loadScript, getFactory, errors) {
  for (const p of CAD_OCCT_PROVIDERS) {
    try {
      if (typeof getFactory() !== "function") await loadScript(`${p.base}occt-import-js.js`);
      const factory = getFactory();
      if (typeof factory !== "function") throw new Error("el script no define occtimportjs");
      return await factory({ locateFile: (file) => `${p.base}${file}` });
    } catch (e) {
      errors.push(`${p.name}: ${(e && e.message) || e}`);
    }
  }
  throw new Error(`No se pudo cargar el lector de STEP (${errors.join(" · ")}). Comprueba la conexión a Internet.`);
}

let threePromise = null;

/**
 * v94 · Solo Three.js + OrbitControls (sin el lector de STEP): el STEP se lee en un Worker (cad-parse.js), así que el hilo principal no
 * necesita cargar ni compilar el WebAssembly. Devuelve `{ THREE, OrbitControls, occt: null }`.
 */
export function loadCadThree({ onStatus, importModule = defaultImport } = {}) {
  if (enginePromise) return enginePromise.then((e) => e); // si el motor completo ya está cargado, sirve
  if (threePromise) return threePromise;
  const promise = (async () => {
    const errors = [];
    if (onStatus) onStatus("Cargando el motor 3D…");
    const { THREE, OrbitControls } = await loadThree(importModule, errors);
    return { THREE, OrbitControls, occt: null };
  })();
  threePromise = promise;
  promise.catch(() => { if (threePromise === promise) threePromise = null; });
  return promise;
}

/**
 * Carga (una sola vez por sesión) el motor y devuelve `{ THREE, OrbitControls, occt }`. Si falla, el siguiente intento
 * vuelve a probar. `onStatus(texto)` avisa de en qué paso va. Los demás parámetros son para pruebas.
 */
export function loadCadEngine({ onStatus, importModule = defaultImport, loadScript = defaultLoadScript, getFactory = () => globalThis.occtimportjs } = {}) {
  if (enginePromise) return enginePromise;
  const promise = (async () => {
    const errors = [];
    if (onStatus) onStatus("Cargando el motor 3D…");
    const { THREE, OrbitControls } = await loadThree(importModule, errors);
    if (onStatus) onStatus("Cargando el lector de STEP…");
    const occt = await loadOcct(loadScript, getFactory, errors);
    return { THREE, OrbitControls, occt };
  })();
  enginePromise = promise;
  promise.catch(() => { if (enginePromise === promise) enginePromise = null; });
  return promise;
}

/**
 * Lee un STEP (ArrayBuffer o Uint8Array) con occt-import-js y devuelve su resultado (`{ success, meshes: [...] }`).
 * Lanza un error en castellano si el archivo no se puede leer o no trae geometría.
 */
export function parseStepBuffer(occt, buffer, params = null) {
  if (!occt || typeof occt.ReadStepFile !== "function") throw new Error("El lector de STEP no está listo.");
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!bytes.length) throw new Error("El archivo está vacío.");
  let result;
  try {
    result = occt.ReadStepFile(bytes, params || null); // v94: `params` = teselado (cad-engine.js, CAD_TESSELLATION)
  } catch (e) {
    throw new Error(`No se pudo leer el archivo STEP${e && e.message ? `: ${e.message}` : "."}`);
  }
  if (!result || !result.success || !Array.isArray(result.meshes) || !result.meshes.length) {
    throw new Error("El archivo STEP no contiene geometría 3D que se pueda dibujar.");
  }
  return result;
}
