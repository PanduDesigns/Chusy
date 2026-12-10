// ============================================================================
// Ratón 3D de 3Dconnexion (SpaceMouse) en el visor (v101), por WebHID (Chrome y Edge; no Firefox ni Safari).
//
// Lógica pura (sin DOM) y la conexión por WebHID:
//   createSpaceMouseState() / applySpaceMouseReport(state, reportId, dataView)   los informes HID de los SpaceMouse: 1 = traslación (3 × int16), 2 = giro
//                                                                               (3 × int16), 3 = botones. Algunos modelos mandan los 6 ejes juntos en el 1.
//   spaceMouseMotion(state, invert)   los ejes normalizados (-1…1) con zona muerta y respuesta suave; null si no se mueve
//   navigateWithSpaceMouse(THREE, camera, target, motion, dt, up)   orbita, desplaza y acerca la cámara (perspectiva u ortográfica)
//   connectSpaceMouse({ hid, request, onStatus })   abre el dispositivo ya autorizado (o pide permiso si `request`) y devuelve { state, close() }
//
// NO PROBADO CON EL APARATO: los signos de los ejes salen de la documentación HID habitual; por eso el visor ofrece «invertir» zoom, giros y desplazamiento.
// Con el controlador 3DxWare instalado en Windows, WebHID suele poder leer el dispositivo a la vez; en Mac el controlador lo bloquea.
// ============================================================================
export const SPACEMOUSE_FILTERS = Object.freeze([{ vendorId: 0x256f }, { vendorId: 0x046d, productId: 0xc626 }, { vendorId: 0x046d, productId: 0xc627 }]); // 3Dconnexion y los SpaceNavigator/Explorer antiguos (Logitech)
export const SPACEMOUSE_RAW_MAX = 350; // lectura máxima habitual de un eje

export const createSpaceMouseState = () => ({ tx: 0, ty: 0, tz: 0, rx: 0, ry: 0, rz: 0, buttons: 0 });

/** Aplica un informe HID al estado. Devuelve `true` si cambió algún eje. */
export function applySpaceMouseReport(state, reportId, data) {
  if (!data || typeof data.getInt16 !== "function") return false;
  const n = data.byteLength;
  if (reportId === 1 && n >= 6) {
    state.tx = data.getInt16(0, true); state.ty = data.getInt16(2, true); state.tz = data.getInt16(4, true);
    if (n >= 12) { state.rx = data.getInt16(6, true); state.ry = data.getInt16(8, true); state.rz = data.getInt16(10, true); }
    return true;
  }
  if (reportId === 2 && n >= 6) { state.rx = data.getInt16(0, true); state.ry = data.getInt16(2, true); state.rz = data.getInt16(4, true); return true; }
  if (reportId === 3 && n >= 1) { let b = 0; for (let i = 0; i < Math.min(4, n); i++) b |= data.getUint8(i) << (8 * i); state.buttons = b >>> 0; return false; }
  return false;
}

const shape = (raw) => {
  const v = Math.max(-1, Math.min(1, raw / SPACEMOUSE_RAW_MAX));
  const dead = 0.06;
  if (Math.abs(v) < dead) return 0;
  const w = (Math.abs(v) - dead) / (1 - dead);
  return Math.sign(v) * w * w; // respuesta suave: poco movimiento = poco efecto
};

/** Los ejes normalizados; `invert` = `{ zoom, pitch, yaw, pan }` (booleanos). `null` si todo está en la zona muerta. */
export function spaceMouseMotion(state, invert = {}) {
  const sg = (flag) => (flag ? -1 : 1);
  const m = {
    panX: shape(state.tx) * sg(invert.pan), panY: -shape(state.tz) * sg(invert.pan),
    zoom: -shape(state.ty) * sg(invert.zoom),
    pitch: shape(state.rx) * sg(invert.pitch), yaw: -shape(state.rz) * sg(invert.yaw),
  };
  return Object.values(m).some((v) => v !== 0) ? m : null;
}

/**
 * Mueve la cámara con lo que se leyó (`dt` en segundos). Orbita alrededor de `target` (con `up` como vertical), desplaza en el plano de la pantalla y acerca/aleja
 * (en una cámara ortográfica cambia el zoom). Devuelve `true` si la cámara se movió.
 */
