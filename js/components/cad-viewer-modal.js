// ============================================================================
// Visor 3D industrial (v90): abre un .step/.stp (o el .ipt/.iam de Inventor, a través de su STEP gemelo) en una ventana
// con rotación orbital, vistas rápidas, aristas CAD, cotas envolventes y medición Punto a Punto, Cara a Cara y (v93) Diámetro.
// v93: ⌀ Diámetro mide agujeros, ejes, redondeos y caras circulares; en Cara a Cara, un círculo (agujero, eje, disco) se puede
// elegir como una cara más y se mide DESDE SU CENTRO hasta la otra cara (o hasta el centro de otro círculo).
//
//   openCadViewerModal({ attachment, attachmentsPool, storage, file, title, onUploadStep, deps })
//     attachment       adjunto de Drive `{ name, driveId, size, taskId?, projectId? }` (.step/.stp o .ipt/.iam)
//     attachmentsPool  adjuntos entre los que buscar el STEP gemelo de un .ipt/.iam (primero la misma tarea, luego el proyecto)
//     storage          el servicio de Drive (downloadBlob)
//     file             un File local .step/.stp (se mide al vuelo, sin subirlo a ningún sitio)
//     onUploadStep     (File) => void — si se pasa, un STEP cargado en local se puede subir a la tarea desde aquí
//     onAttachImage    (File) => void — si se pasa, «📷 Captura» ofrece adjuntar la imagen a la tarea (v102)
//     deps             solo para pruebas: { loadEngine, startConversion, launch, copyCommand }
//   Devuelve `{ close, ready }`; `ready` se resuelve cuando termina la carga inicial (con éxito o con un mensaje de error).
//
// v98: «✂️ Sección» corta el modelo con un plano (eje X/Y/Z, posición, lado) para ver las piezas POR DENTRO (el interior sale en naranja), y en los
// STEP de ENSAMBLAJES la pestaña «Piezas» (árbol del conjunto) y «🖱 Ocultar pieza con clic» dejan ver u ocultar piezas sueltas o conjuntos enteros.
// Lo oculto y lo cortado no se puede medir ni elegir (los clics y los bordes de ⌀ Diámetro lo ignoran).
//
// Hay UN visor a la vez. Al cerrarlo se libera todo lo de WebGL: bucle de animación, listeners, controles, geometrías,
// materiales y el propio renderer (renderer.dispose() + forceContextLoss()).
// ============================================================================
import { el, escapeHtml, showToast } from "../utils.js";
import { formatBytes } from "../drive-files.js";
import { isAbortError } from "../drive-storage.js";
import { loadCadEngine, loadCadThree, CAD_MAX_FILE_BYTES, CAD_FAST_FROM_BYTES_MOBILE, tessellationFor, tessellationParams, isMemoryConstrainedDevice, coarserTessellation, CAD_TESSELLATION_LADDER } from "../cad-engine.js";
import { markReading, clearReading, interruptedReading, readingId } from "../cad-crash-guard.js";
import { unpackMeshFile, meshFileToOcctResult } from "../cad-mesh-file.js";
import { announceStepUploaded } from "../mesh-events.js";
import { parseStepAsync } from "../cad-parse.js";
import { createIdbStore, readCadCache, writeCadCache, cadCacheKey } from "../cad-cache.js";
import {
  describeModelFace, faceIdFromIntersection, snapIntersection, createFaceHighlight, disposeObject3D, worldUnitsPerPixel,
  summarizeMeshes, planCadBuild, planGroupsFor, buildCadModelAsync, extendCadModel,
  cadMeshOfTriangle, isCadHitHidden, isCadMeshHidden, builtCadMeshes, cadMassOf, setCadMeshStates, setCadGhostOpacity, syncCadGhost, setCadSectionCaps, setCadExplode, cadSourceCenters, cadMeshesBounds, createCadPartHighlight, applyCadColorMode, GHOST_OPACITY,
} from "../cad-model.js";
import { CAD_COLOR_MODES, CAD_COLOR_LABELS, resolveColorMode } from "../cad-colors.js";
import { computeSectionPlane, isPointClipped, formatSectionPosition, installSectionShading, sectionQuad, sectionTForPoint, closestParamOnAxis, SECTION_AXES, SECTION_CAP_COLOR } from "../cad-section.js";
import { buildAssemblyTree, nodeVisibility, nodeGhost, hideToggled, ghostToggled, isolatedState, isIsolated, filterAssemblyNodes, findAssemblyNodes, nodeAncestors, enclosingAssembly, nodeCounts } from "../cad-assembly.js";
import { scanStepInfo } from "../cad-step-info.js";
import { computeExplodeOffsets, explodeFactor, radialDirection, componentAlong, offsetAlongAxis, mergeOffsets, moveRange } from "../cad-explode.js";
import { cubeFaces, cubeCells, cubeCameraTransform, CUBE_SIZE, CUBE_SIZE_TOUCH, adjacentFaceDirection, orbitDirection, rolledUp } from "../cad-cube.js";
import { attachFloatingWindow, defaultWindowRect } from "../floating-window.js";
import { MASS_MATERIALS, materialDensity, massKg, fmtNum } from "../cad-mass.js";
import { buildBomRows, bomTotals, bomToText, buildBomTree, flattenBomTree, bomTreeTotals, bomTreeToText } from "../cad-bom.js";
import { composeCapture, canvasToBlob, captureFileName, copyImageToClipboard, downloadBlob } from "../cad-capture.js";
import { SHORTCUTS, GESTURES, actionForKey, isTypingTarget, prefersGestureHelp } from "../cad-shortcuts.js";
import { createAoPass } from "../cad-ao.js";
import { connectSpaceMouse, spaceMouseMotion, navigateWithSpaceMouse } from "../cad-spacemouse.js";
import {
  isDirect3dCadFile, isInventorNativeFile, getCadDisplayName, findCompanionStepAttachment, computePointToPointMeasurement,
  computeFaceToFaceMeasurement, cadViewDirection, cadUpVector, computeFitDistance, computeGridSpec, formatBoundingBoxMm, formatMm,
  describePointToPoint, describeFaceToFace, CAD_VIEW_LABELS,
  fitCircularFace, rimLoopsFromCircle, diameterFromRim, couldBeCircularFace, computeDiameterMeasurement, computeCircleToFaceMeasurement, computeCircleToCircleMeasurement, describeDiameter, describeAxisToFace,
} from "../cad-viewer.js";
import { copyConvertStepCommand, launchStepUrl } from "./convert-step-launcher.js";
import { startStepConversion, describeStepStatus } from "../step-bridge.js";

const UP_AXIS_KEY = "chusy_cad_viewer_up_axis";
const COLOR_MODE_KEY = "chusy_cad_viewer_color_mode"; // v100
const CLICK_MAX_MOVE_PX = 5;
const CLICK_MAX_MOVE_TOUCH_PX = 12; // v101: un dedo se mueve más que un ratón al tocar
const DOUBLE_TAP_MS = 320;
const CLICK_MAX_MS = 700;
const SNAP_PIXELS = 12;
const COLOR_FACE_A = 0xff9f1c;
const COLOR_FACE_B = 0x2ec4b6;
const CAD_NOTE_FROM_BYTES = 6 * 1024 * 1024; // a partir de aquí se avisa de que la lectura es pesada y se hace en segundo plano
const RIM_PICK_PX = 12; // v94: ⌀ Diámetro acepta un clic a esta distancia (en píxeles) del borde de un círculo
const COLOR_HOVER = 0x6ea8fe;
const COLOR_SELECTED = 0x1c7ed6; // v101: la pieza elegida con un clic
const COLOR_CIRCLE = 0xb388ff; // v93: las caras circulares (agujeros, ejes, discos) se iluminan en violeta: son las que se pueden medir desde su centro
const PARTS_MAX_ROWS = 800; // v98: filas del árbol de piezas que se pintan a la vez (con más, se pide usar el buscador)
const COLOR_LINE = 0xe8590c; // v94: naranja intenso (el amarillo de antes casi no se veía sobre el fondo claro)
// v94 · El fondo del visor es SIEMPRE claro, también con la aplicación en modo oscuro: una pieza gris se distingue mal sobre fondo oscuro.
const STAGE_BACKGROUND = 0xe9edf1;
const STAGE_EDGE_COLOR = 0x1e2a36;

let active = null;

