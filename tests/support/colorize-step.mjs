// Pone colores a un STEP de las pruebas (que no traen ninguno) añadiendo los STYLED_ITEM de AP214 al final de la sección de datos.
//   colorizeStep(textoSTEP, [{ id: "#277", rgb: [r, g, b] }])   `id` = un MANIFOLD_SOLID_BREP (color de la pieza) o un ADVANCED_FACE (color de la cara); rgb en sRGB 0–1.
//   stepIds(textoSTEP, "MANIFOLD_SOLID_BREP" | "ADVANCED_FACE")  → los ids ("#12") de esas entidades, en orden.
export function colorizeStep(text, targets) {
  let n = Math.max(...[...text.matchAll(/^#(\d+)\s*=/gm)].map((m) => Number(m[1]))) + 1;
  const out = [];
  for (const t of targets) {
    const [c, a, b, d, e, f, g, s] = [n++, n++, n++, n++, n++, n++, n++, n++];
    out.push(
      `#${c} = COLOUR_RGB('',${t.rgb[0]},${t.rgb[1]},${t.rgb[2]});`, `#${a} = FILL_AREA_STYLE_COLOUR('',#${c});`, `#${b} = FILL_AREA_STYLE('',(#${a}));`,
      `#${d} = SURFACE_STYLE_FILL_AREA(#${b});`, `#${e} = SURFACE_SIDE_STYLE('',(#${d}));`, `#${f} = SURFACE_STYLE_USAGE(.BOTH.,#${e});`,
      `#${g} = PRESENTATION_STYLE_ASSIGNMENT((#${f}));`, `#${s} = STYLED_ITEM('',(#${g}),${t.id});`,
    );
  }
  const i = text.lastIndexOf("ENDSEC;");
  return text.slice(0, i) + out.join("\n") + "\n" + text.slice(i);
}
export const stepIds = (text, kind) => [...text.matchAll(new RegExp(`^#(\\d+) = ${kind}`, "gm"))].map((m) => `#${m[1]}`);
