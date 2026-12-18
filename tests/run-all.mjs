// npm run test:unit — ejecuta todas las pruebas de tests/*.test.mjs (Node + jsdom, sin navegador ni
// Firebase reales: ver tests/support/hooks.mjs). Sale con código 1 si alguna falla. Recoge SOLO todo lo que acaba en .test.mjs,
// así que una prueba nueva (la última: v108-backup-cube-transition.test.mjs; antes, v107-free-bom-window-location-header.test.mjs; v106-viewer-cube-move-bom-gestures.test.mjs; v105-tablet-no-mesh-sweep.test.mjs; antes, v104-subassemblies-bom-toolbar.test.mjs; antes, v103-mesh-file-sweep-service.test.mjs y v103-mesh-storage-viewer.test.mjs; antes, v102-viewer-ui.test.mjs y v102-viewer-pure.test.mjs; antes, v101-viewer-ghost-explode-section-nav.test.mjs, antes, v100-cad-colors.test.mjs, antes, v99-auth-intro.test.mjs, antes, v98-section-and-assembly.test.mjs y v98-archive-properties-convert.test.mjs; antes, v95-password-eye-sidebar-drawer-offer-start.test.mjs, v94-viewer-speed-rim-columns.test.mjs, v93-tags-suggest-and-mytasks-columns.test.mjs, v92-conversion-automatica.test.mjs, v91-convertir-step.test.mjs, v90-cad-parts-viewer.test.mjs y v89-orders-timeline-interactive.test.mjs) se registra con solo crear el archivo.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".test.mjs")).sort();
let failed = 0;
for (const f of files) {
  const r = spawnSync(process.execPath, ["--import", path.join(dir, "support", "register.mjs"), path.join(dir, f)], { stdio: "inherit" });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n✗ ${failed} de ${files.length} archivos de pruebas fallan` : `\n✓ ${files.length} archivos de pruebas correctos`);
process.exit(failed ? 1 : 0);
