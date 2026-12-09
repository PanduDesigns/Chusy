// v99 · Animación del logo (Chusy_Entrada_sencilla.gif) en la pantalla de acceso.
//  1) Los archivos: el WebP animado (lienzo 400×225, UNA sola reproducción, 10 s exactos, ligero) y el logo final fijo.
//  2) auth-intro.js: arranca una sola vez, fundido al estar lista, «reducir movimiento» y caída al logo fijo si falla.
//  3) index.html, app.js y CSS: el src lo pone el módulo (sin descarga si hay sesión), solo se arranca al enseñar el acceso, caja del mismo gris.
//  4) Entrega: ?v=99, package.json, Novedades, README y node scripts/check-integrity.mjs.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { check, eq, done } from "./support/assert.mjs";
import { setupDom } from "./support/dom.mjs";

setupDom();
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const bin = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url));
const intro = await import("../js/auth-intro.js");

// ---------------------------------------------------------------- 1) los archivos
{
  const webp = bin("assets/chusy-intro.webp");
  check("chusy-intro.webp es un WebP (RIFF/WEBP) animado, de menos de 1 MB (el GIF original pesaba 3,5 MB)", webp.toString("latin1", 0, 4) === "RIFF" && webp.toString("latin1", 8, 12) === "WEBP" && webp.length < 1_000_000 && webp.toString("latin1").includes("ANIM"), webp.length);
  let pos = 12, loop = null, frames = 0, totalMs = 0, width = 0, height = 0;
  while (pos < webp.length) {
    const tag = webp.toString("latin1", pos, pos + 4), size = webp.readUInt32LE(pos + 4);
    if (tag === "VP8X") { width = 1 + webp.readUIntLE(pos + 12, 3); height = 1 + webp.readUIntLE(pos + 15, 3); }
    if (tag === "ANIM") loop = webp.readUInt16LE(pos + 8 + 4);
    if (tag === "ANMF") { frames++; totalMs += webp.readUIntLE(pos + 8 + 12, 3); }
    pos += 8 + size + (size & 1);
  }
  eq("lienzo 400×225", [width, height], [400, 225]);
  eq("se reproduce UNA sola vez (contador de bucle = 1; el GIF original repetía sin fin)", loop, 1);
  eq("dura 10 000 ms exactos, como el GIF (no se acelera ni se alarga)", totalMs, 10000);
  check("conserva los fotogramas (se fusionan los repetidos sumando su tiempo): más de 200", frames > 200, frames);
  const png = bin("assets/chusy-intro-final.png");
  check("chusy-intro-final.png: PNG de 400×225 (el último fotograma, fijo)", png.toString("latin1", 1, 4) === "PNG" && png.readUInt32BE(16) === 400 && png.readUInt32BE(20) === 225 && png.length < 300_000);
}

// ---------------------------------------------------------------- 2) auth-intro.js
{
  const mk = () => { const img = document.createElement("img"); document.body.appendChild(img); return img; };
  const fire = (img, type) => img.dispatchEvent(new window.Event(type));
  let img = mk();
  const flow = intro.createAuthIntro(img, { reducedMotion: false });
  check("antes de enseñar el acceso no hay imagen (no se descarga nada)", !img.getAttribute("src") && flow.started === false);
  flow.play();
  eq("play(): pone la animación y la caja sigue transparente hasta que la imagen está lista", [img.getAttribute("src"), img.classList.contains("is-ready"), flow.started], ["assets/chusy-intro.webp", false, true]);
  fire(img, "load");
  check("al cargar entra con fundido (clase is-ready)", img.classList.contains("is-ready"));
  img.setAttribute("src", "x"); flow.play();
  eq("play() otra vez (volver al acceso tras cerrar sesión) no reinicia la animación", img.getAttribute("src"), "x");
  img.remove();

  img = mk();
  intro.createAuthIntro(img, { reducedMotion: true }).play();
  eq("con «reducir movimiento»: directamente el logo final fijo, sin animación", img.getAttribute("src"), "assets/chusy-intro-final.png");
  img.remove();

  img = mk();
  intro.createAuthIntro(img, { reducedMotion: false }).play();
  fire(img, "error");
  eq("si la animación no carga, cae al logo final fijo", img.getAttribute("src"), "assets/chusy-intro-final.png");
  fire(img, "error");
  eq("…y si tampoco carga ese, no entra en bucle", img.getAttribute("src"), "assets/chusy-intro-final.png");
  img.remove();

  check("play() sin imagen no rompe", (() => { try { intro.createAuthIntro(null, { reducedMotion: false }).play(); return true; } catch (e) { return false; } })());
  check("prefersReducedMotion lee la consulta del sistema (y sin matchMedia es false)", intro.prefersReducedMotion(() => ({ matches: true })) === true && intro.prefersReducedMotion(() => ({ matches: false })) === false && intro.prefersReducedMotion(null) === false && intro.prefersReducedMotion(() => { throw new Error("x"); }) === false);
  check("las rutas existen en assets/", fs.existsSync(new URL(`../${intro.AUTH_INTRO_ANIMATED}`, import.meta.url)) && fs.existsSync(new URL(`../${intro.AUTH_INTRO_STILL}`, import.meta.url)));
}

