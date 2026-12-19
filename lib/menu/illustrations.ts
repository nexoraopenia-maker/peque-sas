import type { Template } from "./presets";

/**
 * Ilustraciones propias de la carta (`public/food/illustrations`). Se usan cuando un producto no tiene foto, así la carta nunca muestra cajas vacías.
 * Son dibujos de referencia, no fotografías. La elección es automática: primero el nombre, después la plantilla y al final la categoría.
 */
export const ILLUSTRATIONS = [
  "cafe", "te", "helado", "agua", "gaseosa", "jugo", "galletas", "chocolate", "papas", "bolsa-sorpresa", "calcetines",
  "hamburguesa", "pizza", "waffle", "malteada", "postre", "bebida", "sandwich", "regalo", "juguete", "plato", "combo",
] as const;
export type Illustration = (typeof ILLUSTRATIONS)[number];

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// El orden importa: lo más específico primero («helado de café» es helado; «café con leche» es café).
const BY_NAME: [RegExp, Illustration][] = [
  [/\bcombo|\bpromo\b|\bpack\b|\bmenu infantil|\bcajita|\bduo\b|\btrio\b/, "combo"],
  [/\bbolsa(s)? sorpresa|\bsorpresa\b|\bpinata|\bcotillon/, "bolsa-sorpresa"],
  [/\bcalcet|\bmedias\b/, "calcetines"],
  [/\bhelad|\bice ?cream|\bpaleta helada|\bsundae|\bcono\b/, "helado"],
  [/\bmalteada|\bbatido|\bmilk ?shake|\bfrappe|\bfrappuccino/, "malteada"],
  [/\bwaffle|\bgofre/, "waffle"],
  [/\bhamburgues|\bburger/, "hamburguesa"],
  [/\bpizza/, "pizza"],
  [/\bsandwich|\bsanguch|\bbutifarra|\btriple\b|\bempanada|\bhot ?dog/, "sandwich"],
  [/\bgalleta|\bcookie|\balfajor/, "galletas"],
  [/\bchocolate|\bchocolatina|\bbombon|\bsublime|\btriangulo\b/, "chocolate"],
  [/\bpapas?\b|\bpapitas|\bchips|\bcanchita|\bpopcorn|\bpiqueo|\bsnack/, "papas"],
  [/\btorta|\bpastel|\bbrownie|\bcheesecake|\bflan|\bpostre|\bkeke|\bcupcake|\bmazamorra|\barroz con leche|\bpie\b|\bdona|\bdonut/, "postre"],
  [/\bagua\b|\bagua mineral|\bsan mateo|\bcielo\b/, "agua"],
  [/\bgaseosa|\bsoda\b|\bcola\b|\binca ?kola|\bcoca|\bsprite|\bfanta|\bpepsi|\bguarana|\bkola\b/, "gaseosa"],
  [/\bjugo|\bzumo|\blimonada|\bnaranjada|\bchicha|\bmaracuya|\bsmoothie|\bfresa con leche|\bemoliente/, "jugo"],
  [/\bcafe|\bespresso|\bexpreso|\bcapuc|\bcappuc|\blatte|\bamericano\b|\bmokaccino|\bmocha/, "cafe"],
  [/\bte\b|\binfusion|\bmanzanilla|\banis\b|\bmate\b|\bhierba luisa/, "te"],
  [/\bbebida|\brefresco|\bcoctel|\bmocktail|\bfrozen/, "bebida"],
  [/\bjuguete|\bpelota|\bglobo|\bpeluche|\bcarrito|\bmunec|\bslime|\bplastilina/, "juguete"],
  [/\bregalo|\bkit\b|\bcaja\b|\bsouvenir|\brecuerdo/, "regalo"],
];

const BY_TEMPLATE: Partial<Record<Template, Illustration>> = { BURGER: "hamburguesa", PIZZA: "pizza", ICE_CREAM: "helado", WAFFLE: "waffle", SHAKE: "malteada", DESSERT: "postre", DRINK: "bebida" };

const BY_CATEGORY: [RegExp, Illustration][] = [
  [/\bhelad/, "helado"], [/\bpostre|\bdulce|\bpasteler/, "postre"], [/\bcafe|\bcafeteria/, "cafe"],
  [/\bbebida|\brefresco|\bjugo/, "bebida"], [/\bsnack|\bpiqueo|\bgolosina|\bsnacks/, "papas"],
  [/\bhamburgues/, "hamburguesa"], [/\bpizza/, "pizza"], [/\bsandwich|\bsanguch/, "sandwich"],
  [/\bcombo|\bpromo/, "combo"], [/\bcumple|\bfiesta|\bevento/, "bolsa-sorpresa"], [/\bjuguete|\bjuego/, "juguete"], [/\baccesorio|\btienda|\bregalo/, "regalo"],
];

export function illustrationFor(p: { name: string; template?: Template | null; categoryName?: string | null }): Illustration {
  const name = norm(p.name);
  for (const [re, ill] of BY_NAME) if (re.test(name)) return ill;
  const byTemplate = p.template ? BY_TEMPLATE[p.template] : undefined;
  if (byTemplate) return byTemplate;
  const cat = norm(p.categoryName);
  for (const [re, ill] of BY_CATEGORY) if (re.test(cat)) return ill;
  return "plato";
}

export const illustrationUrl = (i: Illustration) => `/food/illustrations/${i}.svg`;
