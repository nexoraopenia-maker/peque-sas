/**
 * Ingredientes que la aplicación sabe dibujar sola, sin que el local suba nada (V2-6). Hamburguesa y pizza usan las capas de imagen ya generadas
 * (`public/food/layers`, adaptadas del motor Food Experience de Nexara); helado y waffle se dibujan con SVG propio. Son ilustraciones de referencia,
 * NO fotografías: el plato real puede verse distinto.
 */
export const TEMPLATES = ["GENERIC", "BURGER", "PIZZA", "ICE_CREAM", "WAFFLE", "SHAKE", "DESSERT", "DRINK"] as const;
export type Template = (typeof TEMPLATES)[number];
export const TEMPLATE_LABEL: Record<Template, string> = { GENERIC: "Lista de opciones (sin dibujo)", BURGER: "Hamburguesa (capas)", PIZZA: "Pizza (vista superior)", ICE_CREAM: "Helado (bolas y toppings)", WAFFLE: "Waffle (base y toppings)", SHAKE: "Malteada (vaso, sabor y toppings)", DESSERT: "Postre (base, helado, salsas y frutas)", DRINK: "Bebida o especial (vaso, base, hielo y adornos)" };
/** Plantillas que exigen la migración 0032 (la 0031 solo admitía las cinco primeras). */
export const TEMPLATES_0032: readonly Template[] = ["SHAKE", "DESSERT", "DRINK"];
export const isTemplate = (v: unknown): v is Template => typeof v === "string" && (TEMPLATES as readonly string[]).includes(v);

export type PresetShape = "bun" | "layer" | "dough" | "cover" | "piece" | "container" | "scoop" | "sauce" | "sprinkle" | "fruit" | "base" | "size" | "liquid" | "cream" | "ice";
export type FoodPreset = { key: string; label: string; template: Exclude<Template, "GENERIC">; shape: PresetShape; height: number; order: number; pieces?: number; color?: string; color2?: string; scale?: number };

const burger = (key: string, label: string, height: number, order: number, shape: PresetShape = "layer"): FoodPreset => ({ key, label, template: "BURGER", shape, height, order });
const pizza = (key: string, label: string, shape: PresetShape, order: number, pieces?: number): FoodPreset => ({ key, label, template: "PIZZA", shape, height: 0, order, ...(pieces ? { pieces } : {}) });
const ice = (key: string, label: string, shape: PresetShape, order: number, color: string, color2?: string): FoodPreset => ({ key, label, template: "ICE_CREAM", shape, height: 0, order, color, ...(color2 ? { color2 } : {}) });
const waf = (key: string, label: string, shape: PresetShape, order: number, color: string, color2?: string): FoodPreset => ({ key, label, template: "WAFFLE", shape, height: 0, order, color, ...(color2 ? { color2 } : {}) });

const shake = (key: string, label: string, shape: PresetShape, order: number, color: string, color2?: string): FoodPreset => ({ key, label, template: "SHAKE", shape, height: 0, order, color, ...(color2 ? { color2 } : {}) });
const dessert = (key: string, label: string, shape: PresetShape, order: number, color: string, color2?: string): FoodPreset => ({ key, label, template: "DESSERT", shape, height: 0, order, color, ...(color2 ? { color2 } : {}) });
const drink = (key: string, label: string, shape: PresetShape, order: number, color: string, color2?: string): FoodPreset => ({ key, label, template: "DRINK", shape, height: 0, order, color, ...(color2 ? { color2 } : {}) });
/** Tamaño: no es un ingrediente, cambia la escala del dibujo (chico 0.8 · mediano 0.9 · grande 1). Cada plantilla tiene los suyos para poder elegirlos en el panel. */
export const SIZE_SCALE = { s: 0.8, m: 0.9, l: 1 } as const;
const sizes = (prefix: string, template: Exclude<Template, "GENERIC">): FoodPreset[] => (["s", "m", "l"] as const).map((k) => ({ key: `${prefix}-size-${k}`, label: `Tamaño ${k === "s" ? "chico" : k === "m" ? "mediano" : "grande"}`, template, shape: "size" as const, height: 0, order: 0, scale: SIZE_SCALE[k] }));