export function navigateWithSpaceMouse(THREE, camera, target, motion, dt, up = new THREE.Vector3(0, 1, 0)) {
  if (!motion || !(dt > 0)) return false;
  const step = Math.min(dt, 0.05);
  const offset = camera.position.clone().sub(target);
  let dist = offset.length() || 1;
  // giro (esféricas con `up` llevado a +Y)
  const q = new THREE.Quaternion().setFromUnitVectors(up.clone().normalize(), new THREE.Vector3(0, 1, 0));
  const o = offset.clone().applyQuaternion(q);
  const sph = new THREE.Spherical().setFromVector3(o);
  sph.theta += motion.yaw * 2.2 * step;
  sph.phi = Math.min(Math.PI - 0.02, Math.max(0.02, sph.phi + motion.pitch * 2.2 * step));
  // acercar
  if (camera.isOrthographicCamera) camera.zoom = Math.min(1e4, Math.max(1e-3, camera.zoom * Math.exp(motion.zoom * 1.6 * step))); // zoom > 0 = acercar
  else { dist = Math.max(1e-3, dist * Math.exp(-motion.zoom * 1.6 * step)); sph.radius = dist; }
  if (camera.isOrthographicCamera) sph.radius = dist;
  o.setFromSpherical(sph).applyQuaternion(q.invert());
  camera.position.copy(target).add(o);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  // desplazar en el plano de la pantalla (lo que se ve se mueve hacia donde empujas)
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const upScreen = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const span = camera.isOrthographicCamera ? (camera.top - camera.bottom) / camera.zoom : dist;
  const pan = right.multiplyScalar(-motion.panX * span * 0.9 * step).add(upScreen.multiplyScalar(-motion.panY * span * 0.9 * step));
  target.add(pan);
  camera.position.add(pan);
  camera.updateProjectionMatrix();
  return true;
}

/**
 * Abre el SpaceMouse por WebHID. Sin `request` solo usa dispositivos ya autorizados antes (sin gesto del usuario); con `request` (desde un clic) pide permiso.
 * Devuelve `{ state, device, close }` o `null` si no hay dispositivo. Los fallos se avisan por `onStatus(texto)`.
 */
export async function connectSpaceMouse({ hid = typeof navigator !== "undefined" ? navigator.hid : null, request = false, onStatus = () => {}, onChange = () => {} } = {}) {
  if (!hid) { onStatus("Este navegador no permite usar el ratón 3D (hace falta Chrome o Edge)."); return null; }
  const isMouse = (d) => d && SPACEMOUSE_FILTERS.some((f) => f.vendorId === d.vendorId && (f.productId === undefined || f.productId === d.productId));
  let device = null;
  try {
    device = ((await hid.getDevices()) || []).find(isMouse) || null;
    if (!device && request) device = ((await hid.requestDevice({ filters: SPACEMOUSE_FILTERS.map((f) => ({ ...f })) })) || []).find(isMouse) || null;
  } catch (e) { onStatus(`No se pudo pedir el ratón 3D: ${e && e.message ? e.message : e}`); return null; }
  if (!device) { if (request) onStatus("No se eligió ningún ratón 3D."); return null; }
  try { if (!device.opened) await device.open(); } catch (e) {
    onStatus("No se pudo abrir el ratón 3D: el controlador de 3Dconnexion (3DxWare) lo tiene ocupado. Prueba con el controlador cerrado o desconecta y vuelve a conectar el ratón.");
    return null;
  }
  const state = createSpaceMouseState();
  const listener = (ev) => { if (applySpaceMouseReport(state, ev.reportId, ev.data)) onChange(state); };
  device.addEventListener("inputreport", listener);
  const onDisconnect = (ev) => { if (ev.device === device) { onStatus("Ratón 3D desconectado."); close(); } };
  if (hid.addEventListener) hid.addEventListener("disconnect", onDisconnect);
  let closed = false;
  async function close() {
    if (closed) return; closed = true;
    device.removeEventListener("inputreport", listener);
    if (hid.removeEventListener) hid.removeEventListener("disconnect", onDisconnect);
    try { await device.close(); } catch (e) { /* ya estaba cerrado */ }
    Object.assign(state, createSpaceMouseState());
  }
  return { state, device, close, get closed() { return closed; } };
}