function readUpAxis() {
  try { return localStorage.getItem(UP_AXIS_KEY) === "z" ? "z" : "y"; } catch { return "y"; }
}
/** El modo de color elegido la última vez (o `null` si nunca se ha elegido: entonces manda el modelo, ver resolveColorMode). */
const MOUSE3D_KEY = "chusy_cad_viewer_mouse3d"; // v101: «1» = ya autorizado y conectado la última vez (se reconecta solo, sin pedir permiso)
const MOUSE3D_INVERT_KEY = "chusy_cad_viewer_mouse3d_invert";
const readInvert = () => { try { return JSON.parse(localStorage.getItem(MOUSE3D_INVERT_KEY) || "{}") || {}; } catch { return {}; } };
const writeInvert = (v) => { try { localStorage.setItem(MOUSE3D_INVERT_KEY, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const PROJECTION_KEY = "chusy_cad_viewer_projection"; // v101
const readProjection = () => { try { return localStorage.getItem(PROJECTION_KEY) === "ortho" ? "ortho" : "persp"; } catch { return "persp"; } };
const writeProjection = (kind) => { try { localStorage.setItem(PROJECTION_KEY, kind); } catch { /* sin almacenamiento */ } };
function readColorMode() {
  try { const v = localStorage.getItem(COLOR_MODE_KEY); return CAD_COLOR_MODES.includes(v) ? v : null; } catch { return null; }
}
function writeColorMode(mode) {
  try { localStorage.setItem(COLOR_MODE_KEY, mode); } catch { /* sin almacenamiento: no pasa nada */ }
}
function writeUpAxis(axis) {
  try { localStorage.setItem(UP_AXIS_KEY, axis); } catch { /* sin almacenamiento: no pasa nada */ }
}

/** Cierra el visor abierto (si lo hay). */
export function closeCadViewerModal() {
  if (active) active.close();
}

export function openCadViewerModal(options = {}) {
  closeCadViewerModal();
  const {
    attachment = null, attachmentsPool = [], storage = null, file = null, title = "", onUploadStep = null,
    onAttachImage = null, // v102: (File) => void — si se pasa, la captura se puede adjuntar a la tarea
    deps = {},
  } = options;
  // v94: con el visor real solo se carga Three.js en el hilo principal (el STEP se lee en un Worker: cad-parse.js); las pruebas inyectan
  // `deps.loadEngine` (motor falso completo) y entonces se lee en el hilo principal con él.
  const loadEngine = deps.loadEngine || ((o) => loadCadThree(o));
  const parseDeps = deps.loadEngine ? { workerFactory: null, loadEngine: deps.loadEngine, ...(deps.parseDeps || {}) } : (deps.parseDeps || {});
  const cacheStore = "cacheStore" in deps ? deps.cacheStore : createIdbStore(); // null = sin caché
  // v102 · tablets y móviles: poca memoria por pestaña. Si se agota al leer un STEP el navegador recarga la página sin avisar; ver cad-crash-guard.js.
  const constrained = "constrained" in deps ? !!deps.constrained : isMemoryConstrainedDevice();
  const readingStore = "readingStorage" in deps ? deps.readingStorage : (() => { try { return window.localStorage; } catch (e) { return null; } })();
  const coarserOf = (a, b) => (CAD_TESSELLATION_LADDER.indexOf(b) > CAD_TESSELLATION_LADDER.indexOf(a) ? b : a); // el más grueso de los dos
  const buildOptions = deps.buildOptions || {};
  // v108: las vistas (cubo, botones, atajos) llegan con una transición suave de la cámara (ms). Con un motor de pruebas inyectado no hay animación (salvo que `deps.viewAnimMs` lo pida)
  // y con «reducir movimiento» en el sistema tampoco.
  const viewAnimMs = "viewAnimMs" in deps ? Math.max(0, Number(deps.viewAnimMs) || 0) : (deps.loadEngine ? 0 : 280);
  const prefersReducedMotion = () => { try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; } };
  const startConversion = deps.startConversion || startStepConversion;
  const launch = deps.launch || launchStepUrl;
  const copyCommand = deps.copyCommand || copyConvertStepCommand;

  const sourceName = (file && file.name) || (attachment && attachment.name) || title || "Pieza 3D";
  const root = el(`
    <div class="cad-viewer-overlay" role="dialog" aria-modal="true" aria-label="Visor 3D">
      <div class="cad-viewer-window">
        <header class="cad-viewer-head">
          <div class="cad-viewer-head__info">
            <div class="cad-viewer-title" data-cad="title"></div>
            <div class="cad-viewer-subtitle" data-cad="subtitle"></div>
          </div>
          <div class="cad-viewer-head__actions" data-cad="head-actions"></div>
          <button type="button" class="cad-viewer-close" data-cad="close" title="Cerrar (Esc)" aria-label="Cerrar">✕</button>
        </header>
        <div class="cad-viewer-toolbar" data-cad="toolbar" hidden>
          <div class="cad-tbtabs" role="tablist" aria-label="Botones del visor por categorías">
            <button type="button" role="tab" class="cad-tbtab" data-tbtab="view" aria-selected="true">🎥 Vista</button>
            <button type="button" role="tab" class="cad-tbtab" data-tbtab="style" aria-selected="false">🎨 Estilo</button>
            <button type="button" role="tab" class="cad-tbtab" data-tbtab="measure" aria-selected="false">📏 Medir</button>
            <button type="button" role="tab" class="cad-tbtab" data-tbtab="assembly" data-assembly hidden aria-selected="false">🧩 Conjunto</button>
            <button type="button" role="tab" class="cad-tbtab" data-tbtab="tools" aria-selected="false">🛠 Herramientas</button>
            <button type="button" class="cad-tbtabs__fold" data-cad="toolbar-fold" aria-expanded="true" title="Plegar o desplegar los botones (deja más sitio al 3D)" aria-label="Plegar los botones">▴</button>
          </div>
          <div class="cad-tbpanes" data-cad="tbpanes">
            <div class="cad-viewer-group" role="tabpanel" data-tbpane="view" aria-label="Vista y cámara">
              ${["iso", "front", "top", "side"].map((v) => `<button type="button" class="cad-viewer-btn" data-view="${v}">${CAD_VIEW_LABELS[v]}</button>`).join("")}
              <button type="button" class="cad-viewer-btn" data-view="fit">Ajustar a pantalla</button>
              <button type="button" class="cad-viewer-btn" data-cad="projection" aria-pressed="false" title="Cambia entre perspectiva y ortográfica">◇ Perspectiva</button>
              <label class="cad-viewer-select" title="Qué eje de la pieza es el vertical (Inventor usa Y por defecto)">Eje vertical
                <select data-cad="up-axis"><option value="y">Y</option><option value="z">Z</option></select>
              </label>
              <button type="button" class="cad-viewer-btn" data-cad="spacemouse" aria-pressed="false" hidden title="Usa tu ratón 3Dconnexion (SpaceMouse) para mover la cámara">🖲 Ratón 3D</button>
              <button type="button" class="cad-viewer-btn" data-cad="spacemouse-config" hidden title="Invertir ejes del ratón 3D" aria-label="Ajustes del ratón 3D">⚙</button>
            </div>
            <div class="cad-viewer-group" role="tabpanel" data-tbpane="style" aria-label="Estilo de dibujo" hidden>
              <button type="button" class="cad-viewer-btn is-active" data-toggle="edges" aria-pressed="true">Aristas CAD (Edges)</button>
              <button type="button" class="cad-viewer-btn" data-toggle="wireframe" aria-pressed="false">Alámbrico (Wireframe)</button>
              <button type="button" class="cad-viewer-btn" data-toggle="grid" aria-pressed="false">Rejilla/Ejes</button>
              <button type="button" class="cad-viewer-btn" data-toggle="ao" aria-pressed="false" title="Oscurece los huecos y las esquinas para leer mejor las formas (puede ir más lenta, sobre todo en tablets)">Sombreado (AO)</button>
              <label class="cad-viewer-select" data-cad="ao-label" hidden title="Cuánto oscurece">Intensidad <input type="range" min="20" max="150" step="5" value="80" data-cad="ao-intensity" aria-label="Intensidad del sombreado"></label>
              <label class="cad-viewer-select" title="Cómo se colorean las piezas: en gris, con los colores del STEP o cada pieza de un color">Color
                <select data-cad="color-mode">${CAD_COLOR_MODES.map((m) => `<option value="${m}">${CAD_COLOR_LABELS[m]}</option>`).join("")}</select>
              </label>
            </div>
            <div class="cad-viewer-group" role="tabpanel" data-tbpane="measure" aria-label="Medir" hidden>
              <button type="button" class="cad-viewer-btn" data-mode="point-to-point" aria-pressed="false">📏 Punto a Punto</button>
              <button type="button" class="cad-viewer-btn" data-mode="face-to-face" aria-pressed="false">📐 Cara a Cara</button>
              <button type="button" class="cad-viewer-btn" data-mode="diameter" aria-pressed="false">⌀ Diámetro</button>
              <button type="button" class="cad-viewer-btn" data-cad="clear">🗑️ Limpiar medidas</button>
            </div>
            <div class="cad-viewer-group" role="tabpanel" data-tbpane="assembly" aria-label="Piezas y subconjuntos" hidden>
              <button type="button" class="cad-viewer-btn" data-cad="find" data-assembly hidden title="Buscar una pieza o un subconjunto por su nombre o descripción y verlo (/)">🔎 Buscar pieza</button>
              <button type="button" class="cad-viewer-btn" data-cad="bom" data-assembly hidden title="Lista de materiales con subconjuntos y descripciones, para copiar o llevar a Excel (L)">📋 Lista de materiales</button>
              <label class="cad-viewer-select" data-assembly hidden title="Qué se elige al hacer clic en el 3D: la pieza o el subconjunto al que pertenece">Un clic elige
                <select data-cad="pick-level"><option value="part">la pieza</option><option value="assembly">el subconjunto</option></select>
              </label>
              <button type="button" class="cad-viewer-btn" data-mode="hide-part" aria-pressed="false" data-assembly hidden title="Haz clic en una pieza (o subconjunto, según «Un clic elige») para ocultarla">🖱 Ocultar con clic</button>
              <button type="button" class="cad-viewer-btn" data-cad="show-all-toolbar" data-assembly hidden title="Vuelve a mostrar todas las piezas ocultas">👁 Mostrar todo</button>
            </div>
            <div class="cad-viewer-group" role="tabpanel" data-tbpane="tools" aria-label="Herramientas" hidden>
              <button type="button" class="cad-viewer-btn" data-cad="section-toggle" aria-pressed="false" title="Corta el modelo con un plano para ver las piezas por dentro">✂️ Sección</button>
              <button type="button" class="cad-viewer-btn" data-cad="capture" aria-pressed="false" title="Captura de imagen de lo que ves (C)">📷 Captura</button>
              <button type="button" class="cad-viewer-btn" data-mode="note" data-notes aria-pressed="false" hidden title="Clava una nota en un punto de la pieza para el equipo (N)">📌 Nota</button>
              <button type="button" class="cad-viewer-btn" data-cad="help" aria-label="Atajos de teclado" title="Atajos de teclado (?)">⌨ Atajos</button>
            </div>
          </div>
        </div>
        <div class="cad-viewer-body">
          <div class="cad-viewer-stage" data-cad="stage">
            <div class="cad-viewer-notice" data-cad="notice" hidden></div>
            <div class="cad-viewer-labels" data-cad="labels"></div>
            <div class="cad-viewer-message" data-cad="message"></div>
            <div class="cad-selection" data-cad="selection" hidden>
              <div class="cad-selection__name" data-cad="selection-name"></div>
              <div class="cad-selection__desc" data-cad="selection-desc" hidden></div>
              <div class="cad-selection__path" data-cad="selection-path" hidden></div>
              <div class="cad-selection__dims" data-cad="selection-dims"></div>
              <div class="cad-selection__count" data-cad="selection-count" hidden></div>
              <div class="cad-selection__actions">
                <button type="button" class="cad-viewer-btn" data-cad="sel-up" hidden title="Elegir el subconjunto al que pertenece esta pieza (U)">⬆ Subconjunto</button>
                <button type="button" class="cad-viewer-btn" data-cad="sel-move" aria-pressed="false" title="Separar solo esta pieza o subconjunto, sin mover el resto (E)">↔ Separar</button>
                <button type="button" class="cad-viewer-btn" data-cad="sel-hide" title="Ocultar la pieza elegida">Ocultar</button>
                <button type="button" class="cad-viewer-btn" data-cad="sel-ghost" title="Poner la pieza elegida transparente">Transparente</button>
                <button type="button" class="cad-viewer-btn" data-cad="sel-solo" title="Ver solo la pieza elegida">Solo esta</button>
                <button type="button" class="cad-viewer-btn" data-cad="sel-close" title="Quitar la selección" aria-label="Quitar la selección">✕</button>
              </div>
            </div>
            <div class="cad-tip" data-cad="tip" hidden></div>
            <div class="cad-note-editor" data-cad="note-editor" hidden role="dialog" aria-label="Nueva nota">
              <strong>📌 Nueva nota</strong>
              <div class="cad-note-editor__where" data-cad="note-where"></div>
              <textarea data-cad="note-text" rows="4" maxlength="2000" placeholder="Escribe la nota (Ctrl+Intro para guardar)…" aria-label="Texto de la nota"></textarea>
              <div class="cad-note-editor__actions"><button type="button" class="cad-viewer-btn" data-cad="note-cancel">Cancelar</button><button type="button" class="cad-viewer-btn is-active" data-cad="note-save">Guardar nota</button></div>
            </div>
            <div class="cad-note-card" data-cad="note-card" hidden role="dialog" aria-label="Nota">
              <div class="cad-note-card__head"><strong data-cad="note-card-title"></strong><button type="button" class="cad-section__close" data-cad="note-card-close" aria-label="Cerrar la nota">✕</button></div>
              <div class="cad-note-card__meta" data-cad="note-card-meta"></div>
              <p class="cad-note-card__text" data-cad="note-card-text"></p>
              <div class="cad-note-editor__actions">
                <button type="button" class="cad-viewer-btn" data-cad="note-go">Ir allí</button>
                <button type="button" class="cad-viewer-btn" data-cad="note-resolve">Resolver</button>
                <button type="button" class="cad-viewer-btn" data-cad="note-delete" hidden>Borrar</button>
              </div>
            </div>
            <div class="cad-capture" data-cad="capture-menu" hidden>
              <strong>📷 Captura</strong>
              <button type="button" class="cad-viewer-btn" data-cad="cap-copy">Copiar imagen</button>
              <button type="button" class="cad-viewer-btn" data-cad="cap-download">Descargar PNG</button>
              <button type="button" class="cad-viewer-btn" data-cad="cap-attach" hidden>Adjuntar a la tarea</button>
              <p class="cad-capture__msg" data-cad="cap-msg"></p>
            </div>
            <div class="cad-finder" data-cad="finder" hidden role="dialog" aria-label="Buscar una pieza">
              <input type="search" data-cad="finder-input" placeholder="Buscar una pieza por su nombre…" aria-label="Buscar una pieza" autocomplete="off">
              <ul data-cad="finder-list" role="listbox"></ul>
            </div>
            <div class="cad-help" data-cad="help-box" hidden role="dialog" aria-label="Atajos de teclado">
              <div class="cad-help__head"><strong data-cad="help-title">⌨ Atajos de teclado</strong><button type="button" class="cad-section__close" data-cad="help-close" aria-label="Cerrar la ayuda">✕</button></div>
              <div class="cad-help__body" data-cad="help-body"></div>
              <div class="cad-help__foot"><button type="button" class="cad-viewer-btn" data-cad="help-swap"></button></div>
            </div>
            <div class="cad-bom" data-cad="bom-box" hidden role="dialog" aria-label="Lista de materiales">
              <div class="cad-bom__head">
                <strong>📋 Lista de materiales</strong>
                <label title="Por niveles: cada subconjunto con sus piezas debajo. Plana: todas las piezas sumadas, vengan del subconjunto que vengan">Ver <select data-cad="bom-mode"><option value="levels">Por niveles (subconjuntos)</option><option value="flat">Plana (piezas sumadas)</option></select></label>
                <label><input type="checkbox" data-cad="bom-visible"> Solo las visibles</label>
                <label>Material <select data-cad="bom-material">${MASS_MATERIALS.map((m) => `<option value="${m.id}">${m.label}</option>`).join("")}</select></label>
                <button type="button" class="cad-section__close" data-cad="bom-close" aria-label="Cerrar la lista">✕</button>
              </div>
              <div class="cad-bom__hint">Haz clic en una fila para verla en el 3D (doble clic: acercar la cámara). ▸ despliega un subconjunto. Arrastra la cabecera para mover la ventana y sus bordes para cambiar el tamaño (doble clic en la cabecera: la deja en su sitio).</div>
              <div class="cad-bom__scroll"><table class="cad-bom__table"><thead><tr><th>Pos.</th><th>Pieza</th><th>Descripción</th><th>Cant.</th><th>Largo</th><th>Ancho</th><th>Alto</th><th>kg ud.</th></tr></thead><tbody data-cad="bom-body"></tbody></table></div>
              <div class="cad-bom__foot"><span data-cad="bom-summary"></span><span class="cad-bom__actions"><button type="button" class="cad-viewer-btn" data-cad="bom-copy">Copiar</button><button type="button" class="cad-viewer-btn" data-cad="bom-csv">Descargar CSV</button></span></div>
            </div>
            <div class="cad-cube" data-cad="cube" aria-label="Cubo de vistas: pulsa una cara, una arista o una esquina; arrástralo para girar; las flechas pasan a la cara contigua">
              <div class="cad-cube__scene" data-cad="cube-scene"></div>
              <button type="button" class="cad-cube__btn cad-cube__arrow cad-cube__arrow--up" data-cube-arrow="up" title="Ir a la cara de arriba" aria-label="Ir a la cara de arriba">▲</button>
              <button type="button" class="cad-cube__btn cad-cube__arrow cad-cube__arrow--down" data-cube-arrow="down" title="Ir a la cara de abajo" aria-label="Ir a la cara de abajo">▼</button>
              <button type="button" class="cad-cube__btn cad-cube__arrow cad-cube__arrow--left" data-cube-arrow="left" title="Ir a la cara de la izquierda" aria-label="Ir a la cara de la izquierda">◀</button>
              <button type="button" class="cad-cube__btn cad-cube__arrow cad-cube__arrow--right" data-cube-arrow="right" title="Ir a la cara de la derecha" aria-label="Ir a la cara de la derecha">▶</button>
              <button type="button" class="cad-cube__btn cad-cube__roll cad-cube__roll--ccw" data-cube-roll="ccw" title="Girar la vista 90º a la izquierda" aria-label="Girar la vista 90 grados a la izquierda">↺</button>
              <button type="button" class="cad-cube__btn cad-cube__roll cad-cube__roll--cw" data-cube-roll="cw" title="Girar la vista 90º a la derecha" aria-label="Girar la vista 90 grados a la derecha">↻</button>
              <button type="button" class="cad-cube__btn cad-cube__home" data-cube-home title="Vista isométrica (0)" aria-label="Vista isométrica">⌂</button>
            </div>
            <div class="cad-move" data-cad="move" hidden role="dialog" aria-label="Separar la pieza elegida">
              <div class="cad-move__head"><strong>↔ Separar</strong><span class="cad-move__name" data-cad="move-name"></span><button type="button" class="cad-section__close" data-cad="move-close" aria-label="Cerrar" title="Cerrar (Esc)">✕</button></div>
              <div class="cad-move__axes" role="group" aria-label="Dirección en la que se separa">
                <button type="button" class="cad-viewer-btn" data-move-axis="out" aria-pressed="true" title="Se aleja del centro del conjunto, como el explosionado general">Hacia fuera</button>
                ${["x", "y", "z"].map((a) => `<button type="button" class="cad-viewer-btn" data-move-axis="${a}" aria-pressed="false" title="A lo largo del eje ${a.toUpperCase()} del modelo">${a.toUpperCase()}</button>`).join("")}
              </div>
              <input type="range" class="cad-move__slider" data-cad="move-slider" min="-100" max="100" step="1" value="0" aria-label="Cuánto se separa">
              <div class="cad-move__readout" data-cad="move-readout"></div>
              <div class="cad-move__row">
                <button type="button" class="cad-viewer-btn" data-cad="move-reset-one" title="Devuelve esta pieza a su sitio">↩ Esta a su sitio</button>
                <button type="button" class="cad-viewer-btn" data-cad="move-reset-all" title="Devuelve todas las piezas que has separado a su sitio">⟲ Todas</button>
              </div>
              <p class="cad-move__hint">Arrastra una flecha de color sobre la pieza (o usa el deslizador). El resto del conjunto se queda montado. Elige otra pieza para separarla también: cada una se queda donde la dejes.</p>
              <p class="cad-move__count" data-cad="move-count"></p>
            </div>
            <div class="cad-mouse3d" data-cad="mouse3d" hidden>
              <strong>🖲 Ratón 3D</strong>
              <p class="cad-mouse3d__hint">Si algún movimiento va al revés, márcalo:</p>
              <label><input type="checkbox" data-invert="zoom"> Acercar / alejar</label>
              <label><input type="checkbox" data-invert="pitch"> Inclinar adelante / atrás</label>
              <label><input type="checkbox" data-invert="yaw"> Girar a los lados</label>
              <label><input type="checkbox" data-invert="pan"> Desplazar</label>
            </div>
            <div class="cad-section" data-cad="section" hidden>
              <div class="cad-section__head"><strong>✂️ Sección</strong><button type="button" class="cad-section__close" data-cad="section-close" title="Quitar la sección" aria-label="Quitar la sección">✕</button></div>
              <div class="cad-section__axes" role="group" aria-label="Eje del corte">
                ${SECTION_AXES.map((a) => `<button type="button" class="cad-viewer-btn" data-axis="${a}" aria-pressed="false">${a.toUpperCase()}</button>`).join("")}
              </div>
              <input type="range" class="cad-section__slider" data-cad="section-slider" min="0" max="1000" step="1" value="500" aria-label="Posición del corte">
              <div class="cad-section__readout" data-cad="section-readout"></div>
              <div class="cad-section__row">
                <button type="button" class="cad-viewer-btn" data-cad="section-flip" title="Cambia el lado que se queda a la vista">⇄ Invertir lado</button>
                <button type="button" class="cad-viewer-btn" data-cad="section-plane" aria-pressed="true" title="Enseñar u ocultar el plano de corte">▦ Plano</button>
              </div>
              <div class="cad-section__row">
                <button type="button" class="cad-viewer-btn" data-cad="section-face" data-mode="section-face" aria-pressed="false" title="Haz clic en una cara plana y el corte pasa por ella">🎯 Por una cara</button>
                <button type="button" class="cad-viewer-btn" data-cad="section-cap" aria-pressed="true" title="Rellena de color la zona cortada (tapa)">◼ Tapa</button>
              </div>
              <p class="cad-section__hint">El interior de lo cortado sale en naranja y el corte lleva tapa. Arrastra la bolita naranja del plano para moverlo. Puedes medir sobre lo que se ve.</p>
            </div>
          </div>
          <aside class="cad-viewer-panel" data-cad="panel" hidden>
            <div class="cad-viewer-tabs" role="tablist" data-cad="tabs">
              <button type="button" role="tab" class="cad-viewer-tab is-active" data-tab="measures" aria-selected="true">Medidas</button>
              <button type="button" role="tab" class="cad-viewer-tab" data-tab="parts" aria-selected="false" hidden>Piezas</button>
              <button type="button" role="tab" class="cad-viewer-tab" data-tab="mass" aria-selected="false">Masa</button>
              <button type="button" role="tab" class="cad-viewer-tab" data-tab="notes" aria-selected="false" hidden>Notas<span class="cad-viewer-tab__badge" data-cad="notes-count"></span></button>
            </div>
            <div class="cad-viewer-tabpane" data-pane="measures">
              <ol class="cad-viewer-measures" data-cad="measures"></ol>
              <p class="cad-viewer-panel__empty" data-cad="measures-empty">Elige 📏 Punto a Punto, 📐 Cara a Cara o ⌀ Diámetro y haz clic sobre la pieza.</p>
            </div>
            <div class="cad-viewer-tabpane" data-pane="notes" hidden>
              <label class="cad-mass__check"><input type="checkbox" data-cad="notes-resolved"> Mostrar también las resueltas</label>
              <ol class="cad-notes__list" data-cad="notes-list"></ol>
              <p class="cad-viewer-panel__empty" data-cad="notes-empty">Aún no hay notas en esta pieza. Pulsa «📌 Nota» (o N) y haz clic en el punto donde quieres dejarla: la verá quien abra esta pieza.</p>
            </div>
            <div class="cad-viewer-tabpane" data-pane="mass" hidden>
              <label class="cad-mass__row">Material
                <select data-cad="mass-material">${MASS_MATERIALS.map((m) => `<option value="${m.id}">${m.label}${m.density ? ` · ${String(m.density).replace(".", ",")} g/cm³` : ""}</option>`).join("")}</select>
              </label>
              <label class="cad-mass__row" data-cad="mass-custom-row" hidden>Densidad (g/cm³)
                <input type="number" min="0.01" step="0.01" value="7.85" data-cad="mass-density">
              </label>
              <dl class="cad-mass__list" data-cad="mass-list"></dl>
              <label class="cad-mass__check"><input type="checkbox" data-cad="mass-cog"> Marcar el centro de gravedad en el 3D</label>
              <p class="cad-mass__scope" data-cad="mass-scope"></p>
              <p class="cad-mass__note">Estimación a partir de la malla: fiable en sólidos cerrados. Las curvas son polígonos inscritos, así que el volumen sale algo por debajo (muy poco con la malla normal; más con «simplificada»). Todo el conjunto se calcula con el mismo material.</p>
            </div>
            <div class="cad-viewer-tabpane" data-pane="parts" hidden>
              <input type="search" class="cad-parts__search" data-cad="parts-search" placeholder="Buscar pieza…" aria-label="Buscar pieza">
              <div class="cad-parts__actions">
                <button type="button" class="cad-viewer-btn" data-cad="parts-show-all" title="Mostrar todas las piezas">👁 Todo</button>
                <button type="button" class="cad-viewer-btn" data-cad="parts-hide-all" title="Ocultar todas las piezas">⊘ Nada</button>
                <button type="button" class="cad-viewer-btn" data-cad="parts-invert" title="Ocultar lo que se ve y mostrar lo que estaba oculto">⇄ Invertir</button>
                <button type="button" class="cad-viewer-btn" data-cad="parts-undo" title="Deshacer el último cambio de visibilidad" disabled>↩ Deshacer</button>
              </div>
              <div class="cad-parts__sliders">
                <label class="cad-parts__slider" title="Separa las piezas desde el centro del conjunto para ver cómo se monta (las medidas hechas se quitan al explosionar)">Explosionar
                  <input type="range" min="0" max="100" step="1" value="0" data-cad="explode" aria-label="Explosionar el ensamblaje"><output data-cad="explode-readout">0 %</output>
                </label>
                <label class="cad-parts__slider" title="Cuánto se ven las piezas transparentes">Transparencia
                  <input type="range" min="4" max="60" step="1" value="18" data-cad="ghost-opacity" aria-label="Opacidad de las piezas transparentes"><output data-cad="ghost-readout">18 %</output>
                </label>
                <label class="cad-parts__slider cad-parts__slider--select" title="Qué pasa con el resto de piezas al pulsar «◎» (ver solo esta)">«◎» deja el resto
                  <select data-cad="solo-others"><option value="ghost">transparente</option><option value="hidden">oculto</option></select>
                </label>
              </div>
              <div class="cad-parts__summary" data-cad="parts-summary"></div>
              <ul class="cad-parts__tree" data-cad="parts-tree" role="tree"></ul>
              <div class="cad-parts__unbuilt" data-cad="parts-unbuilt" hidden><span></span><button type="button" class="cad-viewer-notice__btn">Cargar todas</button></div>
            </div>
          </aside>
        </div>
        <footer class="cad-viewer-foot">
          <span class="cad-viewer-bbox" data-cad="bbox"></span>
          <span class="cad-viewer-hint" data-cad="hint"></span>
        </footer>
      </div>
    </div>`);
  const q = (name) => root.querySelector(`[data-cad="${name}"]`);
  const stage = q("stage");
  const labelsLayer = q("labels");
  const messageBox = q("message");
  const noticeBox = q("notice");
  const toolbar = q("toolbar");

  // --- v103 · Botones del visor por categorías (pestañas) --------------------------------------------------------------------------------
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } };
  const tbTabs = [...toolbar.querySelectorAll("[data-tbtab]")], tbPanes = [...toolbar.querySelectorAll("[data-tbpane]")], tbFoldBtn = q("toolbar-fold");
  let tbTab = lsGet("chusy_cad_toolbar_tab") || "view";
  let tbFolded = lsGet("chusy_cad_toolbar_folded") === "1";
  /** Qué pestañas llevan algo en marcha (una medida, la sección, la captura): un puntito para no olvidarlo aunque la pestaña esté cerrada. */
  const TB_BUSY = '[data-mode].is-active, [data-cad="section-toggle"].is-active, [data-cad="capture"].is-active';
  function refreshToolbarTabs() {
    if (!tbTabs.some((t) => t.dataset.tbtab === tbTab && !t.hidden)) tbTab = "view";
    tbTabs.forEach((t) => {
      const on = t.dataset.tbtab === tbTab;
      t.setAttribute("aria-selected", String(on));
      t.classList.toggle("is-current", on && !tbFolded);
      const pane = tbPanes.find((p) => p.dataset.tbpane === t.dataset.tbtab);
      t.classList.toggle("has-active", !!(pane && pane.querySelector(TB_BUSY)));
    });
    tbPanes.forEach((pane) => { pane.hidden = tbFolded || pane.dataset.tbpane !== tbTab; });
    tbFoldBtn.textContent = tbFolded ? "▾" : "▴";
    tbFoldBtn.setAttribute("aria-expanded", String(!tbFolded));
    tbFoldBtn.setAttribute("aria-label", tbFolded ? "Desplegar los botones" : "Plegar los botones");
  }
  function showToolbarTab(name, { remember = true } = {}) {
    tbTab = name;
    if (remember) lsSet("chusy_cad_toolbar_tab", name);
    if (tbFolded) { tbFolded = false; lsSet("chusy_cad_toolbar_folded", "0"); }
    refreshToolbarTabs();
    resizeSoon();
  }
  function setToolbarFolded(folded) {
    tbFolded = !!folded;
    lsSet("chusy_cad_toolbar_folded", tbFolded ? "1" : "0");
    refreshToolbarTabs();
    resizeSoon();
  }
  /** La barra cambia de alto al cambiar de pestaña o plegarse: el 3D se reajusta al sitio que queda. */
  function resizeSoon() { if (typeof resize === "function" && model) { try { resize(); } catch (e) { /* aún sin escena */ } } }
  const panel = q("panel");
  const measuresList = q("measures");
  const measuresEmpty = q("measures-empty");
  const hintEl = q("hint");
  const bboxEl = q("bbox");
  const subtitleEl = q("subtitle");
  const headActions = q("head-actions");
  const sectionBox = q("section");
  const sectionSlider = q("section-slider");
  const sectionReadout = q("section-readout");
  const partsTree = q("parts-tree");
  const partsSummary = q("parts-summary");
  const partsUnbuilt = q("parts-unbuilt");
  const partsSearch = q("parts-search");
  const explodeSlider = q("explode"), explodeReadout = q("explode-readout");
  const ghostSlider = q("ghost-opacity"), ghostReadout = q("ghost-readout"), soloOthers = q("solo-others");
  const selectionBox = q("selection"), tipBox = q("tip");
  q("title").textContent = title || getCadDisplayName(sourceName) || sourceName;
  subtitleEl.textContent = sourceName;
  document.body.appendChild(root);

  // --- Estado --------------------------------------------------------------
  let closed = false;
  let abort = null;
  let engine = null;
  let renderer = null, scene = null, camera = null, controls = null, model = null, gridGroup = null, raycaster = null, headlight = null;
  let raf = 0, dirty = true, resizeObserver = null;
  let upAxis = readUpAxis();
  let colorPref = readColorMode(); // v100: lo elegido (null = nunca: «colores del STEP» si el modelo los trae)
  let mode = "none";
  let pending = null; // { kind: 'p2p', point, overlay } | { kind: 'f2f', faceId, highlight }
  let hover = { faceId: -1, mesh: null, overlay: null, ring: null, rimKey: "", at: 0, interval: 60 };
  let parseAbort = null; // v94: lectura del STEP en curso (se cancela al cerrar o al cargar otra pieza)
  let lastLoad = null; // v94: { buffer, name, size, meta } de la última carga (para «Calidad alta»)
  let buildInfo = null; // v94: { result, summaries, plan, tess, fromCache, hiddenShown } de la pieza dibujada
  const faceCache = new Map(); // v93: faceId → { face, circle } (la geometría no cambia: se describe y se ajusta una sola vez)
  let measureSeq = 0;
  const measurements = [];
  const overlays = [];
  const toggles = { edges: true, wireframe: false, grid: false, ao: (() => { try { return localStorage.getItem("chusy_cad_viewer_ao") === "1"; } catch { return false; } })() }; // v102: ao = oclusión ambiental (apagada de serie)
  const aoIntensityStored = (() => { try { const v = Number(localStorage.getItem("chusy_cad_viewer_ao_intensity")); return Number.isFinite(v) && v > 0 ? Math.min(1.5, v) : 0.8; } catch { return 0.8; } })();
  let downPoint = null;
  let localStepFile = null;
  let uploadBtn = null; // «Subir este .STEP a la tarea»: solo con un STEP cargado en local y dibujado (y no subido ya)
  let localStepUploaded = false;
  let conversionJob = null; // v92: conversión automática en curso (ayudante de Windows)
  const scratch = {};
  // v98 · sección y piezas del ensamblaje
  const section = { on: false, axis: "x", vector: null, t: 0.5, flip: false, showPlane: true, cap: true }; // v101: `vector` = corte por una cara; `cap` = tapa de color
  let sectionPlane = null, sectionHelper = null, sectionShading = null, sectionHandle = null, sectionDrag = null, handleHover = false;
  let assembly = null; // { tree, expanded: Set, undo: [{ hidden, ghost }…], meshNode: Map(malla → nodo hoja), selected: nodo | null, highlight: malla | null } — solo en ensamblajes (≥ 2 piezas)
  let mouse3d = null, mouse3dLast = 0; // v101: conexión WebHID del SpaceMouse y el instante del último movimiento
  let lastPointerType = "mouse"; // v101: «mouse» | «touch» | «pen» (el margen de los toques es mayor)
  // v106 · mover solo una pieza o subconjunto, ventana de la lista y cubo arrastrable
  const manualMoves = new Map(); // id del nodo → { node, offset: [dx, dy, dz] }: lo que se ha separado a mano (se suma al explosionado general)
  let moveOn = false, moveAxisMode = "out", moveGizmo = null, moveDrag = null;
  let bomWin = null, cubeDrag = null, viewAnim = null;

  const setHint = (text) => { hintEl.textContent = text; };
  const setMessage = (node) => {
    messageBox.replaceChildren();
    if (node) { messageBox.appendChild(node); messageBox.hidden = false; } else messageBox.hidden = true;
  };
  const requestRender = () => { dirty = true; };

  // --- Carga ---------------------------------------------------------------
  function showStatus(text, progress = null, note = "") {
    const node = el(`<div class="cad-viewer-status"><div class="cad-viewer-spinner" aria-hidden="true"></div><div data-cad="status-text"></div><div class="cad-viewer-progress" hidden><span></span></div><div class="cad-viewer-status__note" hidden></div></div>`);
    node.querySelector('[data-cad="status-text"]').textContent = text;
    if (note) { const n = node.querySelector(".cad-viewer-status__note"); n.textContent = note; n.hidden = false; }
    if (progress !== null) {
      const bar = node.querySelector(".cad-viewer-progress");
      bar.hidden = false;
      bar.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
    }
    setMessage(node);
  }

  function showError(text, { download = false, extra = [] } = {}) {
    finishReading(); // un error controlado no es un cierre por memoria: se quita la marca
    const node = el(`<div class="cad-viewer-need cad-viewer-need--error"><div class="cad-viewer-need__icon">⚠️</div><p data-cad="error-text"></p><div class="cad-viewer-need__actions"></div></div>`);
    node.querySelector('[data-cad="error-text"]').textContent = text;
    const actions = node.querySelector(".cad-viewer-need__actions");
    for (const x of extra) { // v105: botones propios del aviso (p. ej. «Leerla igualmente»)
      const b = el(`<button type="button" class="btn${x.primary ? " btn--primary" : ""}"></button>`);
      b.textContent = x.label;
      b.addEventListener("click", x.onClick);
      actions.appendChild(b);
    }
    if (download && attachment && storage) {
      const btn = el(`<button type="button" class="btn btn--primary">⬇ Descargar archivo</button>`);
      btn.addEventListener("click", async () => {
        const { downloadAttachment } = await import("./file-preview.js");
        downloadAttachment(attachment, storage);
      });
      actions.appendChild(btn);
    }
    const local = el(`<button type="button" class="btn">📂 Cargar archivo .STEP/.STP local</button>`);
    local.addEventListener("click", pickLocalStep);
    actions.appendChild(local);
    setMessage(node);
    toolbar.hidden = true;
    setHint("");
  }

  function showNeedStep(nativeAtt, errorText = "") {
    const nativeName = nativeAtt.name;
    const node = el(`
      <div class="cad-viewer-need">
        <div class="cad-viewer-need__icon">🧩</div>
        <h3 data-cad="need-title"></h3>
        <p>Para ver y medir un archivo de Inventor (.ipt / .iam) en 3D hace falta su gemelo <strong>.STEP</strong> o <strong>.STP</strong> con el mismo nombre, y todavía no está adjunto a esta tarea ni al proyecto.</p>
        <p class="cad-viewer-need__error" data-cad="need-error" hidden></p>
        <div class="cad-viewer-need__actions">
          <button type="button" class="btn btn--primary" data-act="convert">⚙️ Convertir este archivo a .STEP en mi PC (PowerShell)</button>
          <button type="button" class="btn" data-act="local">📂 Cargar archivo .STEP/.STP local</button>
        </div>
        <p class="cad-viewer-need__hint">El ayudante busca el archivo en tu PC, lo convierte con Inventor, <strong>sube el .STP a la tarea</strong> y lo abre aquí, sin que hagas nada más (la primera vez de una carpeta puede pedirte que elijas el archivo).
          <button type="button" class="cad-viewer-link" data-act="copy">Copiar comando de PowerShell</button></p>
      </div>`);
    node.querySelector('[data-cad="need-title"]').textContent = `Falta el modelo 3D (.STEP) de «${nativeName}»`;
    const convertInput = { fileName: nativeName, size: nativeAtt.size }; // el tamaño ayuda al ayudante a reconocer ESE archivo entre varios del mismo nombre
    node.querySelector('[data-act="convert"]').addEventListener("click", () => convertWithHelper(nativeAtt));
    if (errorText) { const e = node.querySelector('[data-cad="need-error"]'); e.textContent = errorText; e.hidden = false; }
    node.querySelector('[data-act="local"]').addEventListener("click", pickLocalStep);
    node.querySelector('[data-act="copy"]').addEventListener("click", () => copyCommand(convertInput));
    setMessage(node);
    toolbar.hidden = true;
    bboxEl.textContent = "";
    setHint("");
  }

  /** v92: crea el STP con el ayudante de Windows, lo sube a la tarea (si hay donde) y lo abre en este mismo visor. */
  function convertWithHelper(nativeAtt) {
    showStatus("Abriendo el ayudante…");
    const job = startConversion({
      fileName: nativeAtt.name, size: nativeAtt.size, launch,
      onStatus: (st) => { if (!closed && !model) showStatus(describeStepStatus(st)); },
    });
    conversionJob = job;
    job.promise.then((res) => {
      if (conversionJob === job) conversionJob = null;
      if (closed || res.reason === "cancelled") return;
      if (!res.ok) { showNeedStep(nativeAtt, res.message); return; }
      localStepFile = res.file;
      localStepUploaded = !!onUploadStep;
      if (onUploadStep) { onUploadStep(res.file); showToast(`«${res.file.name}» creado: se sube a la tarea.`); }
      subtitleEl.textContent = `${sourceName} · STP creado: ${res.file.name}`;
      loadBuffer(() => res.file.arrayBuffer(), res.file.name, res.file.size, { lastModified: res.file.lastModified });
    });
  }

  function pickLocalStep() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".step,.stp";
    input.style.display = "none";
    input.addEventListener("change", () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) return;
      if (!isDirect3dCadFile(f.name)) { showToast("Elige un archivo .step o .stp.", "error"); return; }
      localStepFile = f;
      localStepUploaded = false;
      subtitleEl.textContent = `${sourceName} · STEP local: ${f.name}`;
      loadBuffer(() => f.arrayBuffer(), f.name, f.size, { lastModified: f.lastModified });
    });
    document.body.appendChild(input);
    input.click();
  }

  const fmtElapsed = (ms) => { const t = Math.floor(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
  const nf = (n) => Number(n).toLocaleString("es-ES");

  /** v94: lee el STEP (en un Worker si se puede) enseñando el tiempo transcurrido; cerrar el visor lo cancela. */
  let readingKey = null; // v102: identifica la pieza que se está leyendo (nombre + tamaño) para la marca anti-cierre
  async function readStep(buffer, tess, bytes) {
    parseAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
    const started = Date.now();
    let phase = "Procesando la geometría…";
    const note = bytes >= CAD_NOTE_FROM_BYTES
      ? "Es una pieza pesada: se lee en segundo plano y tarda un poco; la próxima vez que la abras en este navegador será casi instantáneo. Puedes cerrar el visor para cancelar."
        + (constrained ? " En una tablet la memoria es justa: si la página se recargara sola, se volverá a abrir con una malla más simplificada." : "")
      : "";
    if (readingStore && readingKey) markReading(readingStore, readingKey, tess); // (v102) si la pestaña muere leyendo, esta marca queda y la próxima vez se lee más grueso
    const paint = () => { if (!closed && !model) showStatus(`${phase} ${fmtElapsed(Date.now() - started)}`, null, note); };
    paint();
    const timer = setInterval(paint, 1000);
    try {
      const out = await parseStepAsync(buffer, { params: tessellationParams(tess), onStatus: (t) => { phase = t; paint(); }, signal: parseAbort ? parseAbort.signal : undefined, deps: parseDeps });
      // v103: lo que viaja en el STEP además de la geometría (descripciones y subconjuntos); si falla, el visor sigue sin ellos
      phase = "Leyendo nombres y descripciones…"; paint();
      try { out.result.info = await scanStepInfo(buffer, { signal: parseAbort ? parseAbort.signal : undefined }); } catch (e) { if (isAbortError(e)) throw e; }
      return out.result;
    } finally {
      clearInterval(timer);
      parseAbort = null;
      // (v102) la marca NO se quita aquí: sigue hasta que la pieza esté construida y dibujada (buildSceneAsync), porque en una tablet la memoria también puede agotarse al construir
    }
  }
  const finishReading = () => { if (readingStore) clearReading(readingStore); };

  /**
   * v103: la malla precalculada de un STEP de Drive (js/cad-mesh-file.js, la deja un ordenador o el barrido del administrador). Devuelve
   * `{ result, tess, srcSize }` o `null` si no hay (piezas locales, sin Drive, aún sin calcular) o algo falla: entonces se lee el STEP como siempre.
   * Mientras se abre se deja la marca anti-cierre con `tess: "mesh"`: si la página muere aquí, la próxima vez no se vuelve a intentar con esta malla.
   */
  let meshMissing = false; // v105: se buscó la malla en Drive y NO hay
  let meshError = null; // v105: motivo exacto si falló buscar, descargar o descomprimir la malla
  async function loadPrebuiltMesh({ name, size, meta }) {
    if (!storage || typeof storage.findMesh !== "function" || typeof storage.downloadMesh !== "function" || !meta || !meta.id) return null;
    const signal = abort ? abort.signal : undefined;
    let step = "buscar";
    try {
      showStatus("Buscando la malla precalculada…");
      const found = await storage.findMesh(meta.id, { signal });
      if (closed) return null;
      if (!found) { meshMissing = true; return null; }
      if (readingStore && readingKey) markReading(readingStore, readingKey, "mesh");
      step = "descargar";
      const bytes = await storage.downloadMesh(found, {
        signal,
        onProgress: ({ loaded, total }) => { if (!closed && !model) showStatus(`Descargando la malla de «${name}»… ${formatBytes(loaded)}${total ? ` de ${formatBytes(total)}` : ""}`, total ? Math.min(1, loaded / total) : null); },
      });
      if (closed) return null;
      step = "descomprimir";
      showStatus("Preparando la malla…");
      const decoded = await unpackMeshFile(bytes);
      if (closed) return null;
      return { result: meshFileToOcctResult(decoded), tess: decoded.meta.tess, srcSize: decoded.meta.srcSize };
    } catch (e) {
      if (closed || isAbortError(e)) throw e;
      meshError = `[${step}] ${(e && e.message) || String(e)}`;
      console.warn("cad-viewer: la malla precalculada no está disponible; se lee el STEP:", e);
      finishReading();
      return null;
    }
  }

  async function loadBuffer(getBuffer, name, size, meta = {}, { forceTess = null, allowTabletRead = false } = {}) {
    if (closed) return;
    meshMissing = false;
    meshError = null;
    disposeScene();
    toolbar.hidden = true;
    if (size && size > CAD_MAX_FILE_BYTES) {
      showError(`«${name}» pesa ${formatBytes(size)}: es demasiado grande para abrirlo en el navegador (máximo ${formatBytes(CAD_MAX_FILE_BYTES)}).`, { download: !!attachment && !localStepFile });
      return;
    }
    try {
      showStatus("Preparando el visor 3D…");
      const enginePromise = loadEngine({ onStatus: (t) => { if (!closed && !model) showStatus(t); } });
      // v94: teselado según el tamaño y caché de la malla ya leída (IndexedDB). Con el tamaño conocido (adjuntos de Drive, archivos locales)
      // se mira la caché ANTES de bajar o leer el archivo: si está, no se descarga nada (la 2.ª vez que se abre la pieza es casi instantáneo).
      const keyFor = (t, bytes) => cadCacheKey({ id: meta.id || "", name, size: size || bytes, lastModified: meta.lastModified || 0, tess: t });
      // v102 · ¿murió la lectura anterior de ESTA pieza (la pestaña se cerró por falta de memoria)? Entonces ahora, un teselado más grueso.
      readingKey = readingId(name, size);
      let minTess = null, crashNote = null, deadFatal = false;
      const dead = readingStore ? interruptedReading(readingStore, readingKey) : null;
      const deadMesh = !!dead && dead.tess === "mesh"; // v103: lo que murió fue abrir la malla precalculada (no leer el STEP)
      if (dead) {
        clearReading(readingStore);
        minTess = coarserTessellation(dead.tess);
        // v103: ya no se corta aquí. Sin otra malla más fina que probar, solo vale una malla precalculada que aún no se haya intentado (más abajo se avisa si no la hay).
        if (!minTess) deadFatal = true;
        else crashNote = `La lectura anterior de esta pieza se interrumpió (memoria del dispositivo): se ha abierto con una malla más simplificada (${dead.tess} → ${minTess}). Las medidas siguen siendo exactas.`;
      }
      let tess = forceTess || (size ? tessellationFor(size, { constrained }) : null);
      if (tess && minTess) tess = coarserOf(tess, minTess);
      let key = tess && size ? keyFor(tess, size) : null;
      let result = !deadFatal && key && cacheStore ? await readCadCache(key, cacheStore) : null;
      if (closed) return;
      // v103 · malla precalculada (cad-mesh-file.js): un ordenador ya leyó este STEP y dejó la malla en Drive, así que aquí no hace falta ni bajar el STEP ni
      // leerlo con OpenCascade (lo que tumbaba la pestaña en una tablet). «Calidad alta» (forceTess) sí lee el STEP, y una pieza cuya malla ya mató la página no se repite.
      let fromMesh = false;
      if (!result && !forceTess && !deadMesh) {
        const pre = await loadPrebuiltMesh({ name, size, meta });
        if (closed) return;
        if (pre) {
          result = pre.result; tess = pre.tess; crashNote = null; fromMesh = true;
          key = keyFor(tess, size || pre.srcSize || 1);
        }
      }
      if (!result && deadFatal) {
        showError(deadMesh
          ? `«${name}» se quedó sin memoria al abrirla y la página se recargó. Ábrela desde un ordenador, o cierra otras pestañas y aplicaciones e inténtalo de nuevo.`
          : `«${name}» se quedó sin memoria al abrirla incluso con la malla más simplificada, y la página se recargó. Ábrela desde un ordenador, o cierra otras pestañas y aplicaciones e inténtalo de nuevo.`, { download: !!attachment && !localStepFile });
        return;
      }
      // v105 · en una tablet, un STEP de Drive pesado SIN malla precalculada no se lee con OpenCascade (la página se cierra sola): se avisa y se deja
      // elegir. Un ordenador que abra la pieza deja la malla en Drive (más abajo) y a partir de ahí la tablet la abre al instante.
      if (!result && constrained && !allowTabletRead && !forceTess && meta.id && storage && size >= CAD_FAST_FROM_BYTES_MOBILE) {
        const detail = meshError
          ? `Error al cargar la malla precalculada de «${name}» (${formatBytes(size)}): ${meshError} (ID: ${meta.id}).`
          : `«${name}» (${formatBytes(size)}) aún no tiene la malla precalculada (ID buscado: ${meta.id}) y es demasiado pesada para leerla en esta tablet: la página podría cerrarse. Ábrela una vez desde un ordenador (la malla se prepara sola y después se abrirá aquí al instante) o pide al administrador que revise las mallas en «Almacenamiento de Drive».`;
        showError(detail, {
          extra: [{ label: "Leerla igualmente (puede cerrarse)", onClick: () => loadBuffer(getBuffer, name, size, meta, { allowTabletRead: true }) }],
        });
        return;
      }
      let buffer = null;
      const bufferPromise = result ? null : Promise.resolve(getBuffer()).then((b) => { buffer = b; return b; }); // se baja mientras carga el motor 3D
      const eng = await enginePromise;
      if (bufferPromise) await bufferPromise;
      if (closed) return;
      engine = eng;
      // «Calidad alta» necesita el archivo: se guarda cómo conseguirlo (sin volver a bajarlo si ya se bajó)
      lastLoad = { getBuffer: () => (buffer && buffer.byteLength ? Promise.resolve(buffer) : Promise.resolve(getBuffer()).then((b) => { buffer = b; return b; })), name, size, meta };
      if (!result) {
        const bytes = buffer.byteLength !== undefined ? buffer.byteLength : size;
        tess = tess || tessellationFor(bytes, { constrained });
        if (minTess) tess = coarserOf(tess, minTess);
        key = keyFor(tess, bytes);
        if (!size && cacheStore) { result = await readCadCache(key, cacheStore); if (closed) return; } // tamaño desconocido: segunda oportunidad con el real
      }
      const fromCache = !!result && !fromMesh;
      if (fromCache) showStatus("Abriendo la pieza guardada en este navegador…");
      else if (fromMesh) showStatus("Abriendo la malla precalculada…");
      else {
        result = await readStep(buffer, tess, buffer.byteLength !== undefined ? buffer.byteLength : size);
        if (constrained && !closed) buffer = null; // v102: en una tablet no se retiene el archivo leído (si hace falta «Calidad alta» se vuelve a pedir)
      }
      if (closed) return;
      await buildSceneAsync(eng, result, { tess, fromCache, crashNote, fromMesh });
      if (closed) return;
      setMessage(null);
      // v105: un ordenador acaba de leer un STEP de Drive que no tenía malla: se la deja (el servicio de mallas la calcula y la sube en segundo plano), para que la tablet pueda abrirlo
      if (meshMissing && !constrained && !fromCache && !fromMesh && meta.id && buffer && buffer.byteLength) announceStepUploaded({ file: new File([buffer], name, { type: "application/octet-stream" }), driveId: meta.id, name, size: buffer.byteLength });
      // v105: una malla de la v103 no trae las descripciones ni los subconjuntos: desde un ordenador se completa en segundo plano (el servicio baja el STEP y la recalcula)
      if (fromMesh && !constrained && !result.info && meta.id && size) announceStepUploaded({ driveId: meta.id, name, size, fetch: true });
      // v105: si el ordenador abrió desde su caché local, comprueba en segundo plano que la malla exista en Drive (y si falta, la genera)
      if (fromCache && !constrained && meta.id && size) announceStepUploaded({ driveId: meta.id, name, size, fetch: true });
      if (!fromCache && cacheStore && key) writeCadCache(key, result, cacheStore); // sin esperar: no retrasa lo que ya se ve (v103: la malla precalculada también se guarda en este navegador)
    } catch (e) {
      if (closed || isAbortError(e)) return;
      console.error("cad-viewer:", e);
      showError(e && e.message ? e.message : "No se pudo abrir el archivo en 3D.", { download: !!attachment && !localStepFile });
    }
  }

  function downloadAndLoad(att, note) {
    notesKey = String(att.driveId || att.id || "") || null; // v102: las notas van ligadas al STEP que se ve
    abort = typeof AbortController !== "undefined" ? new AbortController() : null;
    if (note) subtitleEl.textContent = note;
    return loadBuffer(async () => {
      let loaded = 0;
      const blob = await storage.downloadBlob(att, {
        type: "application/octet-stream",
        signal: abort ? abort.signal : undefined,
        onProgress: ({ loaded: l, total }) => {
          loaded = l;
          if (!closed && !model && total) showStatus(`Descargando «${att.name}»… ${formatBytes(l)} de ${formatBytes(total)}`, Math.min(1, l / total));
        },
      });
      return blob.arrayBuffer();
    }, att.name, Number(att.size) || 0, { id: att.driveId || att.id || "" });
  }

  // --- Escena --------------------------------------------------------------
  async function buildSceneAsync(eng, result, { tess, fromCache, crashNote = null, fromMesh = false }) {
    const { THREE, OrbitControls } = eng;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true }); // (stencil: las tapas de la sección, v101)
    } catch (e) {
      throw new Error("Este navegador no puede crear el contexto gráfico WebGL necesario para el visor 3D.");
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, constrained ? 1.5 : 2)); // v102: menos memoria gráfica en tablets
    stage.insertBefore(renderer.domElement, stage.firstChild);
    renderer.domElement.className = "cad-viewer-canvas";
    scene = new THREE.Scene();
    scene.background = new THREE.Color(STAGE_BACKGROUND);
    camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
    scene.add(camera);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 0.7));
    headlight = new THREE.DirectionalLight(0xffffff, 0.9); // luz pegada a la cámara: el sombreado sigue al girar
    headlight.position.set(0.4, 0.8, 1);
    camera.add(headlight);
    // v94: las piezas pesadas se construyen por tandas (el navegador sigue respondiendo y se ve el avance) y con un plan: vista simplificada
    // (primero lo grande) y mallas pequeñas fusionadas en trozos. Una pieza pequeña sale exactamente como antes (una malla = una pieza).
    const summaries = summarizeMeshes(result);
    const plan = planCadBuild(summaries, buildOptions);
    showStatus("Construyendo el modelo 3D…");
    const built = await buildCadModelAsync(THREE, result, { edgeColor: STAGE_EDGE_COLOR, plan }, {
      onProgress: (done, total) => { if (!closed) showStatus(`Construyendo el modelo 3D… ${nf(done)} de ${nf(total)}`, total ? done / total : null); },
      isCancelled: () => closed,
    });
    if (closed) { disposeObject3D(built.group); const e = new Error("Cancelado"); e.name = "AbortError"; throw e; }
    model = built;
    buildInfo = { result, summaries, plan, tess, fromCache, fromMesh, allShown: !plan.simplified, crashNote };
    scene.add(model.group);
    raycaster = new THREE.Raycaster();
    scratch.vec = new THREE.Vector3();
    applyToggles();
    buildGrid();
    createControls();
    resize();
    applyView("iso");
    if (readProjection() === "ortho") setProjection("ortho"); else refreshProjectionUi(); // v101: la proyección elegida la última vez
    buildCube();
    if (hasHid && !mouse3d && (() => { try { return localStorage.getItem(MOUSE3D_KEY) === "1"; } catch { return false; } })()) connectMouse(false); // se reconecta solo si ya estaba autorizado
    bindStage();
    toolbar.hidden = false;
    panel.hidden = false;
    bboxEl.textContent = formatBoundingBoxMm(model.bounds.size);
    applyColor(); // v100: antes del primer dibujo
    sectionShading = installSectionShading(THREE, model.material); // v98: el interior de lo cortado sale en naranja
    if (renderer.debug) renderer.debug.onShaderError = () => { if (sectionShading) { console.warn("cad-viewer: el shader del interior en naranja no compiló; se usa el de serie."); sectionShading.disable(); requestRender(); } };
    setupAssembly(result);
    startNotes(); // v102: las notas de este STEP (si se abrió desde un archivo de Drive)
    syncUploadButton();
    updateMeasureCursor();
    refreshHint();
    renderNotice();
    finishReading(); // v102: leída, construida y dibujada: ya no hay riesgo de que la lectura «muera a medias»
    requestRender(); // v94: al construir una SEGUNDA escena en el mismo visor («Calidad alta», cargar otro archivo) `dirty` seguía en false y no se pintaba
    if (!raf) raf = requestAnimationFrame(frame);
  }

  // --- v94: aviso de «vista simplificada» / «malla simplificada» ------------------------------------------------------------
  function renderNotice() {
    noticeBox.replaceChildren();
    if (!buildInfo || !model) { noticeBox.hidden = true; return; }
    const { plan, tess } = buildInfo;
    const rows = [];
    if (plan.simplified && !buildInfo.allShown) {
      rows.push({
        text: `Vista simplificada: ${nf(plan.shown.length)} de ${nf(plan.totalMeshes)} piezas (${nf(plan.shownTriangles)} de ${nf(plan.totalTriangles)} triángulos). La tornillería y las piezas más pequeñas están ocultas.`,
        label: "Mostrar todas las piezas", act: showAllParts,
      });
    }
    if (buildInfo.crashNote) rows.push({ text: buildInfo.crashNote });
    if (tess !== "normal") {
      if (constrained && lastLoad && (lastLoad.size || 0) >= CAD_NOTE_FROM_BYTES) {
        // v102: en una tablet no se ofrece leer en alta calidad una pieza pesada (otro cierre de la página)
        rows.push({ text: "Malla simplificada para que quepa en la memoria de la tablet: las medidas son exactas, pero las curvas se ven más poligonales. Para ver más detalle abre la pieza desde un ordenador." });
      } else {
        rows.push({
          text: "Malla simplificada para abrir antes: las medidas son exactas, pero las curvas se ven más poligonales.",
          label: "Calidad alta", act: reloadHighQuality,
        });
      }
    }
    if (!rows.length) { noticeBox.hidden = true; return; }
    rows.forEach((r) => {
      const row = el(`<div class="cad-viewer-notice__row"><span></span><button type="button" class="cad-viewer-notice__btn"></button></div>`);
      row.firstElementChild.textContent = r.text;
      const btn = row.querySelector("button");
      if (!r.act) btn.remove();
      else { btn.textContent = r.label; btn.addEventListener("click", () => r.act(btn)); }
      noticeBox.appendChild(row);
    });
    noticeBox.hidden = false;
  }

  let extending = false;
  /** «Mostrar todas las piezas»: construye las que la vista simplificada dejó fuera (ya están leídas: no hay que volver a leer el STEP). */
  async function showAllParts(btn) {
    if (!buildInfo || !model || extending) return;
    extending = true;
    if (btn) { btn.disabled = true; btn.textContent = "Añadiendo… 0 %"; }
    try {
      const groups = planGroupsFor(buildInfo.summaries, buildInfo.plan.hidden, buildInfo.plan.options);
      await extendCadModel(engine.THREE, model, buildInfo.result, groups, {
        onProgress: (done, total) => { if (btn && !closed) btn.textContent = `Añadiendo… ${Math.round((100 * done) / Math.max(1, total))} %`; },
        isCancelled: () => closed,
      });
      if (closed) return;
      buildInfo.allShown = true;
      applyToggles();
      bboxEl.textContent = formatBoundingBoxMm(model.bounds.size);
      applyColor(); // (las piezas que llegan ahora pueden traer colores)
      if (section.on) applySection(); // los límites cambian: el plano se recoloca
      if (assembly && (explodeFactor(explodeSlider.value) > 0 || manualMoves.size)) applyExplode(); // las piezas nuevas también se explosionan
      if (assembly) renderPartsTree();
      requestRender();
    } catch (e) {
      if (!closed && !isAbortError(e)) { console.error("cad-viewer:", e); showToast("No se pudieron añadir todas las piezas.", "error"); }
    } finally {
      extending = false;
      if (!closed) renderNotice();
    }
  }

  /** «Calidad alta»: vuelve a leer el STEP con el teselado fino (más lento; mejor aspecto de las curvas). */
  function reloadHighQuality() {
    if (!lastLoad) return;
    const heavy = (lastLoad.size || 0) >= CAD_NOTE_FROM_BYTES;
    if (heavy && !window.confirm("Leer la pieza en alta calidad puede tardar mucho más. ¿Continuar?")) return;
    const { getBuffer, name, size, meta } = lastLoad;
    loadBuffer(getBuffer, name, size, meta, { forceTess: "normal" });
  }

  function createControls(up = cadUpVector(upAxis)) {
    const { THREE, OrbitControls } = engine;
    camera.up.set(...up);
    if (controls) controls.dispose();
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.rotateSpeed = 0.9;
    controls.zoomSpeed = 1.1;
    controls.screenSpacePanning = true;
    controls.addEventListener("change", requestRender);
    controls.target.set(...model.bounds.center);
  }

  function buildGrid() {
    const { THREE } = engine;
    if (gridGroup) disposeObject3D(gridGroup);
    gridGroup = new THREE.Group();
    const b = model.bounds;
    const zUp = upAxis === "z";
    const extent = zUp ? Math.max(b.size[0], b.size[1]) : Math.max(b.size[0], b.size[2]);
    const spec = computeGridSpec(extent);
    const grid = new THREE.GridHelper(spec.size, spec.divisions, 0x6b7580, 0xb4bcc4);
    if (zUp) { grid.rotation.x = Math.PI / 2; grid.position.set(b.center[0], b.center[1], b.min[2]); }
    else grid.position.set(b.center[0], b.min[1], b.center[2]);
    gridGroup.add(grid);
    const axes = new THREE.AxesHelper(Math.max(spec.step * 2, b.radius * 0.5));
    axes.position.set(b.min[0], b.min[1], b.min[2]);
    gridGroup.add(axes);
    gridGroup.visible = toggles.grid;
    scene.add(gridGroup);
  }

  function applyToggles() {
    model.parts.forEach((p) => { p.edges.visible = toggles.edges; });
    model.material.wireframe = toggles.wireframe; // (v98: un solo material compartido; las mallas con piezas ocultas llevan una lista de materiales)
    syncCadGhost(model); // v101: el material translúcido de las piezas fantasma sigue al principal
    if (gridGroup) gridGroup.visible = toggles.grid;
    updateAo();
    root.querySelectorAll("[data-toggle]").forEach((b) => {
      const on = !!toggles[b.dataset.toggle];
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    requestRender();
  }

  function applyView(name, { animate = false } = {}) {
    if (!model) return;
    const b = model.bounds;
    let dir;
    if (name === "fit") {
      const d = camera.position.clone().sub(controls.target);
      dir = d.lengthSq() > 1e-12 ? d.normalize().toArray() : cadViewDirection("iso", upAxis);
    } else {
      dir = Array.isArray(name) ? name.slice() : cadViewDirection(name, upAxis); // v106: una dirección (esquinas y aristas del cubo) o el nombre de una vista
      setViewUp(cadUpVector(upAxis)); // tras girar la vista 90º (↺ ↻) una vista nueva vuelve al «arriba» del modelo
      const up = cadUpVector(upAxis);
      if (Math.abs(dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2]) > 0.9999) { // mirando a lo largo del eje vertical: evita el cardán
        const front = cadViewDirection("front", upAxis);
        dir = [dir[0] + front[0] * 1e-3, dir[1] + front[1] * 1e-3, dir[2] + front[2] * 1e-3];
      }
    }
    const dist = computeFitDistance(b.radius, camera.isOrthographicCamera ? 40 : camera.fov, camera.aspect);
    camera.near = Math.max(dist / 200, 0.01);
    camera.far = dist * 40 + b.radius * 8;
    if (camera.isOrthographicCamera) fitOrtho(b.radius, camera.aspect); // v101: en ortográfica el «encuadre» es el tamaño de la vista, no la distancia
    camera.updateProjectionMatrix();
    const { THREE } = engine;
    const toTarget = new THREE.Vector3(...b.center);
    const toPos = new THREE.Vector3(b.center[0] + dir[0] * dist, b.center[1] + dir[1] * dist, b.center[2] + dir[2] * dist);
    if (animate && viewAnimMs > 0 && !prefersReducedMotion()) { animateCameraTo(toPos, toTarget, viewAnimMs); return; }
    cancelViewAnim();
    controls.target.copy(toTarget);
    camera.position.copy(toPos);
    controls.update();
    requestRender();
  }

  function cancelViewAnim() { viewAnim = null; }
  /** v108 · Lleva la cámara a la nueva vista girando alrededor del punto al que mira (slerp de la dirección, con aceleración y frenada suaves). Tocar el 3D la corta. */
  function animateCameraTo(toPos, toTarget, ms) {
    const { THREE } = engine;
    const fromTarget = controls.target.clone();
    const fromOff = camera.position.clone().sub(fromTarget), toOff = toPos.clone().sub(toTarget);
    const r0 = fromOff.length() || 1, r1 = toOff.length() || 1;
    const d0 = fromOff.clone().normalize(), d1 = toOff.clone().normalize();
    const full = new THREE.Quaternion().setFromUnitVectors(d0, d1);
    const ident = new THREE.Quaternion();
    const clock = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
    const t0 = clock();
    const anim = {};
    viewAnim = anim;
    const step = () => {
      if (viewAnim !== anim || closed || !camera || !controls) return;
      const t = Math.min(1, (clock() - t0) / ms);
      if (t >= 1) {
        viewAnim = null;
        controls.target.copy(toTarget); camera.position.copy(toPos);
      } else {
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // ease in-out
        const dir = d0.clone().applyQuaternion(ident.clone().slerp(full, e));
        controls.target.copy(fromTarget).lerp(toTarget, e);
        camera.position.copy(controls.target).addScaledVector(dir, r0 + (r1 - r0) * e);
      }
      controls.update();
      requestRender();
      if (viewAnim === anim) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** El «arriba» de la cámara (OrbitControls lo fija al crearse: para cambiarlo se rehacen, conservando el punto al que se mira). */
  function setViewUp(up) {
    if (!camera || !controls) return;
    if (Math.abs(camera.up.x - up[0]) + Math.abs(camera.up.y - up[1]) + Math.abs(camera.up.z - up[2]) < 1e-6) return;
    const target = controls.target.clone();
    createControls(up);
    controls.target.copy(target);
    controls.update();
  }

  function resize() {
    if (!renderer) return;
    if (bomWin && !bomBox.hidden) bomWin.fit();
    const w = Math.max(1, stage.clientWidth);
    const h = Math.max(1, stage.clientHeight);
    renderer.setSize(w, h);
    if (camera.isOrthographicCamera) {
      const half = (camera.top - camera.bottom) / 2;
      camera.top = half; camera.bottom = -half; camera.right = half * (w / h); camera.left = -camera.right; // se conserva el alto visible y cambia el ancho
    } else camera.aspect = w / h;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    requestRender();
  }

  // --- v101 · Perspectiva / ortográfica -----------------------------------------------------------------------------------------------
  /** El tamaño de la vista ortográfica para que una esfera de `radius` mm quepa entera (con margen) y zoom 1. */
  function fitOrtho(radius, aspect) {
    const half = Math.max(radius * 1.15, 1e-3) * Math.max(1, 1 / (aspect || 1));
    camera.top = half; camera.bottom = -half; camera.right = half * (aspect || 1); camera.left = -camera.right;
    camera.zoom = 1;
  }

  /** Cambia entre cámara en perspectiva y ortográfica sin mover lo que se ve: la nueva cámara abarca lo mismo en el punto que se mira. */
  function setProjection(kind) {
    if (!model || !camera || !controls) return;
    const { THREE, OrbitControls } = engine;
    const wantOrtho = kind === "ortho";
    if (wantOrtho === !!camera.isOrthographicCamera) return;
    const aspect = Math.max(1, stage.clientWidth) / Math.max(1, stage.clientHeight);
    const target = controls.target.clone();
    const dist = Math.max(1e-6, camera.position.distanceTo(target));
    let next;
    if (wantOrtho) {
      const h = 2 * dist * Math.tan((camera.fov * Math.PI) / 360); // alto del mundo que se ve ahora en el punto mirado
      next = new THREE.OrthographicCamera(-(h * aspect) / 2, (h * aspect) / 2, h / 2, -h / 2, camera.near, camera.far);
      next.zoom = 1;
    } else {
      const h = (camera.top - camera.bottom) / camera.zoom;
      next = new THREE.PerspectiveCamera(40, aspect, camera.near, camera.far);
      const d2 = h / (2 * Math.tan((40 * Math.PI) / 360));
      const dir = camera.position.clone().sub(target).normalize();
      camera.position.copy(target).addScaledVector(dir, d2);
    }
    next.position.copy(camera.position);
    next.up.copy(camera.up);
    next.near = camera.near; next.far = camera.far;
    next.lookAt(target);
    scene.remove(camera);
    next.add(headlight);
    scene.add(next);
    camera = next;
    camera.updateProjectionMatrix();
    createControls();
    controls.target.copy(target);
    controls.update();
    refreshProjectionUi();
    clearHover();
    // las medidas hechas se conservan (están en coordenadas del mundo); solo hay que recolocar las etiquetas
    requestRender();
  }

  function refreshProjectionUi() {
    const ortho = !!(camera && camera.isOrthographicCamera);
    const b = q("projection");
    b.classList.toggle("is-active", ortho);
    b.setAttribute("aria-pressed", String(ortho));
    b.textContent = ortho ? "▣ Ortográfica" : "◇ Perspectiva";
    b.title = ortho ? "Vista ortográfica (sin perspectiva: las medidas en pantalla no se deforman). Pulsa para volver a perspectiva." : "Vista en perspectiva. Pulsa para pasar a ortográfica.";
  }

  function frame() {
    if (closed) return;
    raf = requestAnimationFrame(frame);
    const movedByMouse = pollMouse3d(performance.now()); // v101: el ratón 3D mueve la cámara aquí, no por OrbitControls
    const moved = (controls ? controls.update() : false) || movedByMouse;
    if (dirty || moved) {
      dirty = false;
      updateMoveGizmo();
      renderFrame();
      updateCube();
      updateOverlays();
    }
  }

  // --- Etiquetas y marcadores HTML pegados a un punto 3D ------------------
  function addOverlay(className, text, point) {
    const node = el(`<div class="cad-viewer-label ${className}"></div>`);
    if (Array.isArray(text)) text.forEach((t, i) => { const line = document.createElement("div"); line.className = i ? "cad-viewer-label__sub" : ""; line.textContent = t; node.appendChild(line); });
    else node.textContent = text;
    labelsLayer.appendChild(node);
    const entry = { el: node, point };
    overlays.push(entry);
    requestRender();
    return entry;
  }
  function removeOverlay(entry) {
    const i = overlays.indexOf(entry);
    if (i >= 0) overlays.splice(i, 1);
    entry.el.remove();
  }
  function updateOverlays() {
    if (!camera || !overlays.length) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    overlays.forEach((o) => {
      scratch.vec.set(...o.point).project(camera);
      const visible = scratch.vec.z > -1 && scratch.vec.z < 1;
      o.el.style.display = visible ? "" : "none";
      if (visible) o.el.style.transform = `translate(${((scratch.vec.x + 1) / 2) * w}px, ${((1 - scratch.vec.y) / 2) * h}px) translate(-50%, -50%)`;
    });
  }

  // --- Medidas -------------------------------------------------------------
  function setMode(next) {
    mode = mode === next ? "none" : next;
    cancelPending();
    clearHover();
    root.querySelectorAll("[data-mode]").forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
    });
    if (mode !== "none") { // v103: al activar una herramienta desde el teclado, la pestaña que la contiene se abre sola
      const btn = toolbar.querySelector(`[data-mode="${mode}"]`), pane = btn && btn.closest("[data-tbpane]");
      if (pane && (pane.dataset.tbpane !== tbTab || tbFolded)) { tbTab = pane.dataset.tbpane; tbFolded = false; }
    }
    refreshToolbarTabs();
    updateMeasureCursor();
    refreshHint();
    if (mode === "hide-part") showTab("parts"); else if (mode === "note") showTab("notes"); else if (mode !== "none" && mode !== "section-face") showTab("measures");
    if (mode !== "note" && noteDraft) closeEditor();
    refreshSectionUi();
  }

  function updateMeasureCursor() {
    if (renderer) renderer.domElement.style.cursor = mode === "none" ? "grab" : "crosshair";
  }

  function refreshHint() {
    if (mode === "point-to-point") setHint(pending ? "Punto a Punto: haz clic en el punto B (se ajusta a vértices y aristas). Esc cancela." : "Punto a Punto: haz clic en el punto A (se ajusta a vértices y aristas).");
    else if (mode === "face-to-face") {
      if (pending && pending.circle) setHint(`Cara a Cara: círculo ⌀ ${formatMm(round2(pending.circle.radius * 2))} elegido. Haz clic en una cara (o en otro círculo) para medir desde su centro. Esc cancela.`);
      else setHint(pending ? "Cara a Cara: haz clic en la segunda cara. Esc cancela." : "Cara a Cara: haz clic en la primera cara. Los círculos (violeta) se miden desde su centro.");
    } else if (mode === "note") setHint("Nota: haz clic sobre la pieza, en el punto donde quieres dejarla.");
    else if (mode === "section-face") setHint("Corte por una cara: haz clic sobre una cara plana de la pieza y el corte pasará por ella.");
    else if (mode === "hide-part") setHint("Ocultar pieza: haz clic en una pieza para quitarla de la vista (se recupera en la pestaña «Piezas», con «Mostrar todo» o con ↩ Deshacer).");
    else if (mode === "diameter") setHint("Diámetro: haz clic en el borde de un agujero, un eje o un disco (vale cerca del borde), o en su pared. Se iluminan en violeta.");
    else setHint(lastPointerType === "touch" ? "Un dedo gira · dos dedos acercan y desplazan · toca una pieza para elegirla · doble toque en el vacío ajusta la vista." : "Arrastra para girar · rueda para acercar · botón derecho para desplazar" + (assembly ? " · clic en una pieza para elegirla." : "."));
  }

  function cancelPending() {
    if (!pending) return;
    if (pending.overlay) removeOverlay(pending.overlay);
    if (pending.highlight) disposeObject3D(pending.highlight);
    pending = null;
    requestRender();
  }

  function clearHover() {
    if (hover.mesh) disposeObject3D(hover.mesh);
    if (hover.ring) disposeObject3D(hover.ring);
    if (hover.overlay) removeOverlay(hover.overlay);
    hover = { faceId: -1, mesh: null, overlay: null, ring: null, rimKey: "", at: hover.at, interval: hover.interval };
    requestRender();
  }

  /** La cara descrita y, si es un agujero, un eje, un redondeo o un disco, su círculo (con caché: el modelo no cambia). */
  function faceInfo(faceId) {
    let info = faceCache.get(faceId);
    if (!info) {
      const face = describeModelFace(model, faceId);
      const circle = fitCircularFace(face);
      info = { face, circle, loops: rimLoopsFromCircle(circle) }; // v94: los bordes del círculo (para elegirlo haciendo clic cerca de ellos)
      faceCache.set(faceId, info);
    }
    return info;
  }
  const round2 = (n) => Math.round(n * 100) / 100;
  const circleLabel = (c) => `⌀ ${formatMm(round2(c.radius * 2))}`;

  // --- v94: elegir un círculo por su BORDE ---------------------------------------------------------------------------------------
  // En ⌀ Diámetro no hace falta acertar en la pared interna de un agujero: vale un clic a ≤ RIM_PICK_PX píxeles del borde (el contorno
  // circular de un agujero, un eje o un disco), incluso dentro de un hueco por el que se ve el fondo. Se hace en pantalla: los bordes de
  // las caras circulares cercanas al puntero (se descartan antes las caras cuya caja envolvente queda lejos del rayo) se proyectan, y se
  // elige el más cercano que no esté tapado por otra pieza.
  const quickCache = new Map(); // faceId → ¿podría ser un círculo? (couldBeCircularFace: barato; evita describir y ajustar las demás)
  const couldBeCircle = (faceId) => {
    let ok = quickCache.get(faceId);
    if (ok === undefined) {
      const f = model.faces[faceId];
      const g = model.parts[f.partIndex].geometry;
      ok = couldBeCircularFace(g.attributes.position.array, g.index.array, f.triangles);
      quickCache.set(faceId, ok);
    }
    return ok;
  };
  let faceBoxes = null; // Float64Array(6 × caras): caja envolvente (mundo) de cada cara; se calcula una vez y crece si se añaden piezas
  let boxesDone = 0;

  function ensureFaceBoxes() {
    const n = model.faces.length;
    if (!faceBoxes || faceBoxes.length < n * 6) {
      const grown = new Float64Array(Math.max(n * 6, faceBoxes ? faceBoxes.length * 2 : 0));
      if (faceBoxes) grown.set(faceBoxes.subarray(0, boxesDone * 6));
      faceBoxes = grown;
    }
    for (let id = boxesDone; id < n; id++) {
      const f = model.faces[id];
      const part = model.parts[f.partIndex];
      const pos = part.geometry.attributes.position.array;
      const idx = part.geometry.index.array;
      const e = part.mesh.matrixWorld.elements;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      const tris = f.triangles;
      for (let i = 0; i < tris.length; i++) {
        for (let k = 0; k < 3; k++) {
          const v = idx[3 * tris[i] + k] * 3;
          const lx = pos[v], ly = pos[v + 1], lz = pos[v + 2];
          const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
          const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
          const z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
          if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
      }
      faceBoxes.set([x0, y0, z0, x1, y1, z1], id * 6);
    }
    boxesDone = n;
    return faceBoxes;
  }

  /** Distancia (px) de un punto a un segmento 2D y el parámetro t (0..1) del punto más cercano. */
  function segmentDistance(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return { d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t };
  }

  /** Mm del mundo por píxel a una distancia de la cámara (v101: en ortográfica no depende de la distancia). */
  function unitsPerPx(dist, hPx) {
    return camera.isOrthographicCamera ? (camera.top - camera.bottom) / (camera.zoom * Math.max(1, hPx)) : worldUnitsPerPixel(camera.fov, dist, hPx);
  }

  /** ¿Se ve este punto 3D desde la cámara (no lo tapa otra pieza)? (`hPx` = alto del visor en píxeles) */
  function pointVisible(q, hPx) {
    const { THREE } = engine;
    const dir = new THREE.Vector3(q[0] - camera.position.x, q[1] - camera.position.y, q[2] - camera.position.z);
    let d = dir.length();
    if (d < 1e-9) return true;
    let origin = camera.position;
    if (camera.isOrthographicCamera) { // rayos paralelos: se sale desde el plano de la cámara, en línea con el punto
      const fwd = camera.getWorldDirection(new THREE.Vector3());
      d = dir.dot(fwd);
      origin = new THREE.Vector3(q[0], q[1], q[2]).addScaledVector(fwd, -d);
      dir.copy(fwd);
    } else dir.normalize();
    raycaster.set(origin, dir);
    const hit = raycaster.intersectObjects(rayTargets(), false).find(usableHit);
    return !hit || hit.distance >= d - (4 * unitsPerPx(d, hPx) + 0.002 * d);
  }

  /**
   * El borde circular más cercano al puntero (a ≤ RIM_PICK_PX píxeles y visible): `{ faceId, loopIndex, loop, point, px }` o `null`.
   * `point` es el punto 3D del borde más cercano al puntero.
   */
  function findRim(ev, { budgetMs = 30 } = {}) {
    if (!model || !renderer || !camera) return null;
    const deadline = performance.now() + budgetMs; // al pasar el ratón se reparte el trabajo entre movimientos (lo ya calculado queda en caché); al hacer clic hay más margen
    const { THREE } = engine;
    const rect = renderer.domElement.getBoundingClientRect();
    const w = Math.max(rect.width, 1), h = Math.max(rect.height, 1);
    const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
    raycaster.setFromCamera({ x: (px / w) * 2 - 1, y: -(py / h) * 2 + 1 }, camera);
    const o = raycaster.ray.origin.clone(), d = raycaster.ray.direction.clone();
    const boxes = ensureFaceBoxes();
    const cand = [];
    for (let id = 0; id < model.faces.length; id++) {
      if (model.hidden.size && isCadMeshHidden(model, model.faces[id].meshIndex)) continue; // v98: las caras de piezas ocultas no se eligen
      const b = id * 6;
      const t = ((boxes[b] + boxes[b + 3]) / 2 - o.x) * d.x + ((boxes[b + 1] + boxes[b + 4]) / 2 - o.y) * d.y + ((boxes[b + 2] + boxes[b + 5]) / 2 - o.z) * d.z;
      if (t <= 0) continue;
      const e = RIM_PICK_PX * unitsPerPx(t, h);
      let tmin = 0, tmax = Infinity, ok = true;
      for (let k = 0; k < 3 && ok; k++) {
        const ok_ = k === 0 ? o.x : k === 1 ? o.y : o.z;
        const dk = k === 0 ? d.x : k === 1 ? d.y : d.z;
        const lo = boxes[b + k] - e, hi = boxes[b + 3 + k] + e;
        if (Math.abs(dk) < 1e-12) { if (ok_ < lo || ok_ > hi) ok = false; }
        else {
          let t1 = (lo - ok_) / dk, t2 = (hi - ok_) / dk;
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) ok = false;
        }
      }
      if (ok) cand.push({ id, t });
    }
    cand.sort((a, b) => a.t - b.t);
    const v = new THREE.Vector3();
    const found = [];
    for (const { id } of cand.slice(0, 400)) {
      if (!couldBeCircle(id)) continue; // casi todas las caras se descartan aquí, sin describirlas
      if (performance.now() > deadline && !faceCache.has(id)) continue; // sin tiempo para ajustar una cara nueva: se hará en un próximo movimiento
      const { loops } = faceInfo(id);
      loops.forEach((loop, loopIndex) => {
        const pts = loop.points;
        let prev = null;
        let best = null;
        for (let i = 0; i < pts.length; i++) {
          v.set(pts[i][0], pts[i][1], pts[i][2]).project(camera);
          const cur = v.z > 1 || v.z < -1 || (sectionPlane && isPointClipped(sectionPlane, pts[i])) ? null : { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
          if (prev && cur) {
            const r = segmentDistance(px, py, prev.x, prev.y, cur.x, cur.y);
            if (!best || r.d < best.d) best = { d: r.d, t: r.t, i };
          }
          prev = cur;
        }
        if (best && best.d <= RIM_PICK_PX) {
          const a = pts[best.i - 1], b = pts[best.i];
          found.push({ faceId: id, loopIndex, loop, px: best.d, point: [a[0] + best.t * (b[0] - a[0]), a[1] + best.t * (b[1] - a[1]), a[2] + best.t * (b[2] - a[2])] });
        }
      });
    }
    found.sort((a, b) => a.px - b.px);
    for (const f of found.slice(0, 4)) if (pointVisible(f.point, h)) return f;
    return null;
  }

  /** Un aro grueso sobre el borde elegido (los hilos de 1 px de WebGL casi no se ven). */
  function makeRing(loop, color, widthPx = 2.4) {
    const { THREE } = engine;
    let pts = loop.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const closed = !!loop.isFullCircle;
    if (closed && pts.length > 2 && pts[0].distanceTo(pts[pts.length - 1]) < 1e-6) pts = pts.slice(0, -1);
    const curve = new THREE.CatmullRomCurve3(pts, closed, "centripetal");
    const dist = camera.position.distanceTo(new THREE.Vector3(loop.center[0], loop.center[1], loop.center[2]));
    const tube = Math.max(1e-3, widthPx * unitsPerPx(dist, Math.max(1, stage.clientHeight)));
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(32, pts.length * 2), tube, 5, closed), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
    mesh.renderOrder = 9;
    return mesh;
  }

  function pick(ev) {
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = { x: ((ev.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1, y: -((ev.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1 };
    raycaster.setFromCamera(ndc, camera);
    return raycaster.intersectObjects(rayTargets(), false).find(usableHit) || null;
  }

  // v98 · Raycaster no mira `visible` ni los planos de corte: lo oculto y lo cortado se descarta aquí (clics, ⌀ Diámetro y comprobación de tapados).
  const rayTargets = () => model.parts.filter((p) => p.mesh.visible).map((p) => p.mesh);
  const usableHit = (hit) => !isCadHitHidden(model, hit) && !(sectionPlane && isPointClipped(sectionPlane, [hit.point.x, hit.point.y, hit.point.z]));

  function onCanvasClick(ev) {
    if (!model) return;
    if (mode === "none") { selectAt(ev); return; } // v101: en navegación, un clic elige la pieza (solo en ensamblajes)
    const hit = pick(ev);
    if (mode === "hide-part") { clickHidePart(hit); return; }
    if (mode === "section-face") { clickSectionFace(hit); return; }
    if (mode === "note") { clickNote(hit); return; }
    if (!hit && mode !== "diameter") { setHint("Haz clic sobre la pieza."); return; } // (⌀ Diámetro también acepta un clic junto al borde de un hueco)
    let customHint = false; // el clic dejó un aviso propio («elige otra cara…»): no se pisa con la ayuda genérica
    try {
      customHint = (mode === "point-to-point" ? clickPointToPoint(hit) : mode === "diameter" ? clickDiameter(hit, ev) : clickFaceToFace(hit)) === true;
    } catch (e) {
      console.error("cad-viewer medida:", e);
      showToast("No se pudo calcular la medida.", "error");
      cancelPending();
    }
    if (!customHint) refreshHint();
  }

  function clickPointToPoint(hit) {
    const radius = unitsPerPx(hit.distance, renderer.domElement.clientHeight || stage.clientHeight) * (lastPointerType === "touch" ? SNAP_PIXELS * 2.2 : SNAP_PIXELS);
    const snap = snapIntersection(model, hit, radius);
    if (!pending) {
      pending = { kind: "p2p", point: snap.point, overlay: addOverlay("cad-viewer-marker", "A", snap.point) };
      return;
    }
    const a = pending.point;
    const b = snap.point;
    const m = computePointToPointMeasurement(a, b);
    const markerA = pending.overlay;
    pending = null;
    const markerB = addOverlay("cad-viewer-marker", "B", b);
    const group = lineGroup(a, b);
    const label = addOverlay("cad-viewer-label--dim", describePointToPoint(m), a.map((v, i) => (v + b[i]) / 2));
    addMeasurement({
      title: describePointToPoint(m),
      lines: [`ΔX ${formatMm(m.deltaX)} · ΔY ${formatMm(m.deltaY)} · ΔZ ${formatMm(m.deltaZ)}`],
      group, overlays: [markerA, markerB, label],
    });
  }

  function clickFaceToFace(hit) {
    const faceId = faceIdFromIntersection(model, hit);
    if (faceId < 0) { setHint("Esa zona no pertenece a ninguna cara."); return true; }
    if (!pending) {
      const highlight = createFaceHighlight(engine.THREE, model, faceId, COLOR_FACE_A);
      scene.add(highlight);
      clearHover();
      // v93: si es un círculo (agujero, eje, disco) se marca su centro: es desde donde se medirá.
      const { circle } = faceInfo(faceId);
      const overlay = circle ? addOverlay("cad-viewer-marker cad-viewer-marker--center", circleLabel(circle), circle.center) : null;
      pending = { kind: "f2f", faceId, highlight, circle, overlay };
      requestRender();
      return;
    }
    if (pending.faceId === faceId) { setHint("Elige una cara distinta de la primera."); return true; }
    const infoA = faceInfo(pending.faceId);
    const infoB = faceInfo(faceId);
    const faceA = infoA.face;
    const faceB = infoB.face;
    const m = computeFaceToFaceMeasurement(faceA, faceB);
    const circleA = infoA.circle;
    const circleB = infoB.circle;
    const owned = [];
    if (pending.overlay) owned.push(pending.overlay); // el marcador del centro del primer círculo pasa a formar parte de la medida
    const normalLines = [
      `Distancia normal: ${formatMm(m.normalDistanceMm)}`,
      `Distancia mínima: ${formatMm(m.minDistanceMm)}${m.approximate ? " (aprox.)" : ""}`,
      `Ángulo entre caras: ${m.angleDeg.toFixed(1)}° (0°–90°) · ${m.isParallel ? "Paralelas" : "No paralelas"}`,
    ];
    if (!faceA.isPlanar || !faceB.isPlanar) normalLines.push("Alguna cara es curva: la distancia válida es la mínima.");

    // v93: con un círculo de por medio la medida principal es DESDE SU CENTRO (hasta la otra cara o hasta el centro del otro círculo).
    let title = describeFaceToFace(m).label;
    let sub = describeFaceToFace(m).angle;
    let lines = normalLines;
    let a = m.lineStart;
    let b = m.lineEnd;
    if (circleA || circleB) {
      if (circleA && circleB) {
        const cc = computeCircleToCircleMeasurement(circleA, circleB);
        title = `${cc.axesParallel ? "Entre ejes" : "Entre centros"}: ${formatMm(cc.distanceMm)}`;
        sub = `${circleLabel(circleA)} ↔ ${circleLabel(circleB)}`;
        lines = [
          `Distancia entre centros: ${formatMm(cc.centerDistanceMm)}`,
          ...(cc.axesParallel ? [`Distancia entre ejes (paralelos): ${formatMm(cc.axisDistanceMm)}`] : ["Los ejes no son paralelos."]),
          `Diámetros: ${circleLabel(circleA)} y ${circleLabel(circleB)}`,
        ];
        a = cc.lineStart; b = cc.lineEnd;
        owned.push(addOverlay("cad-viewer-marker cad-viewer-marker--center", circleLabel(circleB), circleB.center));
      } else {
        const circle = circleA || circleB;
        const otherFace = circleA ? faceB : faceA;
        const cf = computeCircleToFaceMeasurement(circle, otherFace);
        title = `Centro → Cara: ${formatMm(cf.distanceMm)}`;
        sub = `${circleLabel(circle)} · ${cf.isPlanarTarget ? "cara plana" : "cara curva (mínima)"}`;
        lines = [
          `Desde el centro del círculo (${circleLabel(circle)}) a la cara: ${formatMm(cf.distanceMm)}`,
          ...(cf.normalDistanceMm !== null && cf.minDistanceMm !== cf.normalDistanceMm ? [`Mínima del centro al borde de la cara: ${formatMm(cf.minDistanceMm)}`] : []),
          ...(describeAxisToFace(cf) ? [describeAxisToFace(cf)] : []),
        ];
        a = cf.lineStart; b = cf.lineEnd;
        if (!pending.overlay) owned.push(addOverlay("cad-viewer-marker cad-viewer-marker--center", circleLabel(circle), circle.center));
      }
    }
    const group = lineGroup(a, b);
    group.add(pending.highlight);
    const highlightB = createFaceHighlight(engine.THREE, model, faceId, COLOR_FACE_B);
    group.add(highlightB);
    scene.remove(pending.highlight);
    pending = null;
    clearHover();
    const mid = a.map((v, i) => (v + b[i]) / 2);
    owned.push(addOverlay("cad-viewer-label--dim", [title, sub], mid));
    addMeasurement({ title, lines, group, overlays: owned });
  }

  /** v94: ⌀ de un borde circular elegido (ver findRim): la cota pasa por su centro y se dibuja un aro sobre él. */
  function measureRim(rim) {
    const m = diameterFromRim(rim.loop, { toward: rim.point });
    const text = describeDiameter(m);
    const group = lineGroup(m.lineStart, m.lineEnd);
    group.add(createFaceHighlight(engine.THREE, model, rim.faceId, COLOR_FACE_A));
    group.add(makeRing(rim.loop, COLOR_LINE));
    clearHover();
    const label = addOverlay("cad-viewer-label--dim", text.label, m.center);
    addMeasurement({ title: text.title, lines: text.lines, group, overlays: [label] });
  }

  /** ⌀ Diámetro: un clic en el borde de un círculo (o cerca) o en la pared de un agujero, un eje, un redondeo o una cara circular. */
  function clickDiameter(hit, ev) {
    const rim = findRim(ev, { budgetMs: 4000 }); // un clic puede tardar un poco más que un movimiento del ratón: hay que acertar
    if (rim) { measureRim(rim); return; }
    if (!hit) { setHint("Haz clic en el borde de un agujero, un eje o un disco (vale cerca), o en su pared."); return true; }
    const faceId = faceIdFromIntersection(model, hit);
    if (faceId < 0) { setHint("Esa zona no pertenece a ninguna cara."); return true; }
    const { face } = faceInfo(faceId);
    const m = computeDiameterMeasurement(face, { toward: [hit.point.x, hit.point.y, hit.point.z] });
    if (!m) { setHint("Esa cara no es circular. Haz clic en un agujero, un eje, un redondeo o una cara circular (se iluminan en violeta)."); return true; }
    const text = describeDiameter(m);
    const group = lineGroup(m.lineStart, m.lineEnd);
    group.add(createFaceHighlight(engine.THREE, model, faceId, COLOR_FACE_A));
    clearHover();
    const label = addOverlay("cad-viewer-label--dim", text.label, m.center);
    addMeasurement({ title: text.title, lines: text.lines, group, overlays: [label] });
  }

  function lineGroup(a, b) {
    const { THREE } = engine;
    const group = new THREE.Group();
    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: COLOR_LINE, depthTest: false, transparent: true }));
    line.renderOrder = 999;
    group.add(line);
    scene.add(group);
    return group;
  }

  function addMeasurement({ title, lines, group, overlays: owned }) {
    const id = ++measureSeq;
    const item = el(`<li class="cad-viewer-measure" data-id="${id}"><div class="cad-viewer-measure__main"><strong></strong><div class="cad-viewer-measure__lines"></div></div><button type="button" class="cad-viewer-measure__del" title="Quitar esta medida" aria-label="Quitar esta medida">✕</button></li>`);
    item.querySelector("strong").textContent = title;
    item.querySelector(".cad-viewer-measure__lines").innerHTML = lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("");
    const entry = { id, group, overlays: owned, item };
    item.querySelector("button").addEventListener("click", () => removeMeasurement(entry));
    measuresList.appendChild(item);
    measurements.push(entry);
    measuresEmpty.hidden = true;
    requestRender();
  }

  function removeMeasurement(entry) {
    const i = measurements.indexOf(entry);
    if (i >= 0) measurements.splice(i, 1);
    disposeObject3D(entry.group);
    entry.overlays.forEach(removeOverlay);
    entry.item.remove();
    measuresEmpty.hidden = measurements.length > 0;
    requestRender();
  }

  function clearMeasurements() {
    cancelPending();
    clearHover();
    measurements.slice().forEach(removeMeasurement);
    refreshHint();
  }

  // --- Entrada de ratón ----------------------------------------------------
  // v101 · táctil: con dos dedos es un gesto (girar/acercar), no un clic; un toque admite más movimiento que un clic de ratón; dos toques seguidos en el
  // vacío ajustan la vista. El ratón y el lápiz siguen como antes.
  const activePointers = new Set();
  let gestureMulti = false, lastTap = null;
  function onPointerDown(ev) {
    const type = ev.pointerType || "mouse";
    if (type !== lastPointerType) { lastPointerType = type; if (mode === "none") refreshHint(); } // la ayuda cambia de «clic» a «toque» al usar el dedo
    activePointers.add(ev.pointerId === undefined ? 0 : ev.pointerId);
    hideTip();
    if (activePointers.size > 1) { downPoint = null; gestureMulti = true; return; }
    gestureMulti = false;
    downPoint = ev.button === 0 ? { x: ev.clientX, y: ev.clientY, t: Date.now() } : null;
  }
  function onPointerCancel(ev) {
    activePointers.delete(ev.pointerId === undefined ? 0 : ev.pointerId);
    if (!activePointers.size) { gestureMulti = false; downPoint = null; }
  }
  function onPointerUp(ev) {
    activePointers.delete(ev.pointerId === undefined ? 0 : ev.pointerId);
    if (gestureMulti) { if (!activePointers.size) gestureMulti = false; downPoint = null; return; }
    const d = downPoint;
    downPoint = null;
    if (!d || ev.button !== 0) return;
    const touch = ev.pointerType === "touch";
    if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > (touch ? CLICK_MAX_MOVE_TOUCH_PX : CLICK_MAX_MOVE_PX) || Date.now() - d.t > CLICK_MAX_MS) return;
    if (touch && mode === "none" && model) {
      const empty = !pick(ev);
      const now = Date.now();
      if (empty && lastTap && now - lastTap.t <= DOUBLE_TAP_MS && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) <= 40) { lastTap = null; applyView("fit", { animate: true }); return; }
      lastTap = empty ? { t: now, x: ev.clientX, y: ev.clientY } : null;
    }
    onCanvasClick(ev);
  }
  function onPointerMove(ev) {
    if (section.on && !ev.buttons && ev.pointerType !== "touch" && !sectionDrag) {
      const over = overHandle(ev);
      if (over !== handleHover) { handleHover = over; if (over) renderer.domElement.style.cursor = "move"; else updateMeasureCursor(); }
    }
    if (mode === "none" && ev.pointerType !== "touch") scheduleTip(ev); // v101: el nombre de la pieza bajo el puntero
    if ((mode !== "face-to-face" && mode !== "diameter") || !model || ev.buttons) return;
    const now = Date.now();
    if (now - hover.at < hover.interval) return;
    hover.at = now;
    const t0 = performance.now();
    if (mode === "diameter") hoverRim(ev); else hoverFace(ev);
    hover.interval = Math.max(60, Math.min(500, (performance.now() - t0) * 5)); // en piezas pesadas se espacia solo, para no ir a tirones
  }

  /** v94: en ⌀ Diámetro se ilumina el borde circular más cercano al puntero (con su aro y su centro); si no hay, la pared de un círculo. */
  function hoverRim(ev) {
    const rim = findRim(ev);
    const key = rim ? `${rim.faceId}:${rim.loopIndex}` : "";
    if (key) {
      if (key === hover.rimKey) return;
      clearHover();
      hover.rimKey = key;
      hover.faceId = rim.faceId;
      hover.mesh = createFaceHighlight(engine.THREE, model, rim.faceId, COLOR_CIRCLE);
      hover.mesh.material.opacity = 0.35;
      scene.add(hover.mesh);
      hover.ring = makeRing(rim.loop, COLOR_CIRCLE);
      scene.add(hover.ring);
      hover.overlay = addOverlay("cad-viewer-marker cad-viewer-marker--center", circleLabel(rim.loop), rim.loop.center);
      requestRender();
      return;
    }
    if (hover.rimKey) clearHover();
    hoverFace(ev);
  }

  function hoverFace(ev) {
    const hit = pick(ev);
    const id = hit ? faceIdFromIntersection(model, hit) : -1;
    if (id === hover.faceId && !hover.rimKey) return;
    clearHover();
    if (id < 0 || (pending && pending.faceId === id)) return;
    const { circle } = faceInfo(id);
    if (mode === "diameter" && !circle) return; // en Diámetro solo se iluminan las caras que se pueden medir
    hover.faceId = id;
    hover.mesh = createFaceHighlight(engine.THREE, model, id, circle ? COLOR_CIRCLE : COLOR_HOVER);
    hover.mesh.material.opacity = 0.35;
    scene.add(hover.mesh);
    if (circle) hover.overlay = addOverlay("cad-viewer-marker cad-viewer-marker--center", circleLabel(circle), circle.center);
    requestRender();
  }
  function onPointerLeave() {
    hideTip();
    if (hover.mesh) clearHover();
  }

  function bindStage() {
    const c = renderer.domElement;
    c.addEventListener("pointerdown", onPointerDown);
    c.addEventListener("pointerup", onPointerUp);
    c.addEventListener("pointermove", onPointerMove);
    c.addEventListener("pointerleave", onPointerLeave);
    c.addEventListener("pointercancel", onPointerCancel);
    stage.addEventListener("pointerdown", onSectionDown, true); // en captura: la bolita del corte se agarra antes que el giro de la cámara
    stage.addEventListener("pointerdown", onMoveDown, true); // v106: igual con las flechas de «↔ Separar»
    stage.addEventListener("pointerdown", cancelViewAnim, true); // v108: tocar el 3D corta la transición de la vista
    stage.addEventListener("wheel", cancelViewAnim, { capture: true, passive: true });
    c.addEventListener("contextmenu", (e) => e.preventDefault()); // la pulsación larga del dedo no abre el menú del navegador
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(stage);
    }
  }

  // --- v102 · Notas clavadas en el 3D (ligadas al STEP, a la tarea y a quien las escribió) --------------------------------------------
  const notesBtn = toolbar.querySelector('[data-mode="note"]'), notesTab = root.querySelector('[data-tab="notes"]');
  const notesList = q("notes-list"), notesEmpty = q("notes-empty"), notesCount = q("notes-count"), notesResolved = q("notes-resolved");
  const noteEditor = q("note-editor"), noteCard = q("note-card"), noteText = q("note-text");
  let notesKey = null, notesStore = null, notesUnsub = null, notesData = [], notePins = [], noteOpenId = null, noteDraft = null, notesError = null;
  const noteContext = () => ({ taskId: (attachment && attachment.taskId) || "", projectId: (attachment && attachment.projectId) || "" });

  async function startNotes() {
    stopNotes();
    if (!notesKey) return;
    try { notesStore = deps.notesStore || (await import("../data/cad-notes.js")).defaultCadNotesStore(); } catch (e) { return; }
    if (closed || !model) return;
    notesBtn.hidden = false; notesTab.hidden = false;
    notesError = null;
    notesUnsub = notesStore.subscribe(notesKey, (list) => { notesData = list; notesError = null; renderNotes(); }, (err) => { notesError = err; renderNotes(); });
  }
  function stopNotes() {
    if (notesUnsub) { try { notesUnsub(); } catch (e) { /* ya estaba cerrada */ } notesUnsub = null; }
    notePins.forEach((p) => removeOverlay(p.entry)); notePins = [];
    notesData = []; noteOpenId = null; noteDraft = null;
    noteEditor.hidden = true; noteCard.hidden = true;
    notesBtn.hidden = true; notesTab.hidden = true; notesCount.textContent = "";
    notesList.replaceChildren();
  }
  const noteWhen = (n) => { const d = n.createdAt && n.createdAt.seconds ? new Date(n.createdAt.seconds * 1000) : null; return d ? d.toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }) + " " + d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) : "ahora"; };

  /** Pinta los marcadores numerados en el 3D y la lista del panel. Con el modelo explosionado los marcadores se esconden (sus puntos son los de las piezas en su sitio). */
  function renderNotes() {
    notePins.forEach((p) => removeOverlay(p.entry)); notePins = [];
    const showResolved = notesResolved.checked;
    notesList.replaceChildren();
    const open = notesData.filter((n) => !n.resolved).length;
    notesCount.textContent = notesData.length ? ` ${open}` : "";
    notesEmpty.hidden = notesData.length > 0 && !notesError;
    if (notesError) notesEmpty.textContent = "No se pudieron cargar las notas (¿se han publicado las reglas de Firestore de la v102?).";
    notesData.forEach((n, i) => {
      const num = i + 1;
      if (n.resolved && !showResolved) return;
      const li = el(`<li class="cad-notes__item"><button type="button" class="cad-notes__btn"><span class="cad-notes__num"></span><span class="cad-notes__body"><span class="cad-notes__text"></span><span class="cad-notes__meta"></span></span></button></li>`);
      li.classList.toggle("is-resolved", !!n.resolved);
      li.querySelector(".cad-notes__num").textContent = String(num);
      li.querySelector(".cad-notes__text").textContent = n.text;
      li.querySelector(".cad-notes__meta").textContent = `${n.authorName || "Alguien"} · ${noteWhen(n)}${n.partName ? ` · ${n.partName}` : ""}${n.resolved ? " · resuelta" : ""}`;
      li.querySelector("button").addEventListener("click", () => openNote(n.id, true));
      notesList.appendChild(li);
      if (!model || model.exploded || !Array.isArray(n.point)) return;
      const entry = addOverlay(`cad-viewer-pin${n.resolved ? " is-resolved" : ""}${noteOpenId === n.id ? " is-open" : ""}`, String(num), n.point);
      entry.el.title = `${n.authorName || "Alguien"}: ${n.text.slice(0, 80)}`;
      entry.el.addEventListener("click", (e) => { e.stopPropagation(); openNote(n.id, false); });
      notePins.push({ id: n.id, entry });
    });
    if (noteOpenId) openNote(noteOpenId, false, true);
  }

  function openNote(id, go, refresh = false) {
    const n = notesData.find((x) => x.id === id);
    if (!n) { noteCard.hidden = true; noteOpenId = null; return; }
    noteOpenId = id;
    const num = notesData.indexOf(n) + 1;
    const user = notesStore && notesStore.currentUser ? notesStore.currentUser() : null;
    q("note-card-title").textContent = `Nota ${num}${n.resolved ? " · resuelta" : ""}`;
    q("note-card-meta").textContent = `${n.authorName || "Alguien"} · ${noteWhen(n)}${n.partName ? ` · en «${n.partName}»` : ""}${n.resolved && n.resolvedByName ? ` · resuelta por ${n.resolvedByName}` : ""}`;
    q("note-card-text").textContent = n.text;
    q("note-resolve").textContent = n.resolved ? "Reabrir" : "Resolver";
    q("note-delete").hidden = !(user && user.uid === n.authorId);
    noteCard.hidden = false;
    notePins.forEach((p) => p.entry.el.classList.toggle("is-open", p.id === id));
    if (go && Array.isArray(n.point)) goToPoint(n.point);
    void refresh;
  }
  function closeNote() { noteOpenId = null; noteCard.hidden = true; notePins.forEach((p) => p.entry.el.classList.remove("is-open")); }
  function goToPoint(point) {
    const { THREE } = engine;
    const offset = camera.position.clone().sub(controls.target);
    controls.target.set(point[0], point[1], point[2]);
    camera.position.copy(controls.target).add(offset);
    controls.update();
    requestRender();
  }

  /** «📌 Nota»: un clic en la pieza abre el editor para escribir la nota en ese punto. */
  function clickNote(hit) {
    if (!notesKey || !notesStore) return;
    if (!hit) { setHint("Nota: haz clic sobre la pieza, en el punto donde quieres dejarla."); return; }
    if (model.exploded) { setHint("Para poner una nota deja el explosionado a 0 % y las piezas en su sitio (↩ Todas): las notas van a la pieza en su sitio."); return; }
    const node = assembly ? nodeOfHit(hit) : null;
    const point = [hit.point.x, hit.point.y, hit.point.z].map((v) => Math.round(v * 1000) / 1000);
    noteDraft = { point, partName: node ? node.name : "", entry: addOverlay("cad-viewer-pin is-open", "+", point) };
    q("note-where").textContent = node ? `En «${node.name}»` : "En la pieza";
    noteText.value = "";
    noteEditor.hidden = false;
    closeNote();
    noteText.focus();
  }
  function closeEditor() {
    if (noteDraft) { removeOverlay(noteDraft.entry); noteDraft = null; }
    noteEditor.hidden = true;
  }
  async function saveNote() {
    const text = noteText.value.trim();
    if (!noteDraft || !text) { noteText.focus(); return; }
    const user = notesStore.currentUser ? notesStore.currentUser() : null;
    if (!user) { showToast("Inicia sesión para dejar una nota.", "error"); return; }
    const draft = noteDraft;
    q("note-save").disabled = true;
    try {
      await notesStore.add({ fileKey: notesKey, text, point: draft.point, partName: draft.partName, ...noteContext(), authorId: user.uid, authorName: user.name });
      closeEditor();
      setMode("none");
      showToast("Nota guardada.");
    } catch (e) {
      showToast("No se pudo guardar la nota (¿están publicadas las reglas de Firestore de la v102?).", "error");
    } finally { q("note-save").disabled = false; }
  }

  // --- v102 · Masa, peso y centro de gravedad -------------------------------------------------------------------------------------
  const massSelect = q("mass-material"), massDensity = q("mass-density"), massCustomRow = q("mass-custom-row"), massList = q("mass-list"), massScope = q("mass-scope"), massCog = q("mass-cog");
  const MATERIAL_KEY = "chusy_cad_viewer_material";
  let material = (() => { try { const v = JSON.parse(localStorage.getItem(MATERIAL_KEY) || "null"); return v && MASS_MATERIALS.some((m) => m.id === v.id) ? v : { id: "steel", custom: 7.85 }; } catch { return { id: "steel", custom: 7.85 }; } })();
  let cogMarker = null, cogOverlay = null;
  const density = () => materialDensity(material.id, material.custom);
  const shownMeshes = () => { const out = new Set(); builtCadMeshes(model).forEach((m) => { if (!model.hidden.has(m)) out.add(m); }); return out; };

  function syncMaterialUi() {
    [massSelect, q("bom-material")].forEach((sel) => { sel.value = material.id; });
    massCustomRow.hidden = material.id !== "custom";
    massDensity.value = String(material.custom);
  }
  function setMaterial(patch) {
    material = { ...material, ...patch };
    try { localStorage.setItem(MATERIAL_KEY, JSON.stringify(material)); } catch { /* sin almacenamiento */ }
    syncMaterialUi();
    refreshMass();
    if (!bomBox.hidden) renderBom();
  }

  const kgText = (v) => (v === null ? "—" : `${fmtNum(v, v < 1 ? 3 : 2)} kg`);
  function massBlock(title, props, bbox) {
    const d = density();
    const kg = props.volume > 0 && d ? massKg(props.volume, d) : null;
    const rows = [
      ["Peso", kgText(kg)],
      ["Volumen", props.volume > 0 ? `${fmtNum(props.volume / 1000, 2)} cm³` : "—"],
      ["Superficie", props.area > 0 ? `${fmtNum(props.area / 100, 1)} cm²` : "—"],
      ["Centro de gravedad", props.center ? `X ${fmtNum(props.center[0], 1)} · Y ${fmtNum(props.center[1], 1)} · Z ${fmtNum(props.center[2], 1)} mm` : "—"],
    ];
    const wrap = el(`<div class="cad-mass__block"><h4></h4><dl></dl></div>`);
    wrap.querySelector("h4").textContent = title;
    const dl = wrap.querySelector("dl");
    rows.forEach(([k, v]) => { const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; dl.append(dt, dd); });
    void bbox;
    return wrap;
  }

  /** Recalcula el peso, el volumen y el centro de gravedad de lo que se ve (y de la pieza elegida) y, si se pidió, marca el centro de gravedad en el 3D. */
  function refreshMass() {
    if (!model) return;
    const meshes = shownMeshes();
    const total = cadMassOf(model, meshes);
    massList.replaceChildren();
    massList.appendChild(massBlock("Lo que se ve", total));
    if (assembly && assembly.selected) {
      const sel = new Set(assembly.selected.all.filter((m) => meshes.has(m)));
      if (sel.size) massList.appendChild(massBlock(`Pieza elegida: ${assembly.selected.name}`, cadMassOf(model, sel)));
    }
    const unbuilt = assembly ? assembly.tree.root.all.length - builtCadMeshes(model).size : 0;
    const bits = [`${nf(total.used)} de ${nf(meshes.size)} piezas con volumen fiable`];
    if (total.unreliable.length) bits.push(`${nf(total.unreliable.length)} sin volumen fiable (superficies o mallas abiertas): no suman`);
    if (unbuilt > 0) bits.push(`faltan ${nf(unbuilt)} piezas pequeñas sin cargar (vista simplificada): el peso real es algo mayor`);
    if (model.hidden.size) bits.push("las piezas ocultas no cuentan");
    if (!density()) bits.push("escribe una densidad válida");
    massScope.textContent = bits.join(" · ") + ".";
    updateCog(total.center);
  }
  function updateCog(center) {
    if (cogMarker) { scene.remove(cogMarker); disposeObject3D(cogMarker); cogMarker = null; }
    if (cogOverlay) { removeOverlay(cogOverlay); cogOverlay = null; }
    if (!massCog.checked || !center || model.exploded) { requestRender(); return; }
    const { THREE } = engine;
    const r = Math.max(model.bounds.radius * 0.02, 1e-3);
    const m = new THREE.MeshBasicMaterial({ color: 0xc92a2a, depthTest: false });
    cogMarker = new THREE.Group();
    cogMarker.add(new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), m));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 2, r * 0.25, 8, 28), m);
    cogMarker.add(ring);
    cogMarker.position.set(center[0], center[1], center[2]);
    cogMarker.renderOrder = 11; cogMarker.children.forEach((c) => { c.renderOrder = 11; });
    scene.add(cogMarker);
    cogOverlay = addOverlay("cad-viewer-marker cad-viewer-marker--center", "CdG", center);
    requestRender();
  }

  // --- v102 · Lista de piezas (despiece) -----------------------------------------------------------------------------------------------
  const bomBox = q("bom-box"), bomBody = q("bom-body"), bomSummary = q("bom-summary"), bomVisible = q("bom-visible"), bomModeSel = q("bom-mode");
  let bomMode = lsGet("chusy_cad_viewer_bom_mode") === "flat" ? "flat" : "levels";
  bomModeSel.value = bomMode;
  const bomOpenState = new Map(); // clave de fila → desplegada (lo que el usuario abrió o cerró a mano)
  // v106: la ventana se arrastra por su cabecera y se redimensiona por los bordes (recuerda dónde la dejaste; doble clic en la cabecera la devuelve a su sitio)
  // v107: ya no va anclada al recuadro del 3D: es una ventana suelta (position: fixed) que se mueve por toda la pantalla; sale pegada a la derecha del visor, como antes
  bomWin = attachFloatingWindow(bomBox, {
    handle: bomBox.querySelector(".cad-bom__head"), storageKey: "chusy_cad_viewer_bom_rect_v107", defaults: { width: 860 },
    bounds: () => ({ width: window.innerWidth, height: window.innerHeight }),
    defaultRect: () => {
      const r = stage.getBoundingClientRect();
      const home = defaultWindowRect({ width: stage.clientWidth, height: stage.clientHeight }, { width: 860 });
      return { ...home, left: home.left + (r.left || 0), top: home.top + (r.top || 0) };
    },
  });
  /** `getInfo` de la lista: medidas, volumen y fiabilidad de una pieza o de un subconjunto entero (todas sus mallas dibujadas). */
  function bomInfoFn() {
    const mass = cadMassOf(model, new Set(assembly.tree.root.all.filter((m) => builtCadMeshes(model).has(m))));
    return (node) => {
      const ms = node.all.filter((m) => mass.perMesh.has(m));
      if (!ms.length) return null;
      let size, volume = 0, reliable = true;
      if (ms.length === 1) size = mass.perMesh.get(ms[0]).size;
      else { const bb = cadMeshesBounds(model, new Set(ms)); size = bb ? bb.size : [0, 0, 0]; }
      ms.forEach((m) => { const p = mass.perMesh.get(m); volume += p.volume; reliable = reliable && p.reliable; });
      return { size, volume, reliable };
    };
  }
  function currentBom() {
    const opts = { onlyVisible: bomVisible.checked, isHidden: (m) => model.hidden.has(m), density: density() };
    const info = bomInfoFn();
    return bomMode === "flat" ? { mode: "flat", rows: buildBomRows(assembly.tree, info, opts) } : { mode: "levels", rows: buildBomTree(assembly.tree, info, opts) };
  }
  /** El nodo del árbol que representa una fila: la pieza o el subconjunto; si la fila suma varios iguales («Tornillo ×40»), un grupo con todos. */
  function bomRowNode(r) {
    const nodes = r.nodes || [];
    if (nodes.length === 1) return nodes[0];
    return { id: -1, name: `${r.name} ×${nodes.length}`, description: r.description || "", kind: "group", depth: 0, meshes: [], all: nodes.flatMap((n) => n.all), children: [], parent: null };
  }
  function renderBom() {
    if (!assembly || !model) return null;
    const data = currentBom();
    bomBody.replaceChildren();
    const num = (v, d) => (v === null ? "—" : fmtNum(v, d));
    const addRow = (r, pos, { open = null, toggle = null } = {}) => {
      const tr = document.createElement("tr");
      tr.className = `cad-bom__row cad-bom__row--${r.kind || "part"}`;
      if (r.key && r.key === bomSelectedKey) tr.classList.add("is-selected");
      const cell = (text, cls) => { const td = document.createElement("td"); td.textContent = String(text); if (cls) td.className = cls; tr.appendChild(td); return td; };
      cell(pos, "is-pos");
      const nameTd = cell("", "cad-bom__name");
      nameTd.style.paddingLeft = `${8 + (r.level || 0) * 18}px`;
      const caret = document.createElement("button");
      caret.type = "button"; caret.className = "cad-bom__caret";
      if (open !== null) { caret.textContent = open ? "▾" : "▸"; caret.setAttribute("aria-expanded", String(open)); caret.setAttribute("aria-label", `${open ? "Plegar" : "Desplegar"} ${r.name}`); caret.addEventListener("click", (ev) => { ev.stopPropagation(); toggle(); }); }
      else { caret.disabled = true; caret.tabIndex = -1; caret.setAttribute("aria-hidden", "true"); }
      nameTd.append(caret, document.createTextNode(r.name));
      cell(r.description || "", "cad-bom__desc");
      cell(r.qty, "is-num"); cell(fmtNum(r.dims[0], 1), "is-num"); cell(fmtNum(r.dims[1], 1), "is-num"); cell(fmtNum(r.dims[2], 1), "is-num");
      cell(num(r.unitKg, 3), "is-num"); // v106: sin «Vol. cm³» ni «kg total» (la copia y el CSV siguen llevándolos)
      tr.addEventListener("click", () => selectBomRow(r));
      tr.addEventListener("dblclick", () => { const n = bomRowNode(r); if (n && n.all.length) frameMeshes(new Set(n.all)); });
      bomBody.appendChild(tr);
    };
    let summary;
    if (data.mode === "flat") {
      data.rows.forEach((r) => addRow(r, r.n));
      const t = bomTotals(data.rows);
      summary = `${nf(t.lines)} líneas · ${nf(t.pieces)} piezas${t.kg ? ` · ${fmtNum(t.kg, 2)} kg${t.incomplete ? " (sin contar las piezas sin volumen fiable)" : ""}` : ""}`;
    } else {
      const t = bomTreeTotals(data.rows);
      const isOpen = (r) => (bomOpenState.has(r.key) ? bomOpenState.get(r.key) : t.lines <= 250 || r.level < 1);
      flattenBomTree(data.rows, isOpen).forEach((r) => {
        const hasKids = r.children.length > 0;
        addRow(r, r.pos, hasKids ? { open: isOpen(r), toggle: () => { bomOpenState.set(r.key, !isOpen(r)); renderBom(); } } : {});
      });
      summary = `${nf(t.lines)} líneas · ${nf(t.assemblies)} ${t.assemblies === 1 ? "subconjunto" : "subconjuntos"} · ${nf(t.pieces)} piezas${t.kg ? ` · ${fmtNum(t.kg, 2)} kg${t.incomplete ? " (sin contar las piezas sin volumen fiable)" : ""}` : ""}`;
    }
    const unbuilt = assembly.tree.root.all.length - builtCadMeshes(model).size;
    bomSummary.textContent = summary + (unbuilt > 0 ? ` · faltan ${nf(unbuilt)} piezas sin cargar (vista simplificada)` : "");
    return data;
  }
  /** Una fila de la lista elige en el 3D la pieza o el subconjunto (con todas sus piezas); la lista sigue abierta. */
  function selectBomRow(r) {
    if (!assembly) return;
    const node = bomRowNode(r);
    selectNode(assembly.selected === node ? null : node, { reveal: false });
    bomSelectedKey = assembly.selected ? r.key : null;
    renderBom();
  }
  function bomText(sep) {
    const data = currentBom();
    return data.mode === "flat" ? bomToText(data.rows, { sep, withWeight: !!density() }) : bomTreeToText(data.rows, { sep, withWeight: !!density() });
  }
  function openBom() { if (!assembly || !model) return; syncMaterialUi(); bomBox.hidden = false; if (bomWin) bomWin.fit(); renderBom(); }

  // --- v102 · Captura de imagen --------------------------------------------------------------------------------------------------------
  const capMenu = q("capture-menu"), capMsg = q("cap-msg");
  const createCaptureCanvas = deps.createCanvas || (() => document.createElement("canvas"));
  /** La imagen de lo que se ve (3D + cotas, marcadores y notas) con un pie con el nombre de la pieza y la fecha. */
  async function captureBlob() {
    if (!renderer || !model) throw new Error("No hay nada que capturar todavía.");
    renderFrame(); // dibujo fresco: la copia al canvas 2D tiene que hacerse en este mismo instante
    const rect = stage.getBoundingClientRect();
    const ratio = renderer.domElement.width / Math.max(1, stage.clientWidth || rect.width || 1);
    const labels = overlays.filter((o) => o.el.style.display !== "none").map((o) => {
      const b = o.el.getBoundingClientRect();
      const lines = o.el.children.length ? [...o.el.children].map((c) => c.textContent) : [o.el.textContent];
      return { x: b.left - rect.left + b.width / 2, y: b.top - rect.top + b.height / 2, lines, kind: o.el.classList.contains("cad-viewer-pin") ? "pin" : "label" };
    });
    const stamp = new Date();
    const caption = `${sourceName} · ${stamp.toLocaleDateString("es-ES")} ${stamp.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}`;
    const canvas = composeCapture(renderer.domElement, { labels, ratio, caption, createCanvas: createCaptureCanvas });
    return { blob: await canvasToBlob(canvas), name: captureFileName(sourceName, stamp) };
  }
  const capSay = (t, bad = false) => { capMsg.textContent = t; capMsg.classList.toggle("is-error", bad); };
  async function runCapture(kind) {
    capSay("Creando la imagen…");
    try {
      const { blob, name } = await captureBlob();
      if (kind === "copy") { await copyImageToClipboard(blob); capSay("Imagen copiada: pégala (Ctrl+V) en un comentario, un correo o un documento."); }
      else if (kind === "download") { downloadBlob(blob, name); capSay(`Descargada como ${name}.`); }
      else if (kind === "attach" && onAttachImage) { onAttachImage(new File([blob], name, { type: "image/png" })); capSay("Adjuntada a la tarea."); }
    } catch (e) { capSay((e && e.message) || "No se pudo crear la imagen.", true); }
  }
  function toggleCapture(force) {
    const open = force === undefined ? capMenu.hidden : force;
    capMenu.hidden = !open;
    q("capture").setAttribute("aria-pressed", String(open));
    if (open) capSay("");
  }

  // --- v102 · Buscar una pieza dentro del 3D y atajos de teclado ------------------------------------------------------------------------
  const finderBox = q("finder"), finderInput = q("finder-input"), finderList = q("finder-list");
  let finderHits = [], finderIdx = 0;
  function openFinder() {
    if (!assembly) { setHint("Buscar una pieza solo sirve en un ensamblaje (esta pieza no tiene varias)."); return; }
    finderBox.hidden = false;
    finderInput.value = "";
    renderFinder();
    finderInput.focus();
  }
  function closeFinder() { finderBox.hidden = true; finderList.replaceChildren(); }
  function renderFinder() {
    finderHits = findAssemblyNodes(assembly.tree, finderInput.value, 10);
    finderIdx = Math.min(finderIdx, Math.max(0, finderHits.length - 1));
    finderList.replaceChildren();
    finderHits.forEach((n, i) => {
      const li = el(`<li role="option" class="cad-finder__item"><span class="cad-finder__name"></span><span class="cad-finder__kind"></span></li>`);
      li.querySelector(".cad-finder__name").textContent = n.name;
      li.querySelector(".cad-finder__kind").textContent = n.kind === "part" ? "pieza" : n.kind === "group" ? "grupo" : "conjunto";
      li.classList.toggle("is-active", i === finderIdx);
      li.setAttribute("aria-selected", String(i === finderIdx));
      li.addEventListener("mousedown", (e) => { e.preventDefault(); chooseFinder(i); });
      finderList.appendChild(li);
    });
    if (finderInput.value.trim() && !finderHits.length) finderList.appendChild(el(`<li class="cad-finder__empty">Ninguna pieza coincide.</li>`));
  }
  /** Elige la pieza, la resalta y acerca la cámara a ella (en perspectiva u ortográfica). */
  function chooseFinder(i) {
    const node = finderHits[i];
    if (!node) return;
    closeFinder();
    if (node.all.every((m) => model.hidden.has(m))) commitState(hideToggled(node, curState(), builtCadMeshes(model))); // estaba oculta: se muestra
    selectNode(node);
    frameMeshes(new Set(node.all));
  }
  function frameMeshes(meshSet) {
    const bb = cadMeshesBounds(model, meshSet);
    if (!bb) return;
    const { THREE } = engine;
    const c = new THREE.Vector3(...bb.min.map((v, i) => (v + bb.max[i]) / 2));
    const radius = Math.max(Math.hypot(...bb.size) / 2, 1e-3);
    const dir = camera.position.clone().sub(controls.target).normalize();
    controls.target.copy(c);
    if (camera.isOrthographicCamera) {
      camera.zoom = Math.min(1e4, Math.max(1e-3, ((camera.top - camera.bottom) / 2 / (radius * 1.25)) * 1));
      camera.position.copy(c).addScaledVector(dir, Math.max(radius * 4, camera.near * 2));
    } else camera.position.copy(c).addScaledVector(dir, computeFitDistance(radius, camera.fov, camera.aspect));
    camera.updateProjectionMatrix();
    controls.update();
    requestRender();
  }
  finderInput.addEventListener("input", () => { finderIdx = 0; renderFinder(); });
  finderInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { finderIdx = Math.min(finderHits.length - 1, finderIdx + 1); renderFinder(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { finderIdx = Math.max(0, finderIdx - 1); renderFinder(); e.preventDefault(); }
    else if (e.key === "Enter") { chooseFinder(finderIdx); e.preventDefault(); }
    else if (e.key === "Escape") { closeFinder(); e.stopPropagation(); e.preventDefault(); }
  });
  finderInput.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== finderInput) closeFinder(); }, 120));

  const helpBox = q("help-box");
  // v106: en una tablet el botón enseña los GESTOS con los dedos (en un ordenador, los atajos de teclado); sigue lo último que se usó (dedo o ratón) y el enlace de abajo cambia a mano
  let helpPointer = null, helpOverride = null;
  const helpMode = () => helpOverride || (prefersGestureHelp({ coarse: isCoarsePointer(), lastPointerType: helpPointer }) ? "gestures" : "keys");
  function buildHelp() {
    const mode = helpMode(), gestures = mode === "gestures";
    const groups = new Map();
    (gestures ? GESTURES : SHORTCUTS).forEach((s) => { if (!groups.has(s.group)) groups.set(s.group, []); groups.get(s.group).push(s); });
    q("help-body").replaceChildren(...[...groups].map(([g, list]) => {
      const sec = el(`<section><h4></h4><dl></dl></section>`);
      sec.querySelector("h4").textContent = g;
      const dl = sec.querySelector("dl");
      list.forEach((s) => {
        const dt = document.createElement("dt"); const kbd = document.createElement("kbd"); kbd.textContent = gestures ? s.icon : s.keys; dt.appendChild(kbd);
        const dd = document.createElement("dd");
        if (gestures) { const b = document.createElement("strong"); b.textContent = s.gesture; dd.append(b, document.createTextNode(` — ${s.label}`)); } else dd.textContent = s.label;
        dl.append(dt, dd);
      });
      return sec;
    }));
    q("help-title").textContent = gestures ? "✋ Gestos con los dedos" : "⌨ Atajos de teclado";
    helpBox.setAttribute("aria-label", gestures ? "Gestos con los dedos" : "Atajos de teclado");
    const btn = q("help");
    btn.textContent = gestures ? "✋ Gestos" : "⌨ Atajos";
    btn.setAttribute("aria-label", gestures ? "Gestos con los dedos" : "Atajos de teclado");
    btn.title = gestures ? "Los gestos con los dedos que puedes hacer en el visor" : "Atajos de teclado (?)";
    q("help-swap").textContent = gestures ? "⌨ Ver los atajos de teclado" : "✋ Ver los gestos con los dedos";
  }
  buildHelp();
  root.addEventListener("pointerdown", (ev) => { const t = ev.pointerType; if (t && t !== helpPointer) { helpPointer = t; helpOverride = null; buildHelp(); } }, true);
  q("help-swap").addEventListener("click", () => { helpOverride = helpMode() === "gestures" ? "keys" : "gestures"; buildHelp(); });
  const toggleHelp = (force) => { helpBox.hidden = force === undefined ? !helpBox.hidden : !force; };

  /** Ejecuta la acción de un atajo (o de un botón equivalente). */
  function runAction(action) {
    if (!model) return;
    const clickIf = (name) => { const b = q(name); if (b && !b.hidden) click_(b); };
    if (action.startsWith("view:")) { applyView(action.slice(5), { animate: true }); return; }
    switch (action) {
      case "fit": applyView("fit", { animate: true }); break;
      case "projection": q("projection").click(); break;
      case "edges": case "wireframe": { const t = toolbar.querySelector(`[data-toggle="${action}"]`); if (t) t.click(); break; }
      case "section": q("section-toggle").click(); break;
      case "capture": toggleCapture(); break;
      case "find": openFinder(); break;
      case "hide-selected": q("sel-hide").click(); break;
      case "ghost-selected": q("sel-ghost").click(); break;
      case "solo-selected": q("sel-solo").click(); break;
      case "up-selected": { const b = q("sel-up"); if (b && !b.hidden) b.click(); break; }
      case "show-all": showAllHidden(); break;
      case "undo": undoState(); break;
      case "measure": { const b = toolbar.querySelector('[data-mode="point-to-point"]'); if (b) b.click(); break; }
      case "note": { const b = toolbar.querySelector('[data-mode="note"]'); if (b) b.click(); break; }
      case "bom": clickIf("bom"); break;
      case "move-selected": toggleMove(); break;
      case "help": toggleHelp(); break;
      default: break;
    }
  }
  const click_ = (b) => b.click();

  // --- v102 · Oclusión ambiental opcional ----------------------------------------------------------------------------------------------
  let aoPass = null, aoBroken = false;
  const aoSlider = q("ao-intensity"), aoLabel = q("ao-label");
  aoSlider.value = String(Math.round(aoIntensityStored * 100));
  /** Esconde (o devuelve) lo que no debe escribir profundidad en el pase de AO: tapas, plano de corte, resaltados, marcadores y las líneas. */
  const aoHidden = [];
  function hideForDepth(on) {
    if (on) {
      scene.children.forEach((c) => { if (c !== modelGroupRef() && c.visible && !c.isCamera && !c.isLight) { aoHidden.push(c); c.visible = false; } });
      model.parts.forEach((p) => { [p.edges, p.capBack, p.capFront].forEach((o) => { if (o && o.visible) { aoHidden.push(o); o.visible = false; } }); });
    } else { aoHidden.splice(0).forEach((o) => { o.visible = true; }); }
  }
  const modelGroupRef = () => (model ? model.group : null);
  function updateAo() {
    if (!renderer) return;
    aoLabel.hidden = !toggles.ao;
    try { localStorage.setItem("chusy_cad_viewer_ao", toggles.ao ? "1" : "0"); } catch { /* sin almacenamiento */ }
    if (toggles.ao && !aoPass && !aoBroken) {
      aoPass = createAoPass(engine.THREE);
      aoPass.setSize(renderer.domElement.width, renderer.domElement.height);
      // si el navegador no compilara el shader, se apaga el sombreado y se sigue con el dibujo normal
      if (renderer.debug) renderer.debug.onShaderError = (gl, program, vs, fs) => { void gl; void program; void vs; void fs; aoBroken = true; toggles.ao = false; applyToggles(); setHint("El sombreado (AO) no funciona en este navegador: se ha desactivado."); };
    }
    requestRender();
  }
  /** Un dibujo: normal, o con oclusión ambiental si está activada. */
  function renderFrame() {
    if (toggles.ao && aoPass && model) {
      const size = renderer.getDrawingBufferSize ? renderer.getDrawingBufferSize(new engine.THREE.Vector2()) : { x: renderer.domElement.width, y: renderer.domElement.height };
      if (aoPass.target.width !== size.x || aoPass.target.height !== size.y) aoPass.setSize(size.x, size.y);
      aoPass.render(renderer, scene, camera, { radiusMm: model.bounds.radius * 0.06, intensity: Number(aoSlider.value) / 100, hideForDepth });
    } else renderer.render(scene, camera);
  }

  // --- v101 · Cubo de vistas (v106: como el de Inventor: cada cara en 9 zonas —centro = cara, bordes = arista, esquinas = diagonal—, arrastrable y con flechas) --------
  const cubeScene = q("cube-scene"), cubeBox = q("cube");
  function isCoarsePointer() { try { return !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches); } catch { return false; } } // (función: la ayuda la usa antes de llegar aquí)
  function buildCube() {
    const size = isCoarsePointer() ? CUBE_SIZE_TOUCH : CUBE_SIZE;
    cubeBox.style.setProperty("--cube", `${size}px`);
    cubeScene.replaceChildren();
    const cells = cubeCells(upAxis);
    cubeFaces(upAxis, size).forEach((f) => {
      const low = f.label.toLowerCase();
      const face = el(`<div class="cad-cube__face" data-cube-view="${f.view}" role="button" tabindex="0" title="Vista ${low}" aria-label="Vista ${low}"></div>`);
      face.style.transform = f.transform;
      cells.filter((c) => c.view === f.view).forEach((c) => {
        const cell = document.createElement("span");
        cell.className = `cad-cube__cell cad-cube__cell--${c.kind}`;
        cell.dataset.cubeKey = c.key;
        cell.dataset.cubeDir = c.dir.join(",");
        cell.title = c.kind === "face" ? `Vista ${low}` : c.kind === "edge" ? `Vista de la arista: ${c.name}` : `Vista diagonal: ${c.name}`;
        if (c.kind === "face") cell.textContent = f.label;
        face.appendChild(cell);
      });
      cubeScene.appendChild(face);
    });
    updateCube();
  }
  /** El cubo gira igual que la cámara (se llama al dibujar). */
  function updateCube() {
    if (!camera) return;
    camera.updateMatrixWorld();
    cubeScene.style.transform = cubeCameraTransform(camera.matrixWorld.clone().invert().elements);
  }
  const cameraAxes = () => { camera.updateMatrixWorld(); const e = camera.matrixWorld.elements; return { right: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]] }; };
  /** Gira la cámara alrededor del punto al que mira (arrastrar el cubo): igual que arrastrar sobre el 3D. */
  function orbitByPixels(dx, dy) {
    if (!model || !controls || !camera) return;
    cancelViewAnim();
    const { THREE } = engine;
    const k = 0.02; // rad/px: arrastrar el ancho del cubo (~64 px) lo gira algo más de 70º
    const off = camera.position.clone().sub(controls.target);
    const dist = off.length() || 1;
    const dir = orbitDirection(off.normalize().toArray(), camera.up.toArray(), -dx * k, dy * k);
    camera.position.copy(controls.target).addScaledVector(new THREE.Vector3(...dir), dist);
    controls.update();
    requestRender();
  }
  /** ▲▼◀▶: pasa a la cara contigua en esa dirección (la cara del modelo que queda más hacia ese lado de la pantalla). */
  function cubeArrow(side) {
    if (!model || !camera) return;
    const ax = cameraAxes();
    applyView(adjacentFaceDirection(ax.right, ax.up, side), { animate: true });
  }
  /** ↺ ↻: gira la vista 90º alrededor de la línea de mirada (la cámara se queda donde está y cambia su «arriba»). */
  function rollView(way) {
    if (!model || !camera) return;
    setViewUp(rolledUp(cameraAxes().right, way));
    requestRender();
  }
  const dirOf = (text) => String(text).split(",").map(Number);
  let cubeHotKey = null;
  function setCubeHot(key) {
    if (key === cubeHotKey) return;
    cubeHotKey = key;
    cubeScene.querySelectorAll(".is-hot").forEach((c) => c.classList.remove("is-hot"));
    if (key) cubeScene.querySelectorAll(`[data-cube-key="${key}"]`).forEach((c) => c.classList.add("is-hot")); // la arista o la esquina se enciende en todas las caras que toca
  }
  function onCubeDown(ev) {
    if (ev.button !== undefined && ev.button !== 0) return;
    const cell = ev.target.closest && ev.target.closest("[data-cube-dir]");
    cubeDrag = { x: ev.clientX, y: ev.clientY, lx: ev.clientX, ly: ev.clientY, moved: false, dir: cell ? cell.dataset.cubeDir : null };
    window.addEventListener("pointermove", onCubeMove);
    window.addEventListener("pointerup", onCubeUp);
    window.addEventListener("pointercancel", onCubeUp);
    ev.preventDefault();
  }
  function onCubeMove(ev) {
    if (!cubeDrag) return;
    if (!cubeDrag.moved && Math.hypot(ev.clientX - cubeDrag.x, ev.clientY - cubeDrag.y) < 5) return;
    cubeDrag.moved = true;
    setCubeHot(null);
    orbitByPixels(ev.clientX - cubeDrag.lx, ev.clientY - cubeDrag.ly);
    cubeDrag.lx = ev.clientX; cubeDrag.ly = ev.clientY;
  }
  function onCubeUp() {
    const d = cubeDrag;
    if (!d) return;
    cubeDrag = null;
    window.removeEventListener("pointermove", onCubeMove);
    window.removeEventListener("pointerup", onCubeUp);
    window.removeEventListener("pointercancel", onCubeUp);
    if (!d.moved && d.dir) applyView(dirOf(d.dir), { animate: true }); // un toque sin arrastrar: va a esa cara, arista o esquina
  }
  cubeScene.addEventListener("pointerdown", onCubeDown);
  cubeScene.addEventListener("pointerover", (ev) => { const c = ev.target.closest && ev.target.closest("[data-cube-key]"); setCubeHot(c && !cubeDrag ? c.dataset.cubeKey : null); });
  cubeScene.addEventListener("pointerleave", () => setCubeHot(null));
  // Sin puntero (teclado, lector de pantalla): el clic (detail 0) elige igual; con ratón o dedo ya lo resolvió pointerup.
  cubeScene.addEventListener("click", (ev) => {
    if (ev.detail > 0) return;
    const cell = ev.target.closest && ev.target.closest("[data-cube-dir]");
    const face = ev.target.closest && ev.target.closest("[data-cube-view]");
    if (cell) applyView(dirOf(cell.dataset.cubeDir), { animate: true }); else if (face) applyView(face.dataset.cubeView, { animate: true });
  });
  cubeScene.addEventListener("keydown", (ev) => {
    const face = ev.target.closest && ev.target.closest("[data-cube-view]");
    if (face && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); ev.stopPropagation(); applyView(face.dataset.cubeView, { animate: true }); }
  });
  cubeBox.querySelectorAll("[data-cube-arrow]").forEach((b) => b.addEventListener("click", () => cubeArrow(b.dataset.cubeArrow)));
  cubeBox.querySelectorAll("[data-cube-roll]").forEach((b) => b.addEventListener("click", () => rollView(b.dataset.cubeRoll)));
  cubeBox.querySelector("[data-cube-home]").addEventListener("click", () => applyView("iso", { animate: true }));

  // --- v101 · Ratón 3D (SpaceMouse) ---------------------------------------------------------------------------------------------------
  const mouseBtn = q("spacemouse"), mouseCfgBtn = q("spacemouse-config"), mousePanel = q("mouse3d");
  const hasHid = typeof navigator !== "undefined" && !!navigator.hid;
  mouseBtn.hidden = !hasHid;
  function refreshMouseUi() {
    const on = !!mouse3d;
    mouseBtn.classList.toggle("is-active", on);
    mouseBtn.setAttribute("aria-pressed", String(on));
    mouseBtn.textContent = on ? "🖲 Ratón 3D ✓" : "🖲 Ratón 3D";
    mouseCfgBtn.hidden = !on;
    if (!on) mousePanel.hidden = true;
  }
  async function connectMouse(request) {
    if (mouse3d || !hasHid) return;
    const conn = await connectSpaceMouse({ request, onStatus: (t) => { setHint(t); if (request) showToast(t); } });
    if (!conn || closed) { if (conn) conn.close(); return; }
    mouse3d = conn;
    mouse3dLast = performance.now();
    try { localStorage.setItem(MOUSE3D_KEY, "1"); } catch { /* sin almacenamiento */ }
    refreshMouseUi();
    setHint("Ratón 3D conectado: empuja y gira la pieza con él. Si algún movimiento va al revés, pulsa ⚙.");
    requestRender();
  }
  function disconnectMouse(forget = true) {
    if (!mouse3d) return;
    const conn = mouse3d;
    mouse3d = null;
    conn.close();
    if (forget) { try { localStorage.removeItem(MOUSE3D_KEY); } catch { /* sin almacenamiento */ } }
    refreshMouseUi();
  }
  /** En cada fotograma: lo que el ratón 3D mueve ahora (si está conectado). Devuelve `true` si la cámara se movió. */
  function pollMouse3d(now) {
    if (!mouse3d || mouse3d.closed || !camera || !controls) return false;
    const dt = (now - mouse3dLast) / 1000;
    mouse3dLast = now;
    const motion = spaceMouseMotion(mouse3d.state, readInvert());
    if (!motion) return false;
    const { THREE } = engine;
    const up = new THREE.Vector3(...cadUpVector(upAxis));
    return navigateWithSpaceMouse(THREE, camera, controls.target, motion, dt, up);
  }

  // --- v100 · Color: gris, colores del STEP o cada pieza de un color -------------------------------------------------------------
  const colorSelect = q("color-mode");
  /** Aplica el modo de color (lo elegido, o el que mejor va con el modelo) y deja el selector al día: las opciones que este modelo no permite salen apagadas con el motivo. */
  function applyColor() {
    if (!model) return;
    const pieces = builtCadMeshes(model).size;
    const r = resolveColorMode(colorPref, { hasColors: model.hasColors, pieces });
    applyCadColorMode(model, r.mode);
    colorSelect.querySelectorAll("option").forEach((o) => {
      o.disabled = !r.available[o.value];
      o.textContent = CAD_COLOR_LABELS[o.value] + (r.available[o.value] ? "" : o.value === "real" ? " (este STEP no trae color)" : " (solo hay una pieza)");
    });
    colorSelect.value = r.mode;
    requestRender();
  }

  // --- v98 · Pestañas del panel ---------------------------------------------------------------------------------------------------
  function showTab(name) {
    root.querySelectorAll("[data-tab]").forEach((b) => {
      const on = b.dataset.tab === name && !b.hidden;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
    });
    root.querySelectorAll("[data-pane]").forEach((p) => { p.hidden = p.dataset.pane !== name; });
    panel.classList.toggle("cad-viewer-panel--parts", name === "parts");
    if (name === "mass" && model) refreshMass();
  }

  // --- v98 · Sección: un plano de corte para ver por dentro ---------------------------------------------------------------------------
  function refreshSectionUi() {
    sectionBox.hidden = !section.on;
    q("section-toggle").classList.toggle("is-active", section.on);
    q("section-toggle").setAttribute("aria-pressed", String(section.on));
    refreshToolbarTabs();
    sectionBox.querySelectorAll("[data-axis]").forEach((b) => {
      const on = !section.vector && b.dataset.axis === section.axis;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-pressed", String(on));
      b.textContent = b.dataset.axis.toUpperCase() + (b.dataset.axis === upAxis ? " ↑" : ""); // ↑ = el eje vertical elegido arriba
      b.title = b.dataset.axis === upAxis ? "Eje vertical: corte horizontal" : "Corte perpendicular a este eje";
    });
    sectionSlider.value = String(Math.round(section.t * 1000));
    const capBtn = q("section-cap");
    capBtn.classList.toggle("is-active", section.cap);
    capBtn.setAttribute("aria-pressed", String(section.cap));
    q("section-face").classList.toggle("is-active", mode === "section-face");
    const planeBtn = q("section-plane");
    planeBtn.classList.toggle("is-active", section.showPlane);
    planeBtn.setAttribute("aria-pressed", String(section.showPlane));
    sectionReadout.textContent = sectionPlane ? formatSectionPosition(sectionPlane) : "";
  }

  /** Recoloca (o quita) el plano de corte de Three.js según `section`. Con sección activa se ve el interior (naranja) y lo cortado no se puede elegir. */
  function applySection() {
    if (!model || !renderer) return;
    const { THREE } = engine;
    if (!section.on) {
      sectionPlane = null;
      renderer.clippingPlanes = [];
      if (sectionShading) sectionShading.uniforms.uSectionOn.value = 0;
      if (sectionHelper) { disposeObject3D(sectionHelper); sectionHelper = null; sectionHandle = null; }
      setCadSectionCaps(model, false);
    } else {
      sectionPlane = computeSectionPlane(model.bounds, section);
      renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(...sectionPlane.normal), sectionPlane.constant)];
      if (sectionShading) sectionShading.uniforms.uSectionOn.value = 1;
      if (!!model.capsOn !== section.cap) setCadSectionCaps(model, section.cap);
      updateSectionHelper();
    }
    clearHover();
    refreshSectionUi();
    requestRender();
  }

  /**
   * Lo que se dibuja del corte (v101): el cuadro translúcido con marco («▦ Plano»), la TAPA de color (el cuadro se pinta solo donde el stencil de las piezas cortadas
   * dice que hay material; ver setCadSectionCaps) y la bolita naranja para arrastrar el plano. Todo va un pelo hacia el lado que se ve para que el propio plano de
   * corte no lo recorte.
   */
  function updateSectionHelper() {
    if (sectionHelper) { disposeObject3D(sectionHelper); sectionHelper = null; sectionHandle = null; }
    if (!sectionPlane) return;
    const { THREE } = engine;
    const b = model.bounds;
    const quad = sectionQuad(b, sectionPlane, b.radius * 0.003);
    const helper = new THREE.Group();
    helper.userData.sectionHelper = true;
    const sheet = new THREE.Group(); // el cuadro: base (u·ancho, v·alto, normal) y centro
    const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
    sheet.matrixAutoUpdate = false;
    sheet.matrix.makeBasis(V(quad.u).multiplyScalar(quad.width), V(quad.v).multiplyScalar(quad.height), V(quad.normal));
    sheet.matrix.setPosition(V(quad.center));
    sheet.matrixWorldNeedsUpdate = true;
    const geometry = new THREE.PlaneGeometry(1, 1);
    if (section.cap) {
      const capMat = new THREE.MeshBasicMaterial({
        color: SECTION_CAP_COLOR, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
      });
      const cap = new THREE.Mesh(geometry, capMat);
      cap.renderOrder = 2;
      cap.userData.isCap = true;
      cap.onAfterRender = (r) => r.clearStencil(); // la cuenta del stencil se pone a cero para el siguiente dibujo
      sheet.add(cap);
    }
    if (section.showPlane) {
      const glass = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: COLOR_LINE, transparent: true, opacity: section.cap ? 0.06 : 0.1, side: THREE.DoubleSide, depthWrite: false }));
      glass.renderOrder = 4;
      const frame = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: COLOR_LINE }));
      sheet.add(glass, frame);
    }
    helper.add(sheet);
    // la bolita para arrastrar: una esfera con dos conos a lo largo de la normal y una esfera invisible más grande para acertar con el dedo
    const r = Math.max(b.radius * 0.03, 1e-3);
    const handle = new THREE.Group();
    handle.userData.sectionHandle = true;
    const mat = new THREE.MeshBasicMaterial({ color: COLOR_LINE, depthTest: false });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mat);
    const nrm = V(quad.normal);
    for (const sgn of [1, -1]) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.7, r * 1.8, 14), mat);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nrm.clone().multiplyScalar(sgn));
      cone.position.copy(nrm).multiplyScalar(sgn * r * 1.9);
      handle.add(cone);
    }
    const hitArea = new THREE.Mesh(new THREE.SphereGeometry(r * 2.6, 8, 6), new THREE.MeshBasicMaterial({ visible: false })); // (Raycaster no mira `visible`: sirve para acertar)
    handle.add(ball, hitArea);
    handle.renderOrder = 12;
    handle.children.forEach((c) => { c.renderOrder = 12; });
    handle.position.copy(V(quad.center));
    helper.add(handle);
    sectionHandle = handle;
    sectionDrag && (sectionDrag.center = quad.center);
    sectionHelper = helper;
    scene.add(helper);
  }

  // --- v101 · arrastrar el plano de corte ---------------------------------------------------------------------------------------------
  const pointerNdc = (ev) => { const rect = renderer.domElement.getBoundingClientRect(); return { x: ((ev.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1, y: -((ev.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1 }; };
  const overHandle = (ev) => {
    if (!section.on || !sectionHandle || !camera || !raycaster) return false;
    raycaster.setFromCamera(pointerNdc(ev), camera);
    return raycaster.intersectObject(sectionHandle, true).length > 0;
  };
  /** El punto de la recta del plano (su normal por su centro) más cercano al puntero: lo que se arrastra es la diferencia entre este valor y el del primer instante. */
  const dragParam = (ev) => {
    raycaster.setFromCamera(pointerNdc(ev), camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    return closestParamOnAxis([o.x, o.y, o.z], [d.x, d.y, d.z], sectionDrag.center, sectionDrag.axis);
  };
  function onSectionDown(ev) {
    if (ev.button !== 0 || !overHandle(ev)) return;
    ev.stopPropagation(); // (en captura: el giro de la cámara y los clics de medida no se enteran)
    ev.preventDefault();
    sectionDrag = { center: sectionHelper ? sectionPlaneCenter() : [0, 0, 0], axis: sectionPlane.vector.slice(), pos0: sectionPlane.position, s0: 0, pointerId: ev.pointerId };
    sectionDrag.s0 = dragParam(ev) || 0;
    if (controls) controls.enabled = false;
    renderer.domElement.style.cursor = "grabbing";
    try { renderer.domElement.setPointerCapture(ev.pointerId); } catch (e) { /* sin captura: el movimiento sigue por window */ }
    window.addEventListener("pointermove", onSectionMove);
    window.addEventListener("pointerup", onSectionUp);
    window.addEventListener("pointercancel", onSectionUp);
  }
  const sectionPlaneCenter = () => { const c = sectionHandle.position; return [c.x, c.y, c.z]; };
  function onSectionMove(ev) {
    if (!sectionDrag || !section.on) return;
    const s = dragParam(ev);
    if (s === null) return;
    const span = sectionPlane.max - sectionPlane.min;
    if (span <= 1e-9) return;
    const pos = sectionDrag.pos0 + (s - sectionDrag.s0);
    section.t = Math.min(1, Math.max(0, (pos - sectionPlane.min) / span));
    applySection();
  }
  function onSectionUp() {
    if (!sectionDrag) return;
    sectionDrag = null;
    if (controls) controls.enabled = true;
    window.removeEventListener("pointermove", onSectionMove);
    window.removeEventListener("pointerup", onSectionUp);
    window.removeEventListener("pointercancel", onSectionUp);
    updateMeasureCursor();
  }

  /** «🎯 Por una cara»: el corte pasa por la cara plana elegida, con la normal de la cara (hacia ti) como eje. */
  function clickSectionFace(hit) {
    if (!hit) { setHint("Corte por una cara: haz clic sobre una cara plana de la pieza."); return; }
    const faceId = faceIdFromIntersection(model, hit);
    const info = faceId >= 0 ? faceInfo(faceId) : null;
    if (!info || !info.face.isPlanar || !hit.face) { setHint("Esa cara no es plana: elige una cara plana para cortar por ella."); return; }
    const { THREE } = engine;
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
    if (n.dot(camera.position.clone().sub(hit.point)) < 0) n.negate(); // la normal hacia quien mira: se quita lo de delante de la cara y se ve lo de detrás
    const point = [hit.point.x, hit.point.y, hit.point.z];
    section.vector = n.toArray();
    section.t = sectionTForPoint(model.bounds, section.vector, point);
    section.flip = false;
    section.on = true;
    setMode("none");
    applySection();
    setHint("Corte por la cara elegida. Mueve la barra o arrastra la bolita naranja; «X / Y / Z» vuelve a un corte recto.");
  }

  function setSection(patch) {
    Object.assign(section, patch);
    applySection();
  }

  // --- v98 · Piezas de un ensamblaje -----------------------------------------------------------------------------------------------
  /** Construye el árbol de piezas a partir del `root` del STEP; solo se enseña si hay al menos dos piezas. */
  function setupAssembly(result) {
    assembly = null;
    manualMoves.clear(); closeMove(); // v106: un modelo nuevo no hereda lo separado del anterior
    const tree = buildAssemblyTree(result && result.root, { meshCount: ((result && result.meshes) || []).length, meshNames: ((result && result.meshes) || []).map((m) => m && m.name), info: result && result.info });
    const on = tree.partCount >= 2;
    root.querySelectorAll("[data-assembly]").forEach((b) => { b.hidden = !on; });
    refreshToolbarTabs();
    root.querySelector('[data-tab="parts"]').hidden = !on;
    explodeSlider.value = "0"; explodeReadout.textContent = "0 %";
    ghostSlider.value = String(Math.round(GHOST_OPACITY * 100)); ghostReadout.textContent = `${ghostSlider.value} %`;
    if (!on) { showTab("measures"); return; }
    const expanded = new Set([tree.root.id]);
    if (tree.nodes.length <= 80) tree.nodes.forEach((n) => { if (n.kind === "assembly") expanded.add(n.id); });
    else tree.root.children.forEach((n) => { if (n.kind === "assembly") expanded.add(n.id); });
    const meshNode = new Map();
    tree.nodes.forEach((n) => { n.meshes.forEach((m) => meshNode.set(m, n)); }); // v103: también la geometría propia de un subconjunto
    assembly = { tree, expanded, undo: [], meshNode, selected: null, highlight: null };
    partsSearch.value = "";
    showTab("parts"); // en un ensamblaje lo primero que se quiere es ver sus piezas
    renderPartsTree();
  }

  const curState = () => ({ hidden: model.hidden, ghost: model.ghost });

  /** Cambia lo oculto y lo transparente: guarda el estado anterior para «Deshacer» y repinta el modelo, la selección y el árbol. */
  function commitState(next) {
    if (!model || !assembly) return;
    assembly.undo.push({ hidden: new Set(model.hidden), ghost: new Set(model.ghost) });
    if (assembly.undo.length > 40) assembly.undo.shift();
    setCadMeshStates(model, next);
    afterStateChange();
  }

  function afterStateChange() {
    clearHover();
    hideTip();
    if (assembly && assembly.selected && assembly.selected.all.every((m) => model.hidden.has(m))) assembly.selected = null; // la elegida se ocultó: ya no hay selección
    refreshSelection();
    renderPartsTree();
    refreshMassIfOpen();
    if (!bomBox.hidden) renderBom();
    requestRender();
  }
  const refreshMassIfOpen = () => { const pane = root.querySelector('[data-pane="mass"]'); if ((pane && !pane.hidden) || massCog.checked) refreshMass(); };

  function undoState() {
    if (!model || !assembly || !assembly.undo.length) return;
    setCadMeshStates(model, assembly.undo.pop());
    afterStateChange();
  }

  /** La pieza (hoja del árbol) a la que pertenece un impacto del rayo. */
  function nodeOfHit(hit) {
    const part = model.parts[hit.object.userData.partIndex];
    const leaf = (part && assembly.meshNode.get(cadMeshOfTriangle(part, hit.faceIndex))) || null;
    return leaf && pickLevel === "assembly" ? enclosingAssembly(leaf) || leaf : leaf; // v103: un clic elige la pieza o su subconjunto
  }
  let pickLevel = (() => { try { return localStorage.getItem("chusy_cad_viewer_pick_level") === "assembly" ? "assembly" : "part"; } catch { return "part"; } })();
  let bomSelectedKey = null;

  /** «🖱 Ocultar pieza con clic»: la pieza (hoja del árbol) que está bajo el puntero se oculta. */
  function clickHidePart(hit) {
    if (!assembly) return;
    if (!hit) { setHint("Haz clic sobre una pieza."); return; }
    const node = nodeOfHit(hit);
    if (!node) { setHint("No se pudo saber qué pieza es."); return; }
    commitState(hideToggled(node, curState()));
    setHint(`«${node.name}» oculta. Haz clic en otra pieza, o recupérala en la pestaña «Piezas» (↩ Deshacer).`);
  }

  // --- v101 · Elegir una pieza con un clic (y su nombre al pasar el ratón) ---------------------------------------------------------
  function hideTip() { if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; } tipBox.hidden = true; }
  let tipTimer = null;
  /** Con el ratón quieto un instante sobre una pieza se enseña su nombre (un solo rayo al parar: no se lanza rayos mientras se mueve). */
  function scheduleTip(ev) {
    hideTip();
    if (ev.buttons || !assembly || mode !== "none") return;
    const x = ev.clientX, y = ev.clientY;
    tipTimer = setTimeout(() => {
      tipTimer = null;
      if (!model || !assembly || mode !== "none") return;
      const hit = pick({ clientX: x, clientY: y });
      const node = hit && nodeOfHit(hit);
      if (!node) return;
      const r = stage.getBoundingClientRect();
      tipBox.textContent = node.description ? `${node.name} — ${node.description}` : node.name;
      tipBox.style.left = `${Math.max(4, x - r.left + 14)}px`;
      tipBox.style.top = `${Math.max(4, y - r.top + 16)}px`;
      tipBox.hidden = false;
    }, 170);
  }

  function selectNode(node, { reveal = true } = {}) {
    if (!assembly) return;
    assembly.selected = node || null;
    bomSelectedKey = null;
    if (node && reveal) { for (let p = node.parent; p; p = p.parent) assembly.expanded.add(p.id); if (node.kind === "assembly") assembly.expanded.add(node.id); showTab("parts"); }
    refreshSelection();
    renderPartsTree();
    if (node && reveal) { const row = partsTree.querySelector(`[data-node-id="${node.id}"]`); if (row && row.scrollIntoView) row.scrollIntoView({ block: "nearest" }); }
    requestRender();
  }

  /** Un clic sobre el 3D en modo navegación: elige la pieza (otra vez la misma, o un clic en el vacío, la quita). */
  function selectAt(ev) {
    if (!assembly || !model) return;
    const hit = pick(ev);
    const node = hit && nodeOfHit(hit);
    selectNode(node && node !== assembly.selected ? node : null);
  }

  /** El resaltado azul de la pieza elegida y su ficha (nombre y medidas de su caja). */
  function refreshSelection() { refreshSelectionCore(); syncMove(); }
  function refreshSelectionCore() {
    if (assembly && assembly.highlight) { scene.remove(assembly.highlight); disposeObject3D(assembly.highlight); assembly.highlight = null; }
    const node = assembly && assembly.selected;
    selectionBox.hidden = !node;
    if (!node || !model) { refreshMassIfOpen(); return; }
    const shownMeshes = new Set(node.all.filter((m) => !model.hidden.has(m)));
    assembly.highlight = createCadPartHighlight(engine.THREE, model, shownMeshes, COLOR_SELECTED);
    if (assembly.highlight) scene.add(assembly.highlight);
    const bb = cadMeshesBounds(model, new Set(node.all));
    q("selection-name").textContent = node.name;
    const descEl = q("selection-desc");
    descEl.textContent = node.description || "";
    descEl.hidden = !node.description;
    // v103: de qué subconjuntos cuelga (cada uno se puede elegir) y, si es un subconjunto, qué lleva dentro
    const pathEl = q("selection-path"), anc = nodeAncestors(node);
    pathEl.replaceChildren();
    pathEl.hidden = !anc.length;
    if (anc.length) {
      pathEl.append("Dentro de: ");
      anc.forEach((a, i) => {
        if (i) pathEl.append(" › ");
        const b = document.createElement("button");
        b.type = "button"; b.className = "cad-selection__crumb"; b.textContent = a.name; b.title = `Elegir «${a.name}»${a.description ? ` — ${a.description}` : ""}`;
        b.addEventListener("click", () => selectNode(a, { reveal: true }));
        pathEl.appendChild(b);
      });
    }
    q("sel-up").hidden = !anc.length;
    const countEl = q("selection-count"), cnt = node.kind === "part" ? null : nodeCounts(node);
    countEl.hidden = !cnt || !cnt.parts;
    if (cnt && cnt.parts) countEl.textContent = `Lleva ${nf(cnt.parts)} ${cnt.parts === 1 ? "pieza" : "piezas"}${cnt.assemblies ? ` y ${nf(cnt.assemblies)} ${cnt.assemblies === 1 ? "subconjunto" : "subconjuntos"}` : ""} (se ven en la pestaña «Piezas»).`;
    q("selection-dims").textContent = bb ? `${formatMm(bb.size[0])} × ${formatMm(bb.size[1])} × ${formatMm(bb.size[2])}` : "";
    const g = nodeGhost(node, model.ghost, builtCadMeshes(model));
    q("sel-ghost").textContent = g === "all" ? "Opaca" : "Transparente";
    refreshMassIfOpen();
  }

  const refreshSelectionHighlight = () => { if (assembly && assembly.selected) refreshSelection(); };

  // --- v101 · Explosionar ---------------------------------------------------------------------------------------------------------
  /** Las cachés de caras, círculos y cajas se calcularon con las piezas en su sitio: al moverlas hay que olvidarlas. */
  function invalidateGeometryCaches() {
    faceCache.clear(); quickCache.clear(); faceBoxes = null; boxesDone = 0;
    clearHover();
  }

  function applyExplode() {
    if (!model || !assembly) return;
    const f = explodeFactor(explodeSlider.value);
    explodeReadout.textContent = `${Math.round(f * 100)} %`;
    if ((f > 0 || manualMoves.size) && !model.exploded && (measurements.length || pending)) {
      clearMeasurements();
      setHint("Se quitaron las medidas al explosionar (las posiciones cambian): vuelve a medir con el modelo en su sitio.");
    }
    const groups = assembly.tree.nodes.filter((n) => n.kind === "part").map((n) => ({ meshes: n.meshes }));
    const general = computeExplodeOffsets(groups, cadSourceCenters(model), model.bounds.center, f);
    // v106: lo que se separó a mano (una pieza o un subconjunto) se suma al explosionado general, que puede estar a 0 %
    setCadExplode(model, mergeOffsets(general, [...manualMoves.values()].map((m) => ({ meshes: m.node.all, offset: m.offset }))));
    invalidateGeometryCaches();
    refreshSelectionHighlight();
    if (notesData.length) renderNotes(); // los marcadores se esconden con el modelo explosionado
    updateCog && refreshMassIfOpen();
    requestRender();
  }

  // --- v106 · Separar solo una pieza o un subconjunto (el resto se queda montado) ------------------------------------------------------------
  // Se suma al explosionado general (que puede estar a 0 %): `manualMoves` guarda cuánto se ha separado cada nodo elegido y `applyExplode` lo junta todo.
  const moveBox = q("move"), moveSlider = q("move-slider"), moveReadout = q("move-readout"), moveNameEl = q("move-name"), moveCountEl = q("move-count"), selMoveBtn = q("sel-move");
  const MOVE_FIXED = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  const MOVE_COLORS = { x: 0xe03131, y: 0x2f9e44, z: 0x1c7ed6, out: 0xf08c00 };
  const moveNode = () => (assembly && assembly.selected) || null;
  const moveOffsetOf = (node) => { const m = manualMoves.get(node.id); return m ? m.offset : [0, 0, 0]; };
  /** El centro de la pieza o subconjunto EN SU SITIO (sin explosionar): de ahí sale la dirección «hacia fuera». */
  function nodeRestCenter(node) {
    const cs = cadSourceCenters(model);
    const pts = node.all.map((m) => cs.get(m)).filter(Boolean);
    return pts.length ? [0, 1, 2].map((i) => pts.reduce((a, pt) => a + pt[i], 0) / pts.length) : model.bounds.center.slice();
  }
  const moveAxis = (node, key) => (key === "out" ? radialDirection(nodeRestCenter(node), model.bounds.center, cadUpVector(upAxis)) : MOVE_FIXED[key]);
  function setMoveOffset(node, offset) {
    if (offset.some((v) => Math.abs(v) > 1e-9)) manualMoves.set(node.id, { node, offset }); else manualMoves.delete(node.id);
    applyExplode();
  }
  function syncMoveUi(node) {
    const range = moveRange(model.bounds.radius);
    const t = componentAlong(moveOffsetOf(node), moveAxis(node, moveAxisMode));
    moveSlider.value = String(Math.max(-100, Math.min(100, Math.round((t / range) * 100))));
    moveReadout.textContent = `${fmtNum(t, 1)} mm ${moveAxisMode === "out" ? "hacia fuera" : `a lo largo del eje ${moveAxisMode.toUpperCase()}`}`;
    moveBox.querySelectorAll("[data-move-axis]").forEach((b) => { const on = b.dataset.moveAxis === moveAxisMode; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });
    const n = manualMoves.size;
    moveCountEl.textContent = n ? `${n} ${n === 1 ? "pieza o subconjunto separado" : "piezas o subconjuntos separados"}` : "";
  }
  /** Las flechas de colores que se arrastran sobre la pieza: X rojo, Y verde, Z azul y «hacia fuera» naranja. */
  function buildMoveGizmo() {
    const { THREE } = engine;
    const g = new THREE.Group();
    g.renderOrder = 30;
    const r = lastPointerType === "touch" ? 0.22 : 0.14; // el dedo necesita una zona de agarre más gruesa
    Object.keys(MOVE_COLORS).forEach((key) => {
      const arm = new THREE.Group();
      arm.userData.axisKey = key;
      const mat = new THREE.MeshBasicMaterial({ color: MOVE_COLORS[key], depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.78, 8), mat); shaft.position.y = 0.39;
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 14), mat); head.position.y = 0.91;
      const hit = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1.1, 6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false })); hit.position.y = 0.55;
      [shaft, head, hit].forEach((m) => { m.renderOrder = 30; m.userData.axisKey = key; arm.add(m); });
      if (key !== "out") arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...MOVE_FIXED[key]));
      g.add(arm);
    });
    return g;
  }
  /** Mantiene las flechas con el mismo tamaño en pantalla, vayas cerca o lejos. */
  function updateMoveGizmo() {
    if (!moveGizmo || !camera || !renderer) return;
    const hPx = renderer.domElement.clientHeight || stage.clientHeight || 600;
    const dist = camera.position.distanceTo(moveGizmo.position);
    moveGizmo.scale.setScalar(Math.max(1e-6, unitsPerPx(dist, hPx) * (lastPointerType === "touch" ? 110 : 90)));
  }
  /** Pone al día el panel y las flechas con la pieza elegida (se llama cada vez que cambia la selección o se mueven las piezas). */
  function syncMove() {
    selMoveBtn.classList.toggle("is-active", moveOn);
    selMoveBtn.setAttribute("aria-pressed", String(moveOn));
    if (!moveOn) return;
    const node = moveNode();
    if (!node || !model || !engine) { closeMove(); return; }
    if (!moveGizmo) { moveGizmo = buildMoveGizmo(); scene.add(moveGizmo); }
    const bb = cadMeshesBounds(model, new Set(node.all));
    if (bb) moveGizmo.position.set(...bb.min.map((v, i) => (v + bb.max[i]) / 2));
    const out = moveGizmo.children.find((c) => c.userData.axisKey === "out");
    if (out) out.quaternion.setFromUnitVectors(new engine.THREE.Vector3(0, 1, 0), new engine.THREE.Vector3(...moveAxis(node, "out")));
    moveNameEl.textContent = node.name;
    syncMoveUi(node);
    updateMoveGizmo();
    requestRender();
  }
  function closeMove() {
    moveOn = false;
    moveBox.hidden = true;
    if (moveGizmo) { if (scene) scene.remove(moveGizmo); disposeObject3D(moveGizmo); moveGizmo = null; }
    selMoveBtn.classList.remove("is-active");
    selMoveBtn.setAttribute("aria-pressed", "false");
    if (!closed && renderer) requestRender();
  }
  function toggleMove(force) {
    const on = force === undefined ? !moveOn : force;
    if (!on) { closeMove(); return; }
    if (!assembly || !model) { setHint("Separar solo sirve en un ensamblaje (esta pieza no tiene varias)."); return; }
    if (!moveNode()) { setHint("Elige primero la pieza o el subconjunto (un clic en el 3D o en la lista) y después pulsa ↔ Separar."); return; }
    moveOn = true;
    moveBox.hidden = false;
    syncMove();
  }
  // arrastrar una flecha: la pieza (o el subconjunto) se mueve a lo largo de ese eje, siguiendo al puntero
  function moveHit(ev) {
    if (!moveOn || !moveGizmo || !camera || !raycaster) return null;
    raycaster.setFromCamera(pointerNdc(ev), camera);
    const hits = raycaster.intersectObject(moveGizmo, true);
    return hits.length ? hits[0].object.userData.axisKey : null;
  }
  const moveParam = (ev) => {
    raycaster.setFromCamera(pointerNdc(ev), camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    return closestParamOnAxis([o.x, o.y, o.z], [d.x, d.y, d.z], moveDrag.origin, moveDrag.axis);
  };
  function onMoveDown(ev) {
    if (ev.button !== 0) return;
    const key = moveHit(ev), node = moveNode();
    if (!key || !node) return;
    ev.stopPropagation(); // (en captura: el giro de la cámara y los clics de medida no se enteran)
    ev.preventDefault();
    moveDrag = { node, axis: moveAxis(node, key), origin: moveGizmo.position.toArray(), offset0: moveOffsetOf(node).slice(), s0: 0 };
    moveDrag.s0 = moveParam(ev) || 0;
    moveAxisMode = key;
    syncMoveUi(node);
    if (controls) controls.enabled = false;
    renderer.domElement.style.cursor = "grabbing";
    try { renderer.domElement.setPointerCapture(ev.pointerId); } catch (e) { /* sin captura: el movimiento sigue por window */ }
    window.addEventListener("pointermove", onMoveDragMove);
    window.addEventListener("pointerup", onMoveUp);
    window.addEventListener("pointercancel", onMoveUp);
  }
  function onMoveDragMove(ev) {
    if (!moveDrag) return;
    const s = moveParam(ev);
    if (s === null) return;
    const t0 = componentAlong(moveDrag.offset0, moveDrag.axis);
    setMoveOffset(moveDrag.node, offsetAlongAxis(moveDrag.offset0, moveDrag.axis, t0 + (s - moveDrag.s0)));
  }
  function onMoveUp() {
    if (!moveDrag) return;
    moveDrag = null;
    if (controls) controls.enabled = true;
    window.removeEventListener("pointermove", onMoveDragMove);
    window.removeEventListener("pointerup", onMoveUp);
    window.removeEventListener("pointercancel", onMoveUp);
    updateMeasureCursor();
  }
  moveBox.querySelectorAll("[data-move-axis]").forEach((b) => b.addEventListener("click", () => { moveAxisMode = b.dataset.moveAxis; const n = moveNode(); if (n && model) syncMoveUi(n); }));
  moveSlider.addEventListener("input", () => {
    const n = moveNode();
    if (!n || !model) return;
    setMoveOffset(n, offsetAlongAxis(moveOffsetOf(n), moveAxis(n, moveAxisMode), (Number(moveSlider.value) / 100) * moveRange(model.bounds.radius)));
  });
  q("move-close").addEventListener("click", () => closeMove());
  q("move-reset-one").addEventListener("click", () => { const n = moveNode(); if (n && manualMoves.has(n.id)) { manualMoves.delete(n.id); applyExplode(); } });
  q("move-reset-all").addEventListener("click", () => { if (manualMoves.size) { manualMoves.clear(); applyExplode(); } });
  selMoveBtn.addEventListener("click", () => toggleMove());

  function renderPartsTree() {
    if (!assembly || !model) return;
    const { tree, expanded } = assembly;
    const built = builtCadMeshes(model);
    const hidden = model.hidden;
    const filter = filterAssemblyNodes(tree, partsSearch.value);
    const rows = [];
    const walk = (n) => {
      if (filter && !filter.has(n.id)) return;
      rows.push(n);
      if ((filter || expanded.has(n.id)) && n.children.length) n.children.forEach(walk);
    };
    walk(tree.root);
    const shown = rows.slice(0, PARTS_MAX_ROWS);
    const frag = document.createDocumentFragment();
    shown.forEach((n) => {
      const state = nodeVisibility(n, hidden, built);
      const ghostState = nodeGhost(n, model.ghost, built);
      const hasKids = n.children.length > 0;
      const open = hasKids && (filter || expanded.has(n.id));
      const li = el(`<li class="cad-part cad-part--${n.kind}" role="treeitem" data-state="${state}" data-ghost="${ghostState}" data-node-id="${n.id}"><button type="button" class="cad-part__caret" tabindex="-1" aria-label="Desplegar o plegar"></button><button type="button" class="cad-part__eye"></button><button type="button" class="cad-part__ghost" title="Transparente (otra vez: opaca)" aria-label="Poner transparente">◌</button><span class="cad-part__name"></span><button type="button" class="cad-part__solo" title="Ver solo esto (otra vez: ver todo)" aria-label="Ver solo esto">◎</button></li>`);
      li.style.setProperty("--depth", String(Math.min(n.depth, 8)));
      if (assembly.selected === n) li.classList.add("is-selected");
      if (hasKids) li.setAttribute("aria-expanded", String(!!open));
      const caret = li.querySelector(".cad-part__caret");
      caret.textContent = hasKids ? (open ? "▾" : "▸") : "";
      caret.disabled = !hasKids;
      const eye = li.querySelector(".cad-part__eye");
      eye.textContent = state === "all" ? "👁" : state === "none" ? "⊘" : "◐";
      eye.title = state === "none" ? "Mostrar" : "Ocultar";
      eye.setAttribute("aria-label", `${state === "none" ? "Mostrar" : "Ocultar"} ${n.name}`);
      eye.setAttribute("aria-pressed", String(state !== "none"));
      const ghostBtn = li.querySelector(".cad-part__ghost");
      ghostBtn.setAttribute("aria-pressed", String(ghostState === "all"));
      ghostBtn.setAttribute("aria-label", `${ghostState === "all" ? "Poner opaca" : "Poner transparente"} ${n.name}`);
      const name = li.querySelector(".cad-part__name");
      name.textContent = n.name;
      if (n.kind !== "part") { const c = document.createElement("span"); c.className = "cad-part__count"; c.textContent = ` (${nf(n.all.filter((m) => built.has(m)).length)})`; name.appendChild(c); }
      if (n.description) { const d = document.createElement("span"); d.className = "cad-part__desc"; d.textContent = n.description; name.appendChild(d); name.title = `${n.name} — ${n.description}`; } // v103
      const toggleOpen = () => { if (!hasKids) return; if (expanded.has(n.id)) expanded.delete(n.id); else expanded.add(n.id); renderPartsTree(); };
      caret.addEventListener("click", toggleOpen);
      name.addEventListener("click", () => { selectNode(assembly.selected === n ? null : n, { reveal: false }); }); // v101: el nombre elige (el triángulo ▸ despliega)
      name.addEventListener("dblclick", toggleOpen);
      eye.addEventListener("click", () => commitState(hideToggled(n, curState(), built)));
      ghostBtn.addEventListener("click", () => commitState(ghostToggled(n, curState(), built)));
      li.querySelector(".cad-part__solo").addEventListener("click", () => {
        const others = soloOthers.value === "hidden" ? "hidden" : "ghost";
        commitState(isIsolated(tree, n, curState(), others) ? { hidden: new Set(), ghost: new Set() } : isolatedState(tree, n, others));
      });
      frag.appendChild(li);
    });
    partsTree.replaceChildren(frag);
    if (rows.length > shown.length) partsTree.appendChild(el(`<li class="cad-parts__more">…y ${nf(rows.length - shown.length)} más: usa el buscador.</li>`));
    if (filter && !rows.length) partsTree.appendChild(el(`<li class="cad-parts__more">Ninguna pieza coincide.</li>`));
    const total = built.size;
    let off = 0, ghosts = 0;
    built.forEach((m) => { if (hidden.has(m)) off++; else if (model.ghost.has(m)) ghosts++; });
    partsSummary.textContent = `${nf(total - off)} de ${nf(total)} piezas a la vista${ghosts ? ` · ${nf(ghosts)} transparentes` : ""}`;
    q("parts-undo").disabled = !assembly.undo.length;
    const unbuilt = tree.root.all.length - total;
    partsUnbuilt.hidden = unbuilt <= 0;
    if (unbuilt > 0) partsUnbuilt.firstElementChild.textContent = `${nf(unbuilt)} piezas pequeñas aún sin cargar (vista simplificada).`;
  }

  function showAllHidden() {
    if (!model || !assembly || (!model.hidden.size && !model.ghost.size)) return;
    commitState({ hidden: new Set(), ghost: new Set() });
  }

  // --- Cierre y liberación -------------------------------------------------
  function disposeScene() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (renderer) {
      const c = renderer.domElement;
      c.removeEventListener("pointerdown", onPointerDown);
      c.removeEventListener("pointerup", onPointerUp);
      c.removeEventListener("pointermove", onPointerMove);
      c.removeEventListener("pointerleave", onPointerLeave);
      c.removeEventListener("pointercancel", onPointerCancel);
    }
    stage.removeEventListener("pointerdown", onSectionDown, true);
    stage.removeEventListener("pointerdown", onMoveDown, true);
    stage.removeEventListener("pointerdown", cancelViewAnim, true);
    stage.removeEventListener("wheel", cancelViewAnim, true);
    cancelViewAnim();
    onSectionUp();
    onMoveUp(); closeMove(); manualMoves.clear();
    onCubeUp(); window.removeEventListener("pointermove", onCubeMove);
    hideTip();
    stopNotes();
    if (aoPass) { aoPass.dispose(); aoPass = null; }
    bomBox.hidden = true; capMenu.hidden = true; helpBox.hidden = true; closeFinder();
    if (cogMarker) { disposeObject3D(cogMarker); cogMarker = null; }
    cogOverlay = null; massCog.checked = false;
    disconnectMouse(false); // (sigue autorizado: se reconecta solo al abrir otro modelo)
    activePointers.clear(); gestureMulti = false; lastTap = null;
    selectionBox.hidden = true;
    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
    measurements.slice().forEach(removeMeasurement);
    if (pending) cancelPending();
    if (hover.mesh) clearHover();
    overlays.slice().forEach(removeOverlay);
    if (controls) { controls.removeEventListener("change", requestRender); controls.dispose(); controls = null; }
    if (sectionHelper) { disposeObject3D(sectionHelper); sectionHelper = null; }
    sectionPlane = null; sectionShading = null; sectionHandle = null; section.on = false; section.flip = false; section.t = 0.5; section.vector = null; section.cap = true;
    if (assembly && assembly.highlight) { disposeObject3D(assembly.highlight); }
    assembly = null;
    partsTree.replaceChildren();
    root.querySelectorAll("[data-assembly]").forEach((b) => { b.hidden = true; });
    root.querySelector('[data-tab="parts"]').hidden = true;
    refreshToolbarTabs();
    showTab("measures");
    refreshSectionUi();
    if (model) { disposeObject3D(model.group); model = null; }
    buildInfo = null;
    faceCache.clear(); quickCache.clear(); // v94: las caras de otra pieza no valen (en la v93 no se vaciaba al cargar otro archivo en el mismo visor)
    faceBoxes = null; boxesDone = 0;
    if (parseAbort) { parseAbort.abort(); parseAbort = null; }
    noticeBox.hidden = true;
    if (gridGroup) { disposeObject3D(gridGroup); gridGroup = null; }
    if (scene) { scene.clear(); scene = null; }
    if (renderer) {
      renderer.dispose();
      if (typeof renderer.forceContextLoss === "function") renderer.forceContextLoss();
      renderer.domElement.remove();
      renderer = null;
    }
    camera = null;
    raycaster = null;
    mode = "none";
    root.querySelectorAll("[data-mode]").forEach((b) => { b.classList.remove("is-active"); b.setAttribute("aria-pressed", "false"); });
    measuresEmpty.hidden = false;
    panel.hidden = true;
    bboxEl.textContent = "";
    setHint("");
    syncUploadButton();
  }
  function syncUploadButton() {
    if (uploadBtn) uploadBtn.hidden = !(localStepFile && model && !localStepUploaded);
  }

  /** Cerrar la página A PROPÓSITO no es un cierre por memoria: se quita la marca (si la pestaña MUERE no llega a ejecutarse). */
  function onPageHide() { if (readingStore) clearReading(readingStore); }
  window.addEventListener("pagehide", onPageHide);

  function close() {
    if (closed) return;
    closed = true;
    if (abort) abort.abort();
    if (conversionJob) { conversionJob.cancel(); conversionJob = null; }
    document.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("resize", resize);
    window.removeEventListener("pagehide", onPageHide);
    finishReading(); // cerrar el visor a propósito (aunque se esté leyendo) tampoco cuenta como cierre por memoria
    disposeScene();
    if (bomWin) { bomWin.dispose(); bomWin = null; } // (solo al cerrar: disposeScene también se llama al cargar otra pieza y la ventana sigue)
    root.remove();
    if (active && active.root === root) active = null;
  }

  function onKeyDown(ev) {
    if (ev.key !== "Escape") {
      // v102 · atajos de teclado (no actúan mientras se escribe en un campo)
      if (!model || isTypingTarget(ev.target) || ev.defaultPrevented) return;
      const action = actionForKey(ev);
      if (!action || action === "escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      runAction(action);
      return;
    }
    ev.stopPropagation();
    ev.preventDefault();
    // Esc va quitando lo último que se abrió: ayuda, lista, captura, buscador, modo de herramienta, selección… y solo si no queda nada, cierra el visor
    if (!noteEditor.hidden) { closeEditor(); return; }
    if (!noteCard.hidden) { closeNote(); return; }
    if (!helpBox.hidden) { toggleHelp(false); return; }
    if (!bomBox.hidden) { bomBox.hidden = true; return; }
    if (!capMenu.hidden) { toggleCapture(false); return; }
    if (!finderBox.hidden) { closeFinder(); return; }
    if (moveOn) { closeMove(); return; }
    if (pending) { cancelPending(); refreshHint(); return; }
    if (mode !== "none") { setMode(mode); return; }
    if (assembly && assembly.selected) { selectNode(null); return; }
    close();
  }

  // --- Interfaz fija -------------------------------------------------------
  q("close").addEventListener("click", close);
  root.addEventListener("mousedown", (e) => { if (e.target === root) close(); });
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("resize", resize);
  toolbar.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => applyView(b.dataset.view, { animate: true })));
  toolbar.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => { toggles[b.dataset.toggle] = !toggles[b.dataset.toggle]; applyToggles(); }));
  toolbar.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  q("clear").addEventListener("click", clearMeasurements);
  // v98 · sección y piezas
  q("section-toggle").addEventListener("click", () => { if (model) setSection({ on: !section.on }); });
  mouseBtn.addEventListener("click", () => { if (mouse3d) disconnectMouse(); else connectMouse(true); });
  mouseCfgBtn.addEventListener("click", () => { mousePanel.hidden = !mousePanel.hidden; });
  (() => { const inv = readInvert(); mousePanel.querySelectorAll("[data-invert]").forEach((c) => { c.checked = !!inv[c.dataset.invert]; c.addEventListener("change", () => { const v = readInvert(); v[c.dataset.invert] = c.checked; writeInvert(v); }); }); })();
  notesResolved.addEventListener("change", renderNotes);
  q("note-cancel").addEventListener("click", () => { closeEditor(); if (mode === "note") setMode("note"); });
  q("note-save").addEventListener("click", saveNote);
  noteText.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveNote(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeEditor(); } });
  q("note-card-close").addEventListener("click", closeNote);
  q("note-go").addEventListener("click", () => { const n = notesData.find((x) => x.id === noteOpenId); if (n && Array.isArray(n.point)) goToPoint(n.point); });
  q("note-resolve").addEventListener("click", async () => {
    const n = notesData.find((x) => x.id === noteOpenId);
    if (!n || !notesStore) return;
    try { await notesStore.setResolved(n.id, !n.resolved, notesStore.currentUser ? notesStore.currentUser() || {} : {}); } catch (e) { showToast("No se pudo cambiar la nota.", "error"); }
  });
  q("note-delete").addEventListener("click", async () => {
    const n = notesData.find((x) => x.id === noteOpenId);
    if (!n || !notesStore || !confirm("¿Borrar esta nota?")) return;
    try { await notesStore.remove(n.id); closeNote(); } catch (e) { showToast("No se pudo borrar la nota.", "error"); }
  });
  aoSlider.addEventListener("input", () => { try { localStorage.setItem("chusy_cad_viewer_ao_intensity", String(Number(aoSlider.value) / 100)); } catch { /* sin almacenamiento */ } requestRender(); });
  syncMaterialUi();
  massSelect.addEventListener("change", () => setMaterial({ id: massSelect.value }));
  q("bom-material").addEventListener("change", () => setMaterial({ id: q("bom-material").value }));
  massDensity.addEventListener("input", () => { const v = Number(massDensity.value); if (Number.isFinite(v) && v > 0) setMaterial({ custom: v }); });
  massCog.addEventListener("change", () => refreshMass());
  q("capture").addEventListener("click", () => toggleCapture());
  q("cap-copy").addEventListener("click", () => runCapture("copy"));
  q("cap-download").addEventListener("click", () => runCapture("download"));
  q("cap-attach").hidden = !onAttachImage;
  q("cap-attach").addEventListener("click", () => runCapture("attach"));
  q("find").addEventListener("click", openFinder);
  q("help").addEventListener("click", () => toggleHelp());
  q("help-close").addEventListener("click", () => toggleHelp(false));
  q("bom").addEventListener("click", openBom);
  q("bom-close").addEventListener("click", () => { bomBox.hidden = true; });
  bomVisible.addEventListener("change", renderBom);
  bomModeSel.addEventListener("change", () => { bomMode = bomModeSel.value === "flat" ? "flat" : "levels"; lsSet("chusy_cad_viewer_bom_mode", bomMode); bomSelectedKey = null; renderBom(); });
  // v103: botones por categorías, elegir pieza o subconjunto con el clic, y subir al subconjunto de la pieza elegida
  tbTabs.forEach((t) => t.addEventListener("click", () => showToolbarTab(t.dataset.tbtab)));
  tbFoldBtn.addEventListener("click", () => setToolbarFolded(!tbFolded));
  refreshToolbarTabs();
  const pickLevelSel = q("pick-level");
  pickLevelSel.value = pickLevel;
  pickLevelSel.addEventListener("change", () => { pickLevel = pickLevelSel.value === "assembly" ? "assembly" : "part"; lsSet("chusy_cad_viewer_pick_level", pickLevel); setHint(pickLevel === "assembly" ? "Ahora un clic elige el subconjunto al que pertenece la pieza." : "Ahora un clic elige la pieza."); });
  q("sel-up").addEventListener("click", () => { const sel = assembly && assembly.selected; const anc = sel ? nodeAncestors(sel) : []; if (anc.length) selectNode(anc[anc.length - 1], { reveal: true }); });
  q("bom-copy").addEventListener("click", async () => {
    const text = bomText("\t");
    try { await navigator.clipboard.writeText(text); showToast("Lista copiada: pégala en Excel."); } catch (e) { showToast("No se pudo copiar: usa «Descargar CSV».", "error"); }
  });
  q("bom-csv").addEventListener("click", () => {
    const blob = new Blob(["\ufeff", bomText(";")], { type: "text/csv;charset=utf-8" });
    downloadBlob(blob, `${sourceName.replace(/\.[^.]+$/, "")}-lista-de-materiales.csv`);
  });
  q("projection").addEventListener("click", () => { if (camera) { const kind = camera.isOrthographicCamera ? "persp" : "ortho"; writeProjection(kind); setProjection(kind); } });
  q("section-close").addEventListener("click", () => setSection({ on: false }));
  sectionBox.querySelectorAll("[data-axis]").forEach((b) => b.addEventListener("click", () => setSection({ axis: b.dataset.axis, vector: null, t: 0.5 })));
  q("section-face").addEventListener("click", () => { if (!model) return; setMode("section-face"); if (mode === "section-face" && !section.on) { section.on = true; applySection(); } refreshSectionUi(); });
  q("section-cap").addEventListener("click", () => setSection({ cap: !section.cap }));
  sectionSlider.addEventListener("input", () => setSection({ t: Number(sectionSlider.value) / 1000 }));
  q("section-flip").addEventListener("click", () => setSection({ flip: !section.flip }));
  q("section-plane").addEventListener("click", () => setSection({ showPlane: !section.showPlane }));
  root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  q("parts-show-all").addEventListener("click", showAllHidden);
  q("show-all-toolbar").addEventListener("click", showAllHidden);
  q("parts-hide-all").addEventListener("click", () => { if (assembly) commitState({ hidden: new Set(assembly.tree.root.all), ghost: new Set() }); });
  q("parts-invert").addEventListener("click", () => {
    if (!assembly) return;
    const next = new Set();
    assembly.tree.root.all.forEach((m) => { if (!model.hidden.has(m)) next.add(m); });
    commitState({ hidden: next, ghost: new Set() });
  });
  q("parts-undo").addEventListener("click", undoState);
  explodeSlider.addEventListener("input", applyExplode);
  ghostSlider.addEventListener("input", () => { if (!model) return; ghostReadout.textContent = `${ghostSlider.value} %`; setCadGhostOpacity(model, Number(ghostSlider.value) / 100); requestRender(); });
  q("sel-hide").addEventListener("click", () => { if (assembly && assembly.selected) commitState(hideToggled(assembly.selected, curState(), builtCadMeshes(model))); });
  q("sel-ghost").addEventListener("click", () => { if (assembly && assembly.selected) commitState(ghostToggled(assembly.selected, curState(), builtCadMeshes(model))); });
  q("sel-solo").addEventListener("click", () => {
    if (!assembly || !assembly.selected) return;
    const others = soloOthers.value === "hidden" ? "hidden" : "ghost";
    commitState(isIsolated(assembly.tree, assembly.selected, curState(), others) ? { hidden: new Set(), ghost: new Set() } : isolatedState(assembly.tree, assembly.selected, others));
  });
  q("sel-close").addEventListener("click", () => selectNode(null));
  partsSearch.addEventListener("input", () => renderPartsTree());
  partsUnbuilt.querySelector("button").addEventListener("click", (e) => showAllParts(e.currentTarget));
  colorSelect.addEventListener("change", () => { colorPref = colorSelect.value; writeColorMode(colorPref); applyColor(); });
  const upSelect = q("up-axis");
  upSelect.value = upAxis;
  upSelect.addEventListener("change", () => {
    upAxis = upSelect.value === "z" ? "z" : "y";
    writeUpAxis(upAxis);
    refreshSectionUi();
    if (!model) return;
    buildGrid();
    createControls();
    applyView("iso");
    buildCube();
  });

  if (onUploadStep) {
    const up = el(`<button type="button" class="btn btn--sm" data-cad="upload-step" hidden>⬆ Subir este .STEP a la tarea</button>`);
    uploadBtn = up;
    up.addEventListener("click", () => {
      if (!localStepFile) return;
      onUploadStep(localStepFile);
      showToast(`«${localStepFile.name}» se añade a la tarea.`);
      up.hidden = true;
    });
    headActions.appendChild(up);
  }
  if (attachment && storage && !file) {
    const dl = el(`<button type="button" class="btn btn--sm btn--ghost">⬇ Descargar</button>`);
    dl.addEventListener("click", async () => {
      const { downloadAttachment } = await import("./file-preview.js");
      downloadAttachment(attachment, storage);
    });
    headActions.appendChild(dl);
  }

  // --- Qué se abre ---------------------------------------------------------
  async function start() {
    if (file) {
      if (!isDirect3dCadFile(file.name)) { showError("Solo se pueden abrir archivos .step o .stp."); return; }
      localStepFile = null;
      notesKey = null; // un STEP local no está en Drive: sin notas
      return loadBuffer(() => file.arrayBuffer(), file.name, file.size, { lastModified: file.lastModified });
    }
    if (!attachment) { showError("No hay ningún archivo que abrir."); return; }
    if (isDirect3dCadFile(attachment.name)) return downloadAndLoad(attachment, null);
    if (isInventorNativeFile(attachment.name)) {
      const companion = findCompanionStepAttachment(attachment, attachmentsPool);
      if (companion) return downloadAndLoad(companion, `Vista 3D asociada a ${attachment.name} · STEP gemelo: ${companion.name}`);
      showNeedStep(attachment);
      return;
    }
    showError("Este tipo de archivo no se puede ver en 3D.");
  }

  const ready = Promise.resolve().then(start);
  active = { root, close };
  return { close, ready, root };
}
