import { presetOf, type FoodPreset } from "./presets";
import { openingSelection, type EngineGroup, type Selection } from "./engine";

/**
 * Composición de MUESTRA para la ilustración de la tarjeta (no es lo que se cobra ni con lo que se abre el plato): lo incluido de serie y, en cada grupo que
 * quedaría vacío, su primera opción disponible con dibujo. Así un helado se ve con su bola, su salsa y su topping, y no como un cono vacío.
 */
export function showcaseSelection(groups: readonly (Omit<EngineGroup, "options"> & { options: (EngineGroup["options"][number] & { presetKey: string | null })[] })[]): Selection[] {
  const sel = openingSelection({ basePriceCents: 0, halfFactor: 0.5, groups: [...groups], conflicts: [] });
  const chosen = new Set(sel.map((s) => s.id));
  for (const g of groups) {
    if (g.options.some((o) => chosen.has(o.id))) continue;
    const first = g.options.find((o) => o.isAvailable && presetOf(o.presetKey));
    if (first) sel.push({ id: first.id, quantity: 1 });
  }
  return sel;
}

/**
 * Dónde va cada ingrediente en el dibujo (V2-6; adaptado del compositor de Nexara). Lo comparten la carta pública y la pantalla del personal.
 * Todo es determinista: la misma elección se dibuja siempre igual. Son ilustraciones de referencia, no fotografías.
 */
export type VisualChoice = { id: string; preset: string | null; quantity: number; placement: "LEFT" | "RIGHT" | null; groupOrder: number };

/** Elecciones visuales a partir de lo elegido: solo lo que tiene dibujo. */
export function visualChoices(groups: readonly { options: readonly { id: string; presetKey: string | null }[] }[], selections: readonly Selection[]): VisualChoice[] {
  const chosen = new Map(selections.map((s) => [s.id, s]));
  return groups.flatMap((g, groupOrder) => g.options.flatMap((o) => { const s = chosen.get(o.id); return !s || s.quantity === 0 || !presetOf(o.presetKey) ? [] : [{ id: o.id, preset: o.presetKey, quantity: s.quantity, placement: s.placement && s.placement !== "WHOLE" ? s.placement : null, groupOrder }]; }));
}

// Encuadres compartidos con las imágenes generadas
export const BURGER_VIEW = 2.7;
export const BURGER_ELEVATION = (18 * Math.PI) / 180;
export const PIZZA_VIEW = 3.4;
export const PIECE_VIEW = 0.62;
export const PIZZA_RADIUS = 1.22;

function random(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}

export type BurgerLayer = { key: string; sprite: string; y: number; height: number };
export function burgerLayers(choices: readonly VisualChoice[]): { layers: BurgerLayer[]; height: number } {
  const bun = choices.find((c) => presetOf(c.preset)?.shape === "bun");
  const bunKey = bun?.preset ?? "bun-brioche";
  type Pending = { order: number; key: string; preset: string; height: number };
  const proteins: Pending[] = [], cheeses: Pending[] = [], rest: Pending[] = [];
  for (const c of choices) {
    const p = presetOf(c.preset);
    if (!p || p.shape === "bun" || p.shape === "size" || p.template !== "BURGER") continue;
    const bucket = p.order === 40 ? proteins : p.order === 45 || p.order === 46 ? cheeses : rest;
    for (let i = 0; i < Math.min(c.quantity, 6); i++) bucket.push({ order: p.order, key: `${c.id}-${i}`, preset: p.key, height: p.height });
  }
  const stack: Pending[] = [];
  for (let i = 0; i < Math.max(proteins.length, cheeses.length); i++) { if (proteins[i]) stack.push({ ...proteins[i]!, order: 40 + i * 0.1 }); if (cheeses[i]) stack.push({ ...cheeses[i]!, order: 40 + i * 0.1 + 0.05 }); }
  stack.push(...rest);
  stack.sort((a, b) => a.order - b.order);
  const bunHeight = presetOf(bunKey)?.height ?? 0.24;
  const layers: BurgerLayer[] = [{ key: "bun-bottom", sprite: `${bunKey}-bottom`, y: 0, height: bunHeight }];
  let y = bunHeight;
  for (const it of stack) { layers.push({ key: it.key, sprite: it.preset, y, height: it.height }); y += it.height; }
  layers.push({ key: "bun-top", sprite: `${bunKey}-top`, y, height: 0.55 });
  return { layers, height: y + 0.55 };
}

