import { describe, expect, it } from "vitest";
import { findUnlabeledControls } from "./support/form-labels";

describe("formularios: etiquetas visibles", () => {
  it("todo control (input, select, textarea) tiene una etiqueta visible (label, Field o aria-labelledby); placeholder y aria-label no bastan", () => {
    const bad = findUnlabeledControls().map((o) => `${o.file}:${o.line} <${o.control} name="${o.name}">`);
    expect(bad, `Controles sin etiqueta visible:\n${bad.join("\n")}`).toEqual([]);
  });
  it("el detector funciona (detecta un control sin etiqueta y acepta label/Field/aria-labelledby/hidden)", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "labels-"));
    mkdirSync(join(dir, "app"));
    writeFileSync(join(dir, "app", "x.tsx"), `export const A = () => <form>
      <Input name="malo" placeholder="solo placeholder" />
      <input name="malo2" aria-label="solo aria" />
      <label>Bien <input name="ok1" /></label>
      <Field label="Bien"><Input name="ok2" /></Field>
      <input name="ok3" aria-labelledby="x" />
      <input type="hidden" name="ok4" />
      <select name="malo3"></select>
    </form>;`);
    const found = findUnlabeledControls([join(dir, "app")]).map((o) => o.name).sort();
    expect(found).toEqual(["malo", "malo2", "malo3"]);
  });
});
