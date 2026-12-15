// Fabrica un STEP con ensamblajes ANIDADOS y descripciones a partir de tests/fixtures/ensamblaje.step (plano, 61 piezas y un solo nivel).
// Imita lo que escribe Inventor: PRODUCT(id, nombre, descripción) y un NAUO con nombre de instancia («Pieza:1»).
//
//   Conjunto principal  (descripción «Máquina de prueba»)
//   ├─ SUB-Bastidor  (subconjunto, «Bastidor soldado»)
//   │   ├─ 6 piezas «Perfil-01…06»
//   │   └─ SUB-Soporte (sub-subconjunto, «Soporte atornillado»)  →  4 piezas «Soporte-01…04»
//   └─ el resto de las piezas, «Pieza-11…»
import fs from "node:fs";

const SUB_ID = 9000;

export function makeNestedStep(srcPath = "tests/fixtures/ensamblaje.step", { instanceNames = true } = {}) {
  let t = fs.readFileSync(srcPath, "latin1");
  // Productos en orden de aparición: el 1.º es el raíz; los demás, las piezas.
  const prods = [...t.matchAll(/PRODUCT\('([^']*)',\s*'([^']*)',\s*''/g)];
  const leafNames = [];
  for (let i = 1; i < prods.length; i++) {
    const k = i; // 1..61
    leafNames.push(k <= 6 ? `Perfil-${String(k).padStart(2, "0")}` : k <= 10 ? `Soporte-${String(k - 6).padStart(2, "0")}` : `Pieza-${k}`);
  }
  const descOf = (name) => (/^Perfil/.test(name) ? `Perfil tubular 40x40x2 (${name})` : /^Soporte/.test(name) ? `Soporte de chapa 5 mm (${name})` : `Pieza mecanizada ${name}`);
  let idx = -1;
  t = t.replace(/PRODUCT\('([^']*)',\s*'([^']*)',\s*''/g, () => {
    idx++;
    if (idx === 0) return "PRODUCT('Conjunto-Principal','Conjunto-Principal','Máquina de prueba'";
    const n = leafNames[idx - 1];
    return `PRODUCT('${n}','${n}','${descOf(n)}'`;
  });
  // Los NAUO (en orden): el k-ésimo cuelga el producto k.
  const nauoRe = /(#(\d+) = NEXT_ASSEMBLY_USAGE_OCCURRENCE\()'([^']*)','([^']*)','([^']*)',#5,#(\d+),\$\);/g;
  const nauos = [...t.matchAll(nauoRe)];
  const subOf = (k) => (k <= 6 ? "A" : k <= 10 ? "B" : null);
  const parentPd = { A: `#${SUB_ID + 3}`, B: `#${SUB_ID + 103}` };
  const parentRep = { A: `#${SUB_ID + 8}`, B: `#${SUB_ID + 108}` };
  nauos.forEach((m, i) => {
    const k = i + 1;
    const sub = subOf(k);
    if (!sub) return;
    const nauoId = m[2];
    const inst = instanceNames ? `${leafNames[k - 1]}:1` : "";
    // 1) el NAUO pasa a colgar del subconjunto (y se le da nombre de instancia)
    t = t.replace(m[0], `${m[1]}'${k}','${inst}','',${parentPd[sub]},#${m[6]},$);`);
    // 2) su relación de colocación apunta a la representación del subconjunto
    const pds = t.match(new RegExp(`#(\\d+) = PRODUCT_DEFINITION_SHAPE\\(\\s*'Placement'\\s*,\\s*'Placement of an item'\\s*,\\s*#${nauoId}\\s*\\);`));
    const cdsr = t.match(new RegExp(`#(\\d+) = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION\\(\\s*#(\\d+)\\s*,\\s*#${pds[1]}\\s*\\);`));
    const rr = t.match(new RegExp(`(#${cdsr[2]} = \\( REPRESENTATION_RELATIONSHIP\\(\\s*'',\\s*'',\\s*#\\d+\\s*,\\s*)#10\\s*\\)`));
    t = t.replace(rr[0], `${rr[1]}${parentRep[sub]})`);
  });
  const block = (base, name, desc, parentPdRef, parentRepRef, parentNauoName) => `
#${base} = SHAPE_DEFINITION_REPRESENTATION(#${base + 1},#${base + 8});
#${base + 1} = PRODUCT_DEFINITION_SHAPE('','',#${base + 3});
#${base + 3} = PRODUCT_DEFINITION('design','',#${base + 4},#${base + 7});
#${base + 4} = PRODUCT_DEFINITION_FORMATION('','',#${base + 5});
#${base + 5} = PRODUCT('${name}','${name}','${desc}',(#${base + 6}));
#${base + 6} = PRODUCT_CONTEXT('',#2,'mechanical');
#${base + 7} = PRODUCT_DEFINITION_CONTEXT('part definition',#2,'design');
#${base + 8} = SHAPE_REPRESENTATION('',(#11),#263);
#${base + 10} = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${base + 11},#${base + 13});
#${base + 11} = ( REPRESENTATION_RELATIONSHIP('','',#${base + 8},${parentRepRef}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${base + 12}) SHAPE_REPRESENTATION_RELATIONSHIP() );
#${base + 12} = ITEM_DEFINED_TRANSFORMATION('','',#11,#11);
#${base + 13} = PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',#${base + 14});
#${base + 14} = NEXT_ASSEMBLY_USAGE_OCCURRENCE('S${base}','${instanceNames ? parentNauoName : ""}','',${parentPdRef},#${base + 3},$);
#${base + 15} = PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${base + 5}));`;
  const extra = block(SUB_ID, "SUB-Bastidor", "Bastidor soldado", "#5", "#10", "SUB-Bastidor:1") + block(SUB_ID + 100, "SUB-Soporte", "Soporte atornillado", `#${SUB_ID + 3}`, `#${SUB_ID + 8}`, "SUB-Soporte:1");
  t = t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${extra}\nENDSEC;\nEND-ISO-10303-21;\n`);
  return Buffer.from(t, "latin1");
}

export const NESTED_EXPECTED = { subs: ["SUB-Bastidor", "SUB-Soporte"], descriptions: { "SUB-Bastidor": "Bastidor soldado", "SUB-Soporte": "Soporte atornillado", "Conjunto-Principal": "Máquina de prueba", "Perfil-01": "Perfil tubular 40x40x2 (Perfil-01)" } };
