import { describe, expect, it } from "vitest";
import { buildSteps, limitLabel } from "@/lib/menu/steps";

const g = (name: string, minSelect: number, maxSelect: number, n = 3) => ({ id: name, name, minSelect, maxSelect, options: Array.from({ length: n }, (_, i) => i) });

describe("pasos del configurador (puro)", () => {
  it("helado artesanal: Tamaño & Envase → Sabores → Salsa → Toppings & Extra", () => {
    const steps = buildSteps([g("Tamaño", 1, 1), g("Envase", 1, 1), g("Sabores", 1, 3, 4), g("Salsa", 0, 1, 2), g("Toppings", 0, 2), g("Extra", 0, 1, 1)]);
    expect(steps.map((s) => s.label)).toEqual(["Tamaño & Envase", "Sabores", "Salsa", "Toppings & Extra"]);
  });
  it("hamburguesa: Pan & Proteína juntos (obligatorios de una elección); los opcionales grandes van aparte", () => {
    const steps = buildSteps([g("Pan", 1, 1), g("Proteína", 1, 1, 2), g("Quesos", 0, 2, 2), g("Extras", 0, 4), g("Vegetales", 0, 5), g("Salsas", 0, 3)]);
    expect(steps.map((s) => s.label)).toEqual(["Pan & Proteína", "Quesos", "Extras", "Vegetales", "Salsas"]);
  });
  it("nunca reordena; un único grupo es un único paso; sin grupos, sin pasos", () => {
    expect(buildSteps([g("Tamaño", 1, 1)]).map((s) => s.label)).toEqual(["Tamaño"]);
    expect(buildSteps([])).toEqual([]);
    const s = buildSteps([g("A", 0, 1, 1), g("B", 1, 1), g("C", 1, 1)]);
    expect(s.map((x) => x.groups.map((y) => y.name))).toEqual([["A"], ["B", "C"]]);
  });
  it("como mucho 3 grupos opcionales pequeños por paso", () => {
    const s = buildSteps([g("a", 0, 1, 1), g("b", 0, 1, 1), g("c", 0, 1, 1), g("d", 0, 1, 1)]);
    expect(s.map((x) => x.groups.length)).toEqual([3, 1]);
  });
  it("etiquetas de límite claras", () => {
    expect(limitLabel({ minSelect: 1, maxSelect: 1 })).toBe("Elige 1");
    expect(limitLabel({ minSelect: 1, maxSelect: 3 })).toBe("Elige hasta 3");
    expect(limitLabel({ minSelect: 2, maxSelect: 4 })).toBe("Elige de 2 a 4");
    expect(limitLabel({ minSelect: 0, maxSelect: 2 })).toBe("Opcional · máx. 2");
    expect(limitLabel({ minSelect: 0, maxSelect: 1 })).toBe("Opcional · elige 1");
  });
});