export type PizzaItem = { key: string; preset: string; kind: "cover" | "piece"; x: number; z: number; rotation: number; scale: number; half: "LEFT" | "RIGHT" | null };
export function pizzaItems(choices: readonly VisualChoice[]): PizzaItem[] {
  const sorted = [...choices].sort((a, b) => (presetOf(a.preset)?.order ?? 99) - (presetOf(b.preset)?.order ?? 99));
  const items: PizzaItem[] = [];
  for (const c of sorted) {
    const p = presetOf(c.preset);
    if (!p || p.template !== "PIZZA" || p.shape === "dough" || p.shape === "size") continue;
    if (p.shape === "cover") { items.push({ key: c.id, preset: p.key, kind: "cover", half: c.placement, x: 0, z: 0, rotation: 0, scale: 1 }); continue; }
    const whole = p.pieces ?? 10, perPortion = c.placement ? Math.ceil(whole / 2) : whole;
    const total = Math.round(perPortion * (1 + 0.5 * (Math.min(c.quantity, 4) - 1)));
    const next = random(c.id + p.key), turn = next() * Math.PI * 2;
    for (let i = 0; i < total; i++) {
      const radius = PIZZA_RADIUS * 0.93 * Math.sqrt((i + 0.6) / total), angle = turn + i * 2.39996 + (next() - 0.5) * 0.5;
      let x = Math.cos(angle) * radius + (next() - 0.5) * 0.12;
      const z = Math.sin(angle) * radius + (next() - 0.5) * 0.12;
      if (c.placement) x = (c.placement === "LEFT" ? -1 : 1) * Math.max(0.09, Math.abs(x));
      items.push({ key: `${c.id}-${i}`, preset: p.key, kind: "piece", x, z, rotation: next() * Math.PI * 2, scale: 0.86 + next() * 0.28, half: null });
    }
  }
  return items;
}
export const doughOf = (choices: readonly VisualChoice[]) => choices.find((c) => presetOf(c.preset)?.shape === "dough")?.preset ?? "dough-classic";

// ---------- Helado y malteada ----------
export type IceCream = { container: FoodPreset; scoops: FoodPreset[]; sauces: FoodPreset[]; toppings: { preset: FoodPreset; key: string }[]; fruits: FoodPreset[] };
export const MAX_SCOOPS = 5;
export function iceCreamStack(choices: readonly VisualChoice[]): IceCream {
  const container = choices.map((c) => presetOf(c.preset)).find((p) => p?.shape === "container" && p.template === "ICE_CREAM") ?? presetOf("ic-cone")!;
  const by = (shape: FoodPreset["shape"]) => choices.filter((c) => presetOf(c.preset)?.shape === shape && presetOf(c.preset)?.template === "ICE_CREAM").sort((a, b) => presetOf(a.preset)!.order - presetOf(b.preset)!.order);
  const scoops = by("scoop").flatMap((c) => Array.from({ length: Math.min(c.quantity, MAX_SCOOPS) }, () => presetOf(c.preset)!)).slice(0, MAX_SCOOPS);
  return { container, scoops, sauces: by("sauce").map((c) => presetOf(c.preset)!), toppings: by("sprinkle").map((c) => ({ preset: presetOf(c.preset)!, key: c.id })), fruits: by("fruit").map((c) => presetOf(c.preset)!) };
}

// ---------- Waffle ----------
export type WaffleStack = { base: FoodPreset; scoops: FoodPreset[]; fruits: { preset: FoodPreset; n: number }[]; sauces: FoodPreset[]; toppings: { preset: FoodPreset; key: string }[] };
export function waffleStack(choices: readonly VisualChoice[]): WaffleStack {
  const wf = (shape: FoodPreset["shape"]) => choices.filter((c) => presetOf(c.preset)?.shape === shape && presetOf(c.preset)?.template === "WAFFLE").sort((a, b) => presetOf(a.preset)!.order - presetOf(b.preset)!.order);
  const base = choices.map((c) => presetOf(c.preset)).find((p) => p?.template === "WAFFLE" && p.shape === "base") ?? presetOf("wf-classic")!;
  return { base, scoops: wf("scoop").flatMap((c) => Array.from({ length: Math.min(c.quantity, 3) }, () => presetOf(c.preset)!)).slice(0, 3), fruits: wf("fruit").map((c) => ({ preset: presetOf(c.preset)!, n: Math.min(8, 3 + c.quantity * 2) })), sauces: wf("sauce").map((c) => presetOf(c.preset)!), toppings: wf("sprinkle").map((c) => ({ preset: presetOf(c.preset)!, key: c.id })) };
}

// ---------- Tamaño ----------
/** Escala del dibujo según el tamaño elegido (1 si el plato no tiene tamaños). Es solo visual: el precio de cada tamaño lo pone la opción. */
export function sizeScaleOf(choices: readonly VisualChoice[]): number {
  for (const c of choices) { const p = presetOf(c.preset); if (p?.shape === "size" && p.scale) return p.scale; }
  return 1;
}