// ---------------------------------------------------------------- 3) index.html, app.js y CSS
{
  const html = read("index.html");
  const brand = html.match(/<div class="auth-brand">[\s\S]*?<\/div>/)[0];
  check("index.html: la imagen del acceso no trae src (lo pone auth-intro.js), reserva su tamaño y mantiene el texto alternativo", /id="auth-brand-img"/.test(brand) && !/\ssrc=/.test(brand) && /width="400" height="225"/.test(brand) && /alt="Chusy — Gestión de tareas"/.test(brand));
  check("la pantalla de carga sigue con el logo fijo que pulsa (la intro es de 10 s y la carga dura menos de uno)", /<div id="loading-screen"[\s\S]*?assets\/chusy-badge\.png[\s\S]*?<\/div>/.test(html));
  const app = read("js/app.js");
  check("app.js: crea la intro con esa imagen y la arranca solo en showAuth() (no al cargar la página)", /import \{ createAuthIntro \} from "\.\/auth-intro\.js"/.test(app) && /const authIntro = createAuthIntro\(document\.getElementById\("auth-brand-img"\)\)/.test(app) && /function showAuth\(\) \{[^}]*authIntro\.play\(\)/.test(app) && (app.match(/authIntro\.play\(\)/g) || []).length === 1);
  const css = read("css/03-screens.css");
  check("CSS: caja 16:9 a todo el ancho de la tarjeta con el gris del primer fotograma, imagen transparente hasta is-ready y sin transición con «reducir movimiento»", /\.auth-brand \{[^}]*aspect-ratio: 16 \/ 9[^}]*background: #EFEDEF/.test(css) && /\.auth-brand__logo \{[^}]*opacity: 0/.test(css) && /\.auth-brand__logo\.is-ready \{ opacity: 1; \}/.test(css) && /prefers-reduced-motion: reduce\) \{ \.auth-brand__logo \{ transition: none; \} \}/.test(css) && /margin: -36px -32px 18px/.test(css) && /padding: 36px 32px 32px/.test(css));
}

// ---------------------------------------------------------------- 4) entrega
{
  const idx = read("index.html");
  const linkVersions = [...idx.matchAll(/css\/[\w-]+\.css\?v=(\d+)/g)].map((m) => Number(m[1]));
  eq("index.html: los 15 <link> con el mismo ?v=N (≥ 99; la entrega actual la fija el último test de versión)", [new Set(linkVersions).size, linkVersions.length, linkVersions[0] >= 99], [1, 15, true]);
  check("package.json y package-lock.json: versión ≥ 99 y la misma", parseInt(JSON.parse(read("package.json")).version, 10) >= 99 && JSON.parse(read("package.json")).version === JSON.parse(read("package-lock.json")).version);
  const { RELEASES } = await import("../js/whats-new.js");
  const r = RELEASES.find((x) => x.id === 99);
  check("Novedades: la 99 existe y no es posterior a la última, con fecha, título y frases que hablan de la animación y del acceso", !!r && RELEASES[0].id >= 99 && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && /animación/i.test(JSON.stringify(r)) && /acceso/i.test(JSON.stringify(r)) && r.items.every((t) => t.length > 20));
  const readme = read("README.md");
  check("README: sección 3.32, historial v98 → v99, módulo y archivos nuevos", /### 3\.32 [^\n]*\(v99\)/.test(readme) && /v98 → v99 \(Chusy-99\.zip\)/.test(readme) && /auth-intro\.js/.test(readme) && /chusy-intro\.webp/.test(readme) && /chusy-intro-final\.png/.test(readme));
  check("sin firestore.rules nuevas: la v99 no las toca", !/v99/.test(read("firestore.rules")));
  const integ = spawnSync(process.execPath, [new URL("../scripts/check-integrity.mjs", import.meta.url).pathname], { encoding: "utf8" });
  check("node scripts/check-integrity.mjs: integridad correcta (incluye que las rutas assets/ citadas existen)", integ.status === 0 && /OK: integridad correcta/.test(integ.stdout), integ.stdout + integ.stderr);
}

done("v99 · Animación del logo en la pantalla de acceso");
