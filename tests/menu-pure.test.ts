import { describe, expect, it } from "vitest";
import { blockedBy, consumptionOf, defaultSelection, evaluate, openingSelection, selectionKey, setPlacement, setQuantity, summarize, toggleOption, type EngineConfig } from "@/lib/menu/engine";
import { burgerLayers, dessertStack, drinkStack, iceCreamStack, pizzaItems, scatter, shakeStack, sizeScaleOf, visualChoices, waffleStack, type VisualChoice } from "@/lib/menu/composition";
import { FOOD_PRESETS, SIZE_SCALE, TEMPLATES, TEMPLATES_0032, TEMPLATE_LABEL, isTemplate, presetOf, presetsFor, thumbnailOf } from "@/lib/menu/presets";
import { composeItemNote, consumeQtyOf, freeNoteOf, orderOptionRows } from "@/lib/menu/order-rows";
import { onColor } from "@/lib/menu/color";
import { existsSync } from "node:fs";

const opt = (id: string, name: string, o: Partial<EngineConfig["groups"][number]["options"][number]> = {}) => ({ id, name, priceCents: 0, includedQuantity: 0, maxQuantity: 1, isRequired: false, isAvailable: true, ...o });
const burger: EngineConfig = {
  basePriceCents: 1800, halfFactor: 0.5, conflicts: [["onion", "caramel"]],
  groups: [
    { id: "g-pan", name: "Pan", minSelect: 1, maxSelect: 1, allowHalves: false, options: [opt("brioche", "Brioche", { includedQuantity: 1 }), opt("sesame", "Ajonjolí", { priceCents: 100 })] },
    { id: "g-prot", name: "Proteína", minSelect: 1, maxSelect: 1, allowHalves: false, options: [opt("beef", "Carne", { includedQuantity: 1, maxQuantity: 3, priceCents: 600 }), opt("chicken", "Pollo", { includedQuantity: 1, maxQuantity: 3, priceCents: 600 })] },
    { id: "g-ext", name: "Extras", minSelect: 0, maxSelect: 2, allowHalves: false, options: [opt("bacon", "Tocino", { priceCents: 400, maxQuantity: 3 }), opt("egg", "Huevo", { priceCents: 250 }), opt("caramel", "Cebolla caramelizada", { priceCents: 150 })] },
    { id: "g-veg", name: "Vegetales", minSelect: 0, maxSelect: 5, allowHalves: false, options: [opt("lettuce", "Lechuga", { includedQuantity: 1 }), opt("onion", "Cebolla", { includedQuantity: 1 }), opt("req", "Pepinillo", { includedQuantity: 1, isRequired: true })] },
  ],
};
const sel = (...ids: (string | [string, number])[]) => ids.map((x) => (Array.isArray(x) ? { id: x[0], quantity: x[1] } : { id: x, quantity: 1 }));

