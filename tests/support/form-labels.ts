import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Análisis estático (AST de TypeScript) de los formularios: todo control (<Input>, <input>, <select>, <Select>, <textarea>) debe tener una
 * etiqueta VISIBLE: estar dentro de un <label> o de un <Field label="…">, o llevar aria-labelledby. `aria-label` por sí solo NO basta
 * (no se ve) y `placeholder` tampoco. Se exceptúan los campos ocultos.
 */
const CONTROLS = new Set(["Input", "input", "select", "Select", "textarea", "Textarea"]);
const LABELLING = new Set(["label", "Field"]);

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (p.endsWith(".tsx")) out.push(p);
  }
  return out;
}

const tagName = (n: ts.JsxOpeningElement | ts.JsxSelfClosingElement) => n.tagName.getText();
const attr = (n: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string) => n.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);

export type Offender = { file: string; line: number; control: string; name: string };

export function findUnlabeledControls(roots = ["app", "components"]): Offender[] {
  const out: Offender[] = [];
  for (const root of roots) for (const file of files(root)) {
    if (file === "components/ui/input.tsx" || file === "components/ui/select.tsx") continue; // definiciones de los propios componentes
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && CONTROLS.has(tagName(node))) {
        const type = attr(node, "type")?.initializer;
        const isHidden = type && ts.isStringLiteral(type) && type.text === "hidden";
        if (!isHidden && !attr(node, "aria-labelledby")) {
          let labelled = false;
          for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
            if (ts.isJsxElement(p) && LABELLING.has(p.openingElement.tagName.getText())) { labelled = true; break; }
          }
          if (!labelled) {
            const nm = attr(node, "name")?.initializer;
            out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, control: tagName(node), name: nm && ts.isStringLiteral(nm) ? nm.text : "?" });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out;
}
