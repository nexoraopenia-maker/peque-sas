import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { ILLUSTRATIONS, illustrationFor, illustrationUrl } from "@/lib/menu/illustrations";
import { DEMO_PRODUCTS } from "@/lib/superadmin/pure";
import { showcaseSelection, visualChoices } from "@/lib/menu/composition";

describe("ilustraciones de la carta", () => {
  it("cada ilustración existe y es un SVG sin scripts ni recursos externos", () => {
    for (const i of ILLUSTRATIONS) {
      const path = `public${illustrationUrl(i)}`;
      expect(existsSync(path), path).toBe(true);
      const svg = readFileSync(path, "utf8");
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).not.toMatch(/<script|on\w+=|href=|xlink:|url\((?!#)/i);
    }
  });

  it("los productos de los establecimientos demo tienen su propia ilustración (ninguno cae en la genérica)", () => {
    const got = Object.fromEntries(DEMO_PRODUCTS.map((p) => [p.name, illustrationFor({ name: p.name })]));
    expect(got).toEqual({
      "Gaseosa 500 ml": "gaseosa", "Agua mineral 625 ml": "agua", "Jugo de naranja": "jugo", "Galletas surtidas": "galletas", "Papas fritas": "papas",
      "Chocolate pequeño": "chocolate", "Calcetines antideslizantes": "calcetines", "Bolsa sorpresa de cumpleaños": "bolsa-sorpresa",
    });
  });

  it("los platos de la carta de ejemplo", () => {
    expect(illustrationFor({ name: "Hamburguesa armable", template: "BURGER" })).toBe("hamburguesa");
    expect(illustrationFor({ name: "Pizza personal armable", template: "PIZZA" })).toBe("pizza");
    expect(illustrationFor({ name: "Helado artesanal", template: "ICE_CREAM" })).toBe("helado");
    expect(illustrationFor({ name: "Waffle armable", template: "WAFFLE" })).toBe("waffle");
    expect(illustrationFor({ name: "Malteada armable", template: "SHAKE" })).toBe("malteada");
    expect(illustrationFor({ name: "Postre armable", template: "DESSERT" })).toBe("postre");
    expect(illustrationFor({ name: "Bebida especial", template: "DRINK" })).toBe("bebida");
    expect(illustrationFor({ name: "Café especial", template: "GENERIC" })).toBe("cafe");
  });

  it("el nombre manda sobre la plantilla, la plantilla sobre la categoría y al final hay una genérica", () => {
    expect(illustrationFor({ name: "Helado de café" })).toBe("helado");
    expect(illustrationFor({ name: "Café con leche" })).toBe("cafe");
    expect(illustrationFor({ name: "Té de manzanilla" })).toBe("te");
    expect(illustrationFor({ name: "Inca Kola 1 L" })).toBe("gaseosa");
    expect(illustrationFor({ name: "La especial de la casa", template: "ICE_CREAM" })).toBe("helado");
    expect(illustrationFor({ name: "Especial familiar", categoryName: "Bebidas frías" })).toBe("bebida");
    expect(illustrationFor({ name: "Especial familiar", categoryName: "Cumpleaños" })).toBe("bolsa-sorpresa");
    expect(illustrationFor({ name: "Menú del día" })).toBe("plato");
    expect(illustrationFor({ name: "Combo cumpleañero" })).toBe("combo");
    expect(illustrationFor({ name: "Promo hamburguesa + gaseosa" })).toBe("combo");
    expect(illustrationFor({ name: "Menú infantil" })).toBe("combo");
    expect(illustrationFor({ name: "Especial", categoryName: "Combos y promociones" })).toBe("combo");
  });
});

describe("composición de muestra para la tarjeta", () => {
  const o = (id: string, presetKey: string | null, extra: Partial<{ includedQuantity: number; isAvailable: boolean }> = {}) => ({ id, name: id, priceCents: 0, includedQuantity: 0, maxQuantity: 3, isRequired: false, isAvailable: true, presetKey, ...extra });
  const g = (id: string, options: ReturnType<typeof o>[], minSelect = 0, maxSelect = 3) => ({ id, name: id, minSelect, maxSelect, allowHalves: false, options });
  it("un helado sin nada incluido se dibuja con envase, sabor, salsa y topping (la primera opción disponible de cada grupo)", () => {
    const groups = [g("envase", [o("cono", "ic-cone", { includedQuantity: 1 }), o("vaso", "ic-cup")], 1, 1), g("sabores", [o("vainilla", "ic-vanilla", { isAvailable: false }), o("chocolate", "ic-chocolate")]), g("salsas", [o("caramelo", "ic-sauce-caramel")]), g("extras", [o("sin-dibujo", null)])];
    const v = visualChoices(groups, showcaseSelection(groups)).map((c) => c.preset);
    expect(v).toEqual(["ic-cone", "ic-chocolate", "ic-sauce-caramel"]);   // vainilla agotada no se dibuja; lo que no tiene dibujo no cuenta
  });
  it("no añade nada a un grupo que ya tiene algo incluido", () => {
    const groups = [g("pan", [o("brioche", "bun-brioche", { includedQuantity: 1 }), o("integral", "bun-integral")], 1, 1)];
    expect(showcaseSelection(groups)).toEqual([{ id: "brioche", quantity: 1 }]);
  });
});