describe("motor de precio y reglas", () => {
  it("lo de serie no cuesta extra; quitar lo incluido se anota como «Sin …» y no cambia el precio", () => {
    const d = defaultSelection(burger);
    expect(d.map((s) => s.id).sort()).toEqual(["beef", "brioche", "lettuce", "onion", "req"].sort());
    expect(evaluate(burger, d, "Hamburguesa")).toMatchObject({ unitPriceCents: 1800, errors: [] });
    const noLettuce = evaluate(burger, d.filter((s) => s.id !== "lettuce"), "Hamburguesa");
    expect(noLettuce.unitPriceCents).toBe(1800); expect(noLettuce.rows.find((r) => r.isRemoval)).toMatchObject({ optionName: "Sin Lechuga", priceCents: 0 });
  });
  it("extras con cantidad, unidades sobre las incluidas y cambio de opción en grupos excluyentes", () => {
    const d = defaultSelection(burger);
    const ev = evaluate(burger, [...setQuantity(d, "beef", 3), { id: "bacon", quantity: 2 }, { id: "egg", quantity: 1 }], "H");
    expect(ev.unitPriceCents).toBe(1800 + 2 * 600 + 2 * 400 + 250);                // 2 carnes extra + 2 tocinos + huevo
    expect(ev.errors).toEqual([]);
    const sw = toggleOption(burger, d, "chicken");
    expect(sw.some((s) => s.id === "beef")).toBe(false); expect(sw.some((s) => s.id === "chicken")).toBe(true);
    expect(evaluate(burger, sw, "H").unitPriceCents).toBe(1800);                    // el pollo también viene incluido en su grupo
    expect(evaluate(burger, toggleOption(burger, d, "sesame"), "H").unitPriceCents).toBe(1900);
  });
  it("rechaza lo que rompe las reglas: mínimo, máximo, cantidad, obligatorios, opciones desconocidas o repetidas, sin stock", () => {
    const d = defaultSelection(burger);
    const codes = (s: ReturnType<typeof sel>, cfg = burger) => evaluate(cfg, s, "H").errors.map((e) => e.code);
    expect(codes(d.filter((s) => s.id !== "brioche"))).toContain("MIN");
    expect(codes([...d, { id: "sesame", quantity: 1 }])).toContain("MAX");
    expect(codes([...d, { id: "bacon", quantity: 1 }, { id: "egg", quantity: 1 }, { id: "caramel", quantity: 1 }])).toContain("MAX");
    expect(codes(setQuantity(d, "beef", 4))).toContain("QUANTITY"); expect(codes(setQuantity(d, "beef", 1.5))).toContain("QUANTITY");
    expect(codes(d.filter((s) => s.id !== "req"))).toContain("REQUIRED");
    expect(codes([...d, { id: "inventada", quantity: 1 }])).toContain("UNKNOWN"); expect(codes([...d, d[0]!])).toContain("UNKNOWN");
    expect(codes([...d, { id: "bacon", quantity: 1 }, { id: "caramel", quantity: 1 }])).toContain("CONFLICT");        // cebolla ya viene de serie
    const out: EngineConfig = { ...burger, groups: burger.groups.map((g) => ({ ...g, options: g.options.map((o) => (o.id === "bacon" ? { ...o, isAvailable: false } : o)) })) };
    expect(codes([...d, { id: "bacon", quantity: 1 }], out)).toContain("UNAVAILABLE");
    expect(blockedBy(out, d, "bacon")).toEqual({ reason: "SOLD_OUT" });
    expect(blockedBy(burger, d, "caramel")).toEqual({ reason: "CONFLICT", other: "Cebolla" });
    expect(blockedBy({ ...burger, conflicts: [] }, [...d, { id: "bacon", quantity: 1 }, { id: "egg", quantity: 1 }], "caramel")).toEqual({ reason: "MAX", max: 2 });
    expect(blockedBy(burger, d, "bacon")).toBeNull();
  });
  it("el servidor nunca confía en el precio del navegador: el total sale solo de ids y cantidades y se calcula en céntimos enteros", () => {
    const ev = evaluate(burger, [...defaultSelection(burger), { id: "bacon", quantity: 3 }], "H");
    expect(Number.isInteger(ev.unitPriceCents)).toBe(true); expect(ev.unitPriceCents).toBe(1800 + 3 * 400);
    expect(evaluate(burger, [...defaultSelection(burger), { id: "bacon", quantity: 0 }], "H").unitPriceCents).toBe(1800);          // cantidad 0 = no elegida
  });
  it("mitades de pizza: precio proporcional, solo en grupos que las admiten y los conflictos de mitades distintas no se tocan", () => {
    const pizza: EngineConfig = { basePriceCents: 2400, halfFactor: 0.5, conflicts: [["pep", "ham"]], groups: [{ id: "g", name: "Ingredientes", minSelect: 0, maxSelect: 5, allowHalves: true, options: [opt("pep", "Pepperoni", { priceCents: 400 }), opt("ham", "Jamón", { priceCents: 300 })] }, { id: "q", name: "Quesos", minSelect: 0, maxSelect: 2, allowHalves: false, options: [opt("extra", "Extra queso", { priceCents: 400 })] }] };
    expect(evaluate(pizza, [{ id: "pep", quantity: 1, placement: "LEFT" }], "P")).toMatchObject({ unitPriceCents: 2600, errors: [] });
    expect(evaluate(pizza, [{ id: "pep", quantity: 1, placement: "LEFT" }, { id: "ham", quantity: 1, placement: "RIGHT" }], "P")).toMatchObject({ unitPriceCents: 2400 + 200 + 150, errors: [] });
    expect(evaluate(pizza, [{ id: "pep", quantity: 1 }, { id: "ham", quantity: 1, placement: "RIGHT" }], "P").errors.map((e) => e.code)).toContain("CONFLICT");
    expect(evaluate(pizza, [{ id: "extra", quantity: 1, placement: "LEFT" }], "P").errors.map((e) => e.code)).toContain("HALF");
    expect(setPlacement(sel("pep"), "pep", "RIGHT")[0]!.placement).toBe("RIGHT");
  });
  it("apertura del configurador: lo de serie y lo único posible; resumen para cocina y huella del carrito", () => {
    const one: EngineConfig = { basePriceCents: 100, halfFactor: 0.5, conflicts: [], groups: [{ id: "g", name: "Tamaño", minSelect: 1, maxSelect: 1, allowHalves: false, options: [opt("solo", "Único")] }] };
    expect(openingSelection(one)).toEqual([{ id: "solo", quantity: 1 }]);
    const ev = evaluate(burger, [...defaultSelection(burger).filter((s) => s.id !== "onion"), { id: "bacon", quantity: 2 }], "H");
    expect(summarize(ev.rows)).toBe("Sin Cebolla · Tocino ×2");
    expect(summarize(Array.from({ length: 30 }, (_, i) => ({ optionId: `o${i}`, groupName: "g", optionName: `Opción número ${i}`, priceCents: 100, quantity: 2, isRemoval: false, placement: null })), 60).length).toBeLessThanOrEqual(60);
    expect(selectionKey(sel("b", "a"))).toBe(selectionKey(sel("a", "b"))); expect(selectionKey(sel(["a", 2]))).not.toBe(selectionKey(sel("a")));
  });
  it("consumo de insumos: solo lo elegido, agrupado por insumo, con la cantidad por unidad; lo quitado no descuenta y la mitad descuenta la mitad (hacia arriba)", () => {
    const consume = new Map([["beef", { productId: "carne", qty: 1 }], ["bacon", { productId: "tocino", qty: 2 }], ["egg", { productId: "huevo", qty: 1 }], ["lettuce", { productId: "lechuga", qty: 1 }]]);
    const ev = evaluate(burger, [...defaultSelection(burger).filter((s) => s.id !== "lettuce"), { id: "bacon", quantity: 3 }], "H");
    expect(consumptionOf(ev.rows, consume).sort((a, b) => a.productId.localeCompare(b.productId))).toEqual([{ productId: "carne", quantity: 1 }, { productId: "tocino", quantity: 6 }]);
    expect(consumptionOf([{ optionId: "bacon", groupName: "g", optionName: "Tocino", priceCents: 0, quantity: 1, isRemoval: false, placement: "LEFT" }], new Map([["bacon", { productId: "tocino", qty: 3 }]]))).toEqual([{ productId: "tocino", quantity: 2 }]);
  });
});

