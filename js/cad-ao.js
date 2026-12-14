// ============================================================================
// Oclusión ambiental opcional del visor 3D (v102): oscurece los huecos, las esquinas y donde una pieza queda pegada a otra, para leer mejor las formas.
//
// SIN postprocesado pesado ni tocar el dibujo normal (que conserva el antialiasing, los planos de corte y las tapas de la sección):
//   1) un pase de PROFUNDIDAD de la misma escena (con `scene.overrideMaterial` = MeshDepthMaterial empaquetado en RGBA) a un objetivo de render;
//   2) el dibujo normal, como siempre, en pantalla;
//   3) un cuadro a pantalla completa que MULTIPLICA lo ya dibujado por un factor de oclusión calculado con la profundidad: se reconstruye la posición y la normal en el
//      espacio de la cámara con la matriz inversa de proyección (vale para perspectiva y ortográfica) y se miran 16 puntos alrededor, dentro de un radio en milímetros del mundo,
//      contando los que están por delante de la superficie (en el semiespacio de la normal).
//
//   createAoPass(THREE)  → { render(renderer, scene, camera, opts), setSize(w, h), dispose(), uniforms, materials }
//   `opts.hideForDepth(true|false)` lo llama el visor para esconder lo que no debe escribir profundidad (tapas, plano de corte, resaltados, líneas) mientras dura el pase.
//
// LÍMITES: sin normales de verdad (salen de la profundidad), puede salir un poco de ruido fino y en los bordes de silueta un halo suave; las piezas transparentes (fantasma) sí escriben
// profundidad en este pase, así que oscurecen un poco lo que tienen detrás. Es una opción que se puede apagar; por defecto está apagada.
// ============================================================================
export const AO_VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const AO_FRAGMENT = `
#include <packing>
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uScale;
uniform float uPersp;
uniform float uIntensity;
varying vec2 vUv;

float depthAt(vec2 uv) { return unpackRGBAToDepth(texture2D(tDepth, uv)); }

vec3 viewPos(vec2 uv, float d) {
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}

void main() {
  float d = depthAt(vUv);
  if (d > 0.99995) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv, d);
  // normal desde los vecinos (se elige el lado con menos salto de profundidad para no inventar normales en los bordes)
  vec3 pl = viewPos(vUv - vec2(uTexel.x, 0.0), depthAt(vUv - vec2(uTexel.x, 0.0)));
  vec3 pr = viewPos(vUv + vec2(uTexel.x, 0.0), depthAt(vUv + vec2(uTexel.x, 0.0)));
  vec3 pd = viewPos(vUv - vec2(0.0, uTexel.y), depthAt(vUv - vec2(0.0, uTexel.y)));
  vec3 pu = viewPos(vUv + vec2(0.0, uTexel.y), depthAt(vUv + vec2(0.0, uTexel.y)));
  vec3 dx = abs(pr.z - P.z) < abs(pl.z - P.z) ? pr - P : P - pl;
  vec3 dy = abs(pu.z - P.z) < abs(pd.z - P.z) ? pu - P : P - pd;
  vec3 n = normalize(cross(dx, dy));
  if (dot(n, P) > 0.0) n = -n;
  float pxR = uPersp > 0.5 ? uScale * uRadius / max(-P.z, 1e-4) : uScale * uRadius;
  pxR = clamp(pxR, 2.0, 90.0);
  float rot = 6.2831853 * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float occ = 0.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    float a = rot + fi * 2.39996323; // ángulo áureo: reparte los puntos en espiral
    float rr = sqrt((fi + 0.5) / 16.0);
    vec2 uv2 = vUv + vec2(cos(a), sin(a)) * rr * pxR * uTexel;
    if (uv2.x < 0.0 || uv2.x > 1.0 || uv2.y < 0.0 || uv2.y > 1.0) continue;
    float d2 = depthAt(uv2);
    if (d2 > 0.99995) continue;
    vec3 v = viewPos(uv2, d2) - P;
    float len = length(v);
    if (len < 1e-5) continue;
    occ += max(dot(n, v) / len - 0.12, 0.0) * (1.0 - smoothstep(0.0, uRadius, len));
  }
  float ao = 1.0 - uIntensity * 1.7 * occ / 16.0;
  gl_FragColor = vec4(vec3(clamp(ao, 0.3, 1.0)), 1.0);
}
`;

export function createAoPass(THREE) {
  const size = new THREE.Vector2(1, 1);
  const depthTarget = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: false });
  const depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  const uniforms = {
    tDepth: { value: depthTarget.texture }, uInvProj: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2(1, 1) },
    uRadius: { value: 10 }, uScale: { value: 1 }, uPersp: { value: 1 }, uIntensity: { value: 0.8 },
  };
  const aoMaterial = new THREE.ShaderMaterial({
    uniforms, vertexShader: AO_VERTEX, fragmentShader: AO_FRAGMENT, depthTest: false, depthWrite: false, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, // resultado = pantalla × factor
  });
  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), aoMaterial);
  quad.frustumCulled = false;
  quadScene.add(quad);
  const clear = new THREE.Color(1, 1, 1);

  return {
    uniforms, materials: { depthMaterial, aoMaterial }, target: depthTarget,
    setSize(w, h) {
      size.set(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)));
      depthTarget.setSize(size.x, size.y);
      uniforms.uTexel.value.set(1 / size.x, 1 / size.y);
    },
    /**
     * Dibuja la escena con la oclusión: pase de profundidad + dibujo normal + cuadro multiplicador. `opts.radiusMm` es el radio del efecto en el mundo y `opts.intensity` 0–1.5.
     * `opts.hideForDepth(true)` antes del pase de profundidad y `hideForDepth(false)` después.
     */
    render(renderer, scene, camera, { radiusMm = 10, intensity = 0.8, hideForDepth = () => {} } = {}) {
      const prevTarget = renderer.getRenderTarget();
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevAlpha = renderer.getClearAlpha();
      const prevOverride = scene.overrideMaterial;
      const prevAuto = renderer.autoClear;
      // 1) profundidad
      hideForDepth(true);
      scene.overrideMaterial = depthMaterial;
      renderer.setRenderTarget(depthTarget);
      renderer.setClearColor(clear, 1);
      renderer.clear();
      renderer.render(scene, camera);
      scene.overrideMaterial = prevOverride;
      hideForDepth(false);
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(prevClear, prevAlpha);
      // 2) dibujo normal
      renderer.render(scene, camera);
      // 3) cuadro multiplicador sobre lo dibujado
      camera.updateMatrixWorld();
      uniforms.uInvProj.value.copy(camera.projectionMatrixInverse);
      uniforms.uRadius.value = Math.max(radiusMm, 1e-6);
      uniforms.uIntensity.value = intensity;
      uniforms.uPersp.value = camera.isOrthographicCamera ? 0 : 1;
      const hPx = renderer.getDrawingBufferSize(new THREE.Vector2()).y || size.y;
      uniforms.uScale.value = camera.isOrthographicCamera ? hPx / Math.max(1e-6, (camera.top - camera.bottom) / camera.zoom) : (0.5 * hPx) / Math.tan((camera.fov * Math.PI) / 360);
      renderer.autoClear = false;
      renderer.render(quadScene, quadCam);
      renderer.autoClear = prevAuto;
    },
    dispose() { depthTarget.dispose(); depthMaterial.dispose(); aoMaterial.dispose(); quad.geometry.dispose(); },
  };
}