// ---------- Malteada ----------
export const MAX_FLAVORS = 3;
export type ShakeStack = { container: FoodPreset; liquids: FoodPreset[]; cream: FoodPreset | null; sauces: FoodPreset[]; toppings: { preset: FoodPreset; key: string }[]; fruits: FoodPreset[] };
export function shakeStack(choices: readonly VisualChoice[]): ShakeStack {
  const by = (shape: FoodPreset["shape"]) => choices.filter((c) => presetOf(c.preset)?.shape === shape && presetOf(c.preset)?.template === "SHAKE").sort((a, b) => presetOf(a.preset)!.order - presetOf(b.preset)!.order);
  const container = choices.map((c) => presetOf(c.preset)).find((p) => p?.shape === "container" && p.template === "SHAKE") ?? presetOf("sh-glass")!;
  return { container, liquids: by("liquid").map((c) => presetOf(c.preset)!).slice(0, MAX_FLAVORS), cream: by("cream").map((c) => presetOf(c.preset)!)[0] ?? null, sauces: by("sauce").map((c) => presetOf(c.preset)!), toppings: by("sprinkle").map((c) => ({ preset: presetOf(c.preset)!, key: c.id })), fruits: by("fruit").map((c) => presetOf(c.preset)!) };
}

// ---------- Postre ----------
export const MAX_DESSERT_SCOOPS = 3;
export type DessertStack = { base: FoodPreset | null; scoops: FoodPreset[]; sauces: FoodPreset[]; fruits: { preset: FoodPreset; n: number }[]; cream: boolean; toppings: { preset: FoodPreset; key: string }[] };
export function dessertStack(choices: readonly VisualChoice[]): DessertStack {
  const by = (shape: FoodPreset["shape"]) => choices.filter((c) => presetOf(c.preset)?.shape === shape && presetOf(c.preset)?.template === "DESSERT").sort((a, b) => presetOf(a.preset)!.order - presetOf(b.preset)!.order);
  return { base: by("base").map((c) => presetOf(c.preset)!)[0] ?? null, scoops: by("scoop").flatMap((c) => Array.from({ length: Math.min(c.quantity, MAX_DESSERT_SCOOPS) }, () => presetOf(c.preset)!)).slice(0, MAX_DESSERT_SCOOPS),
    sauces: by("sauce").map((c) => presetOf(c.preset)!), fruits: by("fruit").map((c) => ({ preset: presetOf(c.preset)!, n: Math.min(7, 2 + c.quantity * 2) })), cream: by("cream").length > 0, toppings: by("sprinkle").map((c) => ({ preset: presetOf(c.preset)!, key: c.id })) };
}

// ---------- Bebida o especial ----------
export type DrinkStack = { container: FoodPreset; liquids: FoodPreset[]; ice: boolean; foam: FoodPreset | null; whipped: boolean; syrups: FoodPreset[]; spice: FoodPreset | null; garnish: FoodPreset[]; hot: boolean };
export function drinkStack(choices: readonly VisualChoice[]): DrinkStack {
  const by = (shape: FoodPreset["shape"]) => choices.filter((c) => presetOf(c.preset)?.shape === shape && presetOf(c.preset)?.template === "DRINK").sort((a, b) => presetOf(a.preset)!.order - presetOf(b.preset)!.order).map((c) => presetOf(c.preset)!);
  const container = by("container")[0] ?? presetOf("dr-glass")!;
  const creams = by("cream");
  return { container, liquids: by("liquid").slice(0, 2), ice: by("ice").length > 0 && container.key !== "dr-cup", foam: creams.find((p) => p.key === "dr-foam") ?? null, whipped: creams.some((p) => p.key === "dr-whipped"), syrups: by("sauce"), spice: by("sprinkle")[0] ?? null, garnish: by("fruit"), hot: container.key === "dr-cup" };
}

/** Puntos repartidos de forma estable dentro de un círculo (para grageas, frutas y trozos). */
export function scatter(seed: string, n: number, radius: number): { x: number; y: number; r: number }[] {
  const next = random(seed);
  return Array.from({ length: n }, (_, i) => { const a = next() * Math.PI * 2, d = Math.sqrt((i + 0.5) / n) * radius * (0.75 + next() * 0.25); return { x: Math.cos(a) * d, y: Math.sin(a) * d, r: next() * 360 }; });
}
export const isDrawable = (t: string) => t === "BURGER" || t === "PIZZA" || t === "ICE_CREAM" || t === "WAFFLE" || t === "SHAKE" || t === "DESSERT" || t === "DRINK";
