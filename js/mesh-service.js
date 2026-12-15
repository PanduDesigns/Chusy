// ============================================================================
// El servicio de mallas 3D ya conectado a la app (v103): Drive real, localStorage del navegador y la sesión de Firebase. La lógica vive en
// cad-mesh-service.js (sin DOM ni Firebase, para probarla en Node); aquí solo se enchufa. app.js lo arranca al iniciar sesión (`startMeshService`) y lo suelta
// al cerrarla (`stopMeshService`).
// ============================================================================
import { auth } from "./firebase-init.js";
import { driveService, whenDriveConfigReady } from "./drive-service.js";
import { createMeshService } from "./cad-mesh-service.js";
import { isMemoryConstrainedDevice } from "./cad-engine.js";
import { mountMeshProgressChip } from "./components/mesh-progress-chip.js";

let service = null;
let detachUploads = null;
let unmountChip = null;

const safeLocalStorage = () => { try { return window.localStorage; } catch (e) { return null; } };

/** El servicio de la sesión actual (se crea la primera vez que alguien lo pide). */
export function getMeshService() {
  if (!service) {
    service = createMeshService({
      storage: driveService,
      store: safeLocalStorage(),
      constrained: isMemoryConstrainedDevice(),
      getUid: () => (auth.currentUser && auth.currentUser.uid) || "",
      whenReady: () => whenDriveConfigReady(),
    });
  }
  return service;
}

/** Al iniciar sesión: escucha las subidas de STEP (todos) y, si es administrador, lanza el barrido de lo ya subido. */
export function startMeshService({ isAdmin = false } = {}) {
  const s = getMeshService();
  if (!detachUploads) detachUploads = s.attachUploadListener();
  if (!unmountChip && typeof document !== "undefined" && document.body) unmountChip = mountMeshProgressChip(s); // el indicador «Mallas 3D…» (solo se ve mientras hay trabajo)
  s.startForUser({ isAdmin });
  return s;
}

/** Al cerrar sesión: se para lo que hubiera y se olvida el servicio (el siguiente inicio de sesión crea otro). */
export function stopMeshService() {
  if (detachUploads) { detachUploads(); detachUploads = null; }
  if (unmountChip) { unmountChip(); unmountChip = null; }
  if (service) { service.dispose(); service = null; }
}