describe("composición del dibujo", () => {
  const groups = [{ options: [{ id: "bun", presetKey: "bun-sesame" }, { id: "bf", presetKey: "beef" }, { id: "ch", presetKey: "cheddar" }, { id: "lt", presetKey: "lettuce" }, { id: "x", presetKey: null }] }];
  it("solo se dibuja lo elegido y lo que tiene dibujo", () => {
    const v = visualChoices(groups, [{ id: "bf", quantity: 2 }, { id: "x", quantity: 1 }, { id: "ch", quantity: 0 }, { id: "lt", quantity: 1, placement: "WHOLE" }]);
    expect(v.map((c) => c.id)).toEqual(["bf", "lt"]); expect(v[0]!.quantity).toBe(2);
  });
  it("hamburguesa: pan abajo y arriba, carne y queso intercalados y alturas que se acumulan", () => {
    const { layers, height } = burgerLayers(visualChoices(groups, [{ id: "bun", quantity: 1 }, { id: "bf", quantity: 2 }, { id: "ch", quantity: 2 }, { id: "lt", quantity: 1 }]));
    expect(layers[0]!.sprite).toBe("bun-sesame-bottom"); expect(layers.at(-1)!.sprite).toBe("bun-sesame-top");
    expect(layers.map((l) => l.sprite).slice(1, -1)).toEqual(["lettuce", "beef", "cheddar", "beef", "cheddar"]);
    expect(height).toBeCloseTo(0.24 + 0.1 + 0.25 + 0.045 + 0.25 + 0.045 + 0.55, 5);
    expect(burgerLayers([]).layers.length).toBe(2);                       // sin elegir nada: solo el pan por defecto
  });
  it("pizza: trozos repartidos de forma estable, mitades de un solo lado y cubiertas completas o a la mitad", () => {
    const p = [{ id: "m", preset: "pizza-mozzarella", quantity: 1, placement: null, groupOrder: 0 }, { id: "pe", preset: "pepperoni", quantity: 1, placement: "LEFT" as const, groupOrder: 1 }];
    const a = pizzaItems(p), b = pizzaItems(p);
    expect(a).toEqual(b);
    expect(a.filter((i) => i.kind === "cover")).toHaveLength(1);
    const pieces = a.filter((i) => i.kind === "piece"); expect(pieces).toHaveLength(7);               // 14 trozos enteros → 7 en media pizza
    expect(pieces.every((i) => i.x < 0)).toBe(true);
    expect(pizzaItems([{ ...p[1]!, placement: null, quantity: 2 }]).filter((i) => i.kind === "piece")).toHaveLength(21);
  });
  it("helado y waffle: envase, bolas (máximo 5 y 3), salsas, toppings y frutas ordenados", () => {
    const ic = iceCreamStack([{ id: "c", preset: "ic-cup", quantity: 1, placement: null, groupOrder: 0 }, { id: "v", preset: "ic-vanilla", quantity: 4, placement: null, groupOrder: 1 }, { id: "ch", preset: "ic-chocolate", quantity: 3, placement: null, groupOrder: 1 }, { id: "s", preset: "ic-sauce-caramel", quantity: 1, placement: null, groupOrder: 2 }, { id: "g", preset: "ic-sprinkles", quantity: 1, placement: null, groupOrder: 3 }, { id: "ce", preset: "ic-cherry", quantity: 1, placement: null, groupOrder: 4 }]);
    expect(ic.container.key).toBe("ic-cup"); expect(ic.scoops).toHaveLength(5); expect(ic.sauces).toHaveLength(1); expect(ic.toppings).toHaveLength(1); expect(ic.fruits).toHaveLength(1);
    expect(iceCreamStack([]).container.key).toBe("ic-cone");
    const wf = waffleStack([{ id: "b", preset: "wf-chocolate", quantity: 1, placement: null, groupOrder: 0 }, { id: "i", preset: "wf-icecream-vanilla", quantity: 5, placement: null, groupOrder: 1 }, { id: "f", preset: "wf-strawberry", quantity: 1, placement: null, groupOrder: 2 }]);
    expect(wf.base.key).toBe("wf-chocolate"); expect(wf.scoops).toHaveLength(3); expect(wf.fruits[0]!.n).toBe(5);
    expect(waffleStack([]).base.key).toBe("wf-classic");
    const sc = scatter("semilla", 10, 30);
    expect(sc).toEqual(scatter("semilla", 10, 30)); expect(sc.every((p) => Math.hypot(p.x, p.y) <= 30)).toBe(true);
  });
});

