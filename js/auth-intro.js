// ============================================================================
// Animación de entrada del logo en la pantalla de acceso (v99).
//
// `assets/chusy-intro.webp` es la animación del logo (la cinta que dibuja la «C», luego «CHUSY» y «GESTIÓN DE TAREAS»): 10 s, 400×225, SE
// REPRODUCE UNA SOLA VEZ y se queda en el último fotograma (el logo completo). Es el GIF «Chusy_Entrada_sencilla.gif» recodificado a WebP
// animado (~0,7 MB en vez de 3,5 MB, misma duración y mismos fotogramas; se comprobó contra el original). `assets/chusy-intro-final.png` es ese último
// fotograma fijo.
//
//   createAuthIntro(img, { reducedMotion }).play()   arranca la animación la PRIMERA vez que se enseña el acceso; las siguientes (al cerrar sesión) no hace nada
//
// El primer fotograma de la animación es el fondo gris liso: por eso la caja del logo (css/03-screens.css, `.auth-brand`) tiene ese mismo gris y el
// logo «aparece» sin saltos cuando la imagen está lista. Con «reducir movimiento» activado en el sistema, o si la animación no carga, se
// enseña directamente el logo final fijo. La descarga solo ocurre si de verdad se enseña el acceso (quien ya tiene sesión abierta no la descarga).
// ============================================================================
export const AUTH_INTRO_ANIMATED = "assets/chusy-intro.webp";
export const AUTH_INTRO_STILL = "assets/chusy-intro-final.png";

/** ¿Pide el sistema reducir el movimiento? (acepta un `matchMedia` inyectado para las pruebas). */
export function prefersReducedMotion(matchMedia = typeof window !== "undefined" ? window.matchMedia : null) {
  try { return !!(matchMedia && matchMedia.call(window, "(prefers-reduced-motion: reduce)").matches); } catch (e) { return false; }
}

export function createAuthIntro(img, { reducedMotion = prefersReducedMotion() } = {}) {
  let started = false;
  function show(src) {
    img.addEventListener("load", () => img.classList.add("is-ready"), { once: true });
    img.src = src;
  }
  return {
    play() {
      if (started || !img) return;
      started = true;
      if (reducedMotion) { show(AUTH_INTRO_STILL); return; }
      // Si la animación no se pudiera cargar (sin WebP animado, sin red…) se cae al logo final fijo.
      img.addEventListener("error", () => { if (img.getAttribute("src") === AUTH_INTRO_ANIMATED) show(AUTH_INTRO_STILL); }, { once: true });
      show(AUTH_INTRO_ANIMATED);
    },
    get started() { return started; },
  };
}