export const FOOD_PRESETS: readonly FoodPreset[] = [
  ...sizes("bg", "BURGER"), ...sizes("pz", "PIZZA"), ...sizes("ic", "ICE_CREAM"), ...sizes("wf", "WAFFLE"), ...sizes("sh", "SHAKE"), ...sizes("ds", "DESSERT"), ...sizes("dr", "DRINK"),
  burger("bun-brioche", "Pan brioche", 0.24, 0, "bun"), burger("bun-sesame", "Pan con ajonjolí", 0.24, 0, "bun"), burger("bun-integral", "Pan integral", 0.24, 0, "bun"),
  burger("sauce-mayo", "Mayonesa", 0.025, 10), burger("sauce-ketchup", "Kétchup", 0.025, 11), burger("sauce-bbq", "Salsa BBQ", 0.025, 80), burger("sauce-special", "Salsa especial", 0.025, 81),
  burger("lettuce", "Lechuga", 0.1, 20), burger("tomato", "Tomate", 0.11, 30), burger("beef", "Carne de res", 0.25, 40), burger("crispy-chicken", "Pollo crispy", 0.31, 40), burger("grilled-chicken", "Pollo a la plancha", 0.22, 40),
  burger("cheddar", "Queso cheddar", 0.045, 45), burger("swiss", "Queso suizo", 0.045, 46), burger("bacon", "Tocino", 0.075, 50), burger("egg", "Huevo frito", 0.1, 60), burger("avocado", "Palta", 0.1, 65),
  burger("onion", "Cebolla", 0.07, 70), burger("caramelized-onion", "Cebolla caramelizada", 0.07, 72), burger("pickles", "Pepinillos", 0.06, 75),
  pizza("dough-classic", "Masa clásica", "dough", 0), pizza("dough-thin", "Masa delgada", "dough", 0), pizza("dough-thick", "Masa gruesa", "dough", 0),
  pizza("pizza-sauce-tomato", "Salsa de tomate", "cover", 10), pizza("pizza-sauce-bbq", "Salsa BBQ", "cover", 10), pizza("pizza-sauce-white", "Salsa blanca", "cover", 10),
  pizza("pizza-mozzarella", "Mozzarella", "cover", 20), pizza("pizza-extra-cheese", "Extra queso", "cover", 25),
  pizza("ham", "Jamón", "piece", 40, 11), pizza("pizza-bacon", "Tocino en trozos", "piece", 42, 22), pizza("pepperoni", "Pepperoni", "piece", 45, 14), pizza("mushroom", "Champiñones", "piece", 50, 11),
  pizza("pizza-onion", "Cebolla", "piece", 55, 14), pizza("pepper", "Pimientos", "piece", 56, 14), pizza("olive", "Aceitunas", "piece", 60, 16), pizza("pizza-tomato", "Tomate", "piece", 62, 8), pizza("basil", "Albahaca", "piece", 70, 7),
  // Helados y malteadas: envase, sabores (cada cantidad es una bola), salsas y toppings
  ice("ic-cone", "Cono", "container", 0, "#d9a45b", "#b9823a"), ice("ic-cup", "Vaso", "container", 0, "#f1f5f9", "#cbd5e1"), ice("ic-waffle-cone", "Cono waffle", "container", 0, "#c98a3d", "#9a6422"),
  ice("ic-vanilla", "Vainilla", "scoop", 10, "#f7e7b4"), ice("ic-chocolate", "Chocolate", "scoop", 11, "#6b3e26"), ice("ic-strawberry", "Fresa", "scoop", 12, "#f4a6b7"), ice("ic-lucuma", "Lúcuma", "scoop", 13, "#e8b84a"),
  ice("ic-mint", "Menta", "scoop", 14, "#a8e6cf"), ice("ic-mango", "Mango", "scoop", 15, "#f9b233"), ice("ic-cookies", "Galletas", "scoop", 16, "#cfc7b8"),
  ice("ic-sauce-chocolate", "Salsa de chocolate", "sauce", 30, "#4a2511"), ice("ic-sauce-caramel", "Salsa de caramelo", "sauce", 31, "#c9791f"), ice("ic-sauce-strawberry", "Salsa de fresa", "sauce", 32, "#d6336c"),
  ice("ic-sprinkles", "Grageas de colores", "sprinkle", 40, "#ef4444", "#3b82f6"), ice("ic-oreo", "Galleta triturada", "sprinkle", 41, "#2b2b2b", "#e5e7eb"), ice("ic-nuts", "Maní picado", "sprinkle", 42, "#b8864b", "#d6a66a"),
  ice("ic-cherry", "Cereza", "fruit", 50, "#b91c1c"), ice("ic-banana", "Plátano", "fruit", 51, "#facc15"),
  // Waffles: base, helado, frutas, salsas y toppings
  waf("wf-classic", "Waffle clásico", "base", 0, "#e0a64f", "#b97a22"), waf("wf-chocolate", "Waffle de chocolate", "base", 0, "#7a4a2a", "#4e2e19"),
  waf("wf-icecream-vanilla", "Helado de vainilla", "scoop", 10, "#f7e7b4"), waf("wf-icecream-chocolate", "Helado de chocolate", "scoop", 11, "#6b3e26"),
  waf("wf-strawberry", "Fresas", "fruit", 20, "#e11d48"), waf("wf-banana", "Plátano", "fruit", 21, "#facc15"), waf("wf-blueberry", "Arándanos", "fruit", 22, "#3b4cca"),
  waf("wf-sauce-chocolate", "Salsa de chocolate", "sauce", 30, "#4a2511"), waf("wf-sauce-maple", "Miel de maple", "sauce", 31, "#c9791f"), waf("wf-sauce-dulce", "Manjar blanco", "sauce", 32, "#d9a05b"),
  waf("wf-whipped", "Crema chantilly", "sprinkle", 40, "#ffffff", "#f1f5f9"), waf("wf-sprinkles", "Grageas de colores", "sprinkle", 41, "#ef4444", "#3b82f6"), waf("wf-nuts", "Nueces", "sprinkle", 42, "#b8864b", "#d6a66a"),
  // Malteadas: vaso, sabor (el color del líquido), crema, salsas, toppings y frutas
  shake("sh-glass", "Vaso alto", "container", 0, "#e2e8f0", "#94a3b8"), shake("sh-mason", "Vaso con tapa y sorbete", "container", 0, "#dbeafe", "#60a5fa"), shake("sh-goblet", "Copa", "container", 0, "#fce7f3", "#f472b6"),
  shake("sh-vanilla", "Vainilla", "liquid", 10, "#f7e7b4", "#e9d28c"), shake("sh-chocolate", "Chocolate", "liquid", 11, "#6b3e26", "#4b2a18"), shake("sh-strawberry", "Fresa", "liquid", 12, "#f4a6b7", "#e8839a"),
  shake("sh-lucuma", "Lúcuma", "liquid", 13, "#e8b84a", "#d19a2a"), shake("sh-oreo", "Galleta y crema", "liquid", 14, "#cfc7b8", "#a8a193"), shake("sh-coffee", "Café", "liquid", 15, "#9a6b45", "#7a4f2e"),
  shake("sh-whipped", "Crema chantilly", "cream", 20, "#ffffff", "#f1f5f9"),
  shake("sh-sauce-chocolate", "Salsa de chocolate", "sauce", 30, "#4a2511"), shake("sh-sauce-caramel", "Salsa de caramelo", "sauce", 31, "#c9791f"), shake("sh-sauce-strawberry", "Salsa de fresa", "sauce", 32, "#d6336c"),
  shake("sh-sprinkles", "Grageas de colores", "sprinkle", 40, "#ef4444", "#3b82f6"), shake("sh-oreo-crumb", "Galleta triturada", "sprinkle", 41, "#2b2b2b", "#e5e7eb"), shake("sh-nuts", "Maní picado", "sprinkle", 42, "#b8864b", "#d6a66a"),
  shake("sh-cherry", "Cereza", "fruit", 50, "#b91c1c"), shake("sh-fruit-strawberry", "Fresa fresca", "fruit", 51, "#e11d48"),
  // Postres: base, helado, salsas, frutas, crema y toppings
  dessert("ds-brownie", "Brownie", "base", 0, "#4a2a18", "#2f1a0e"), dessert("ds-cheesecake", "Cheesecake", "base", 0, "#f6e7c1", "#c98a3d"), dessert("ds-cake", "Torta de chocolate", "base", 0, "#5b3420", "#e8c9a0"), dessert("ds-flan", "Flan", "base", 0, "#f2c76e", "#a35a14"),
  dessert("ds-scoop-vanilla", "Helado de vainilla", "scoop", 10, "#f7e7b4"), dessert("ds-scoop-chocolate", "Helado de chocolate", "scoop", 11, "#6b3e26"), dessert("ds-scoop-strawberry", "Helado de fresa", "scoop", 12, "#f4a6b7"),
  dessert("ds-sauce-chocolate", "Salsa de chocolate", "sauce", 30, "#4a2511"), dessert("ds-sauce-caramel", "Salsa de caramelo", "sauce", 31, "#c9791f"), dessert("ds-sauce-strawberry", "Salsa de fresa", "sauce", 32, "#d6336c"), dessert("ds-sauce-manjar", "Manjar blanco", "sauce", 33, "#d9a05b"),
  dessert("ds-strawberry", "Fresas", "fruit", 20, "#e11d48"), dessert("ds-blueberry", "Arándanos", "fruit", 21, "#3b4cca"), dessert("ds-banana", "Plátano", "fruit", 22, "#facc15"), dessert("ds-cherry", "Cereza", "fruit", 23, "#b91c1c"),
  dessert("ds-whipped", "Crema chantilly", "cream", 40, "#ffffff", "#f1f5f9"), dessert("ds-sprinkles", "Grageas de colores", "sprinkle", 41, "#ef4444", "#3b82f6"), dessert("ds-nuts", "Nueces", "sprinkle", 42, "#b8864b", "#d6a66a"),
  // Bebidas y especiales: vaso, base, hielo, espuma/crema, jarabes y adornos
  drink("dr-glass", "Vaso frío", "container", 0, "#e2e8f0", "#94a3b8"), drink("dr-tall", "Vaso alto", "container", 0, "#dbeafe", "#60a5fa"), drink("dr-cup", "Taza caliente", "container", 0, "#f8fafc", "#94a3b8"),
  drink("dr-coffee", "Café", "liquid", 10, "#6f4a2e", "#4b2f1a"), drink("dr-latte", "Café con leche", "liquid", 11, "#b98c62", "#8f6642"), drink("dr-chocolate", "Chocolate", "liquid", 12, "#6b3e26", "#4b2a18"),
  drink("dr-lemonade", "Limonada", "liquid", 13, "#f1e66a", "#d9cd3f"), drink("dr-orange", "Naranja", "liquid", 14, "#f59e0b", "#d97706"), drink("dr-chicha", "Chicha morada", "liquid", 15, "#6d28d9", "#4c1d95"), drink("dr-passion", "Maracuyá", "liquid", 16, "#fbbf24", "#f59e0b"),
  drink("dr-ice", "Hielo", "ice", 20, "#e0f2fe", "#bae6fd"),
  drink("dr-foam", "Espuma de leche", "cream", 30, "#fff7ed", "#fde8cf"), drink("dr-whipped", "Crema chantilly", "cream", 31, "#ffffff", "#f1f5f9"),
  drink("dr-syrup-vanilla", "Jarabe de vainilla", "sauce", 40, "#f2d98a"), drink("dr-syrup-caramel", "Jarabe de caramelo", "sauce", 41, "#c9791f"), drink("dr-syrup-chocolate", "Salsa de chocolate", "sauce", 42, "#4a2511"),
  drink("dr-cinnamon", "Canela o cacao", "sprinkle", 50, "#7a4a2a", "#a9714a"),
  drink("dr-lemon", "Rodaja de limón", "fruit", 60, "#e6e04a"), drink("dr-mint", "Hierbabuena", "fruit", 61, "#22a559"), drink("dr-cherry", "Cereza", "fruit", 62, "#b91c1c"),
];
const byKey = new Map(FOOD_PRESETS.map((p) => [p.key, p]));
export const presetOf = (key: string | null | undefined): FoodPreset | null => (key ? (byKey.get(key) ?? null) : null);
export const presetsFor = (t: Template) => FOOD_PRESETS.filter((p) => p.template === t);
/** Imagen de una opción (solo hamburguesa y pizza usan imágenes; helado y waffle se dibujan). */
export const thumbnailOf = (presetKey: string | null): string | null => { const p = presetOf(presetKey); return p && (p.template === "BURGER" || p.template === "PIZZA") && p.shape !== "size" ? `/food/layers/${p.shape === "bun" ? `${p.key}-top` : p.key}.webp` : null; };