describe("dibujos disponibles", () => {
  it("cada dibujo de hamburguesa y pizza tiene su imagen en public/food/layers; helado y waffle se dibujan con SVG (traen color)", () => {
    for (const p of FOOD_PRESETS) {
      if (p.shape === "size") expect(p.scale, p.key).toBeGreaterThan(0);                                      // el tamaño no se dibuja: solo escala
      else if (p.template === "BURGER" || p.template === "PIZZA") {
        const files = p.shape === "bun" ? [`${p.key}-top`, `${p.key}-bottom`] : [p.key];
        for (const f of files) expect(existsSync(`public/food/layers/${f}.webp`), f).toBe(true);
      } else expect(p.color, p.key).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(new Set(FOOD_PRESETS.map((p) => p.key)).size).toBe(FOOD_PRESETS.length);
    expect(presetsFor("ICE_CREAM").length).toBeGreaterThan(10); expect(presetsFor("WAFFLE").length).toBeGreaterThan(8);
    expect(presetOf("beef")?.label).toBe("Carne de res"); expect(presetOf("nada")).toBeNull();
    expect(thumbnailOf("bun-brioche")).toBe("/food/layers/bun-brioche-top.webp"); expect(thumbnailOf("ic-vanilla")).toBeNull(); expect(thumbnailOf(null)).toBeNull();
    // toda miniatura que se pide existe en public/ (regresión: los tamaños de pizza pedían pz-size-*.webp, que no existe → 404 en la carta)
    expect(thumbnailOf("pz-size-m")).toBeNull();
    for (const p of FOOD_PRESETS) { const t = thumbnailOf(p.key); if (t) expect(existsSync(`public${t}`), t).toBe(true); }
  });
  it("el texto sobre el color del local es legible (negro sobre claros, blanco sobre oscuros)", () => {
    expect(onColor("#ffffff")).toBe("#000000"); expect(onColor("#f59e0b")).toBe("#000000"); expect(onColor("#0f766e")).toBe("#ffffff"); expect(onColor("#000000")).toBe("#ffffff"); expect(onColor("mal")).toBe("#ffffff");
  });
});

const vc = (preset: string, quantity = 1, placement: VisualChoice["placement"] = null): VisualChoice => ({ id: `${preset}-id`, preset, quantity, placement, groupOrder: 0 });

describe("Food Experience 5D: plantillas nuevas y tamaños", () => {
  it("hay ocho plantillas, todas con etiqueta; las tres nuevas son las que exigen la migración 0032", () => {
    expect([...TEMPLATES]).toEqual(["GENERIC", "BURGER", "PIZZA", "ICE_CREAM", "WAFFLE", "SHAKE", "DESSERT", "DRINK"]);
    for (const t of TEMPLATES) expect(TEMPLATE_LABEL[t], t).toBeTruthy();
    expect([...TEMPLATES_0032]).toEqual(["SHAKE", "DESSERT", "DRINK"]);
    expect(isTemplate("SHAKE")).toBe(true); expect(isTemplate("HOLOGRAMA")).toBe(false);
  });
  it("cada plantilla dibujable tiene sus tres tamaños y un catálogo propio de ingredientes con color", () => {
    for (const t of TEMPLATES.filter((x) => x !== "GENERIC")) {
      const sizes = presetsFor(t).filter((p) => p.shape === "size");
      expect(sizes.map((p) => p.scale), t).toEqual([SIZE_SCALE.s, SIZE_SCALE.m, SIZE_SCALE.l]);
    }
    for (const t of ["SHAKE", "DESSERT", "DRINK"] as const) { const own = presetsFor(t).filter((p) => p.shape !== "size"); expect(own.length, t).toBeGreaterThan(10); for (const p of own) expect(p.color, p.key).toMatch(/^#[0-9a-f]{6}$/i); }
    expect(SIZE_SCALE.s).toBeLessThan(SIZE_SCALE.m); expect(SIZE_SCALE.m).toBeLessThan(SIZE_SCALE.l);
  });
  it("el tamaño elegido escala el dibujo (sin tamaño = 1) y NO cuenta como ingrediente en hamburguesa ni pizza", () => {
    expect(sizeScaleOf([])).toBe(1); expect(sizeScaleOf([vc("sh-size-s")])).toBe(0.8); expect(sizeScaleOf([vc("ds-size-l")])).toBe(1); expect(sizeScaleOf([vc("dr-size-m")])).toBe(0.9);
    const base = burgerLayers([vc("bun-brioche"), vc("beef")]), withSize = burgerLayers([vc("bun-brioche"), vc("beef"), vc("bg-size-l")]);
    expect(withSize.layers.length).toBe(base.layers.length); expect(withSize.height).toBe(base.height);
    expect(pizzaItems([vc("dough-classic"), vc("pizza-mozzarella"), vc("pz-size-m")]).length).toBe(pizzaItems([vc("dough-classic"), vc("pizza-mozzarella")]).length);
  });
  it("malteada: vaso, hasta 3 sabores en capas, crema, salsas, toppings y frutas; sin nada elegido cae al vaso alto", () => {
    const s = shakeStack([vc("sh-goblet"), vc("sh-chocolate"), vc("sh-vanilla"), vc("sh-strawberry"), vc("sh-lucuma"), vc("sh-whipped"), vc("sh-sauce-caramel"), vc("sh-sprinkles"), vc("sh-cherry")]);
    expect(s.container.key).toBe("sh-goblet"); expect(s.liquids).toHaveLength(3); expect(s.liquids.map((p) => p.key)).toEqual(["sh-vanilla", "sh-chocolate", "sh-strawberry"]);   // por orden del catálogo, tope 3
    expect(s.cream?.key).toBe("sh-whipped"); expect(s.sauces).toHaveLength(1); expect(s.toppings).toHaveLength(1); expect(s.fruits).toHaveLength(1);
    const e = shakeStack([]); expect(e.container.key).toBe("sh-glass"); expect(e.liquids).toEqual([]); expect(e.cream).toBeNull();
    expect(shakeStack([vc("ic-vanilla"), vc("dr-glass")]).liquids).toEqual([]);              // ingredientes de otra plantilla no se mezclan
  });
  it("postre: base única, hasta 3 bolas de helado, salsas, frutas con cantidad, crema y toppings", () => {
    const d = dessertStack([vc("ds-cheesecake"), vc("ds-brownie"), vc("ds-scoop-vanilla", 5), vc("ds-scoop-chocolate", 2), vc("ds-sauce-caramel"), vc("ds-strawberry", 2), vc("ds-whipped"), vc("ds-nuts")]);
    expect(d.base?.key).toBe("ds-cheesecake" /* el grupo es excluyente: si llegaran dos, vale la primera elegida */); expect(d.scoops).toHaveLength(3); expect(d.sauces).toHaveLength(1); expect(d.fruits[0]!.n).toBe(6); expect(d.cream).toBe(true); expect(d.toppings).toHaveLength(1);
    const e = dessertStack([]); expect(e.base).toBeNull(); expect(e.scoops).toEqual([]); expect(e.cream).toBe(false);
  });
  it("bebida: taza caliente sin hielo; vaso frío con hielo, espuma o crema, jarabes, especia y adornos", () => {
    const cold = drinkStack([vc("dr-tall"), vc("dr-orange"), vc("dr-ice"), vc("dr-foam"), vc("dr-syrup-caramel"), vc("dr-cinnamon"), vc("dr-lemon"), vc("dr-mint")]);
    expect(cold.container.key).toBe("dr-tall"); expect(cold.ice).toBe(true); expect(cold.hot).toBe(false); expect(cold.foam?.key).toBe("dr-foam"); expect(cold.whipped).toBe(false); expect(cold.syrups).toHaveLength(1); expect(cold.spice?.key).toBe("dr-cinnamon"); expect(cold.garnish).toHaveLength(2);
    const hot = drinkStack([vc("dr-cup"), vc("dr-coffee"), vc("dr-ice"), vc("dr-whipped")]);
    expect(hot.hot).toBe(true); expect(hot.ice).toBe(false); expect(hot.whipped).toBe(true);        // una taza caliente nunca lleva hielo
    expect(drinkStack([]).container.key).toBe("dr-glass"); expect(drinkStack([vc("dr-lemonade"), vc("dr-chicha"), vc("dr-orange")]).liquids).toHaveLength(2);
  });
  it("visualChoices ignora lo que no tiene dibujo y respeta cantidades y mitades", () => {
    const groups = [{ options: [{ id: "a", presetKey: "sh-vanilla" }, { id: "b", presetKey: null }, { id: "c", presetKey: "no-existe" }] }];
    expect(visualChoices(groups, [{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }, { id: "c", quantity: 1 }])).toEqual([{ id: "a", preset: "sh-vanilla", quantity: 2, placement: null, groupOrder: 0 }]);
  });
});

describe("Food Experience 5D: filas de pedido y nota de cocina", () => {
  const rows = [
    { optionId: "o1", groupName: "Sabor", optionName: "Chocolate", priceCents: 100, quantity: 2, isRemoval: false, placement: null },
    { optionId: "o2", groupName: "Extras", optionName: "Sin Hielo", priceCents: 0, quantity: 1, isRemoval: true, placement: null },
    { optionId: "o3", groupName: "Ingredientes", optionName: "Pepperoni", priceCents: 200, quantity: 3, isRemoval: false, placement: "LEFT" as const },
    { optionId: "o4", groupName: "Tamaño", optionName: "Grande", priceCents: 300, quantity: 1, isRemoval: false, placement: null },
  ];
  const consume = new Map([["o1", { productId: "ins-choc", qty: 1 }], ["o2", { productId: "ins-hielo", qty: 1 }], ["o3", { productId: "ins-pep", qty: 3 }]]);
  it("lo quitado no descuenta; una mitad descuenta la mitad (hacia arriba, mínimo 1); sin insumo no descuenta", () => {
    const r = orderOptionRows(rows, consume);
    expect(r.map((x) => [x.optionId, x.consumeProductId, x.consumeQty])).toEqual([["o1", "ins-choc", 2], ["o2", null, 0], ["o3", "ins-pep", 5], ["o4", null, 0]]);
    expect(consumeQtyOf({ quantity: 1, isRemoval: false, placement: "RIGHT" }, 1)).toBe(1);        // 0.5 → 1
  });
  it("las filas guardadas descuentan lo MISMO que calcula el motor (una sola verdad)", () => {
    const fromRows = orderOptionRows(rows, consume).filter((x) => x.consumeProductId).map((x) => [x.consumeProductId, x.consumeQty]).sort();
    const fromEngine = consumptionOf(rows, consume).map((x) => [x.productId, x.quantity]).sort();
    expect(fromRows).toEqual(fromEngine);
  });
  it("la nota del ítem cabe en 120 caracteres: el resumen se recorta antes que la nota del mozo, y la nota libre se recupera", () => {
    expect(composeItemNote("Sin Cebolla · Tocino", null)).toBe("Sin Cebolla · Tocino");
    expect(composeItemNote("", null)).toBeNull(); expect(composeItemNote("", "sin sal")).toBe("Nota: sin sal");
    const n = composeItemNote("x".repeat(118), "sin prisa por favor");
    expect(n!.length).toBeLessThanOrEqual(120); expect(n!.endsWith(" · Nota: sin prisa por favor")).toBe(true); expect(n).toContain("…");
    expect(composeItemNote("a".repeat(300), "n".repeat(200))!.length).toBeLessThanOrEqual(120);
    expect(freeNoteOf(composeItemNote("Sin Cebolla", "sin prisa"))).toBe("sin prisa"); expect(freeNoteOf("Sin Cebolla")).toBeNull(); expect(freeNoteOf(null)).toBeNull(); expect(freeNoteOf("Nota: sola")).toBe("sola");
    expect(freeNoteOf("sin Nota: cebolla")).toBeNull();          // una palabra dentro del texto no es una nota
  });
});
