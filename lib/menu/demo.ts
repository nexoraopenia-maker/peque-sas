import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { BillingError, transact } from "@/lib/billing/service";
import { inventoryReady } from "@/lib/inventory/ledger";
import { audit } from "@/lib/audit";
import type { Template } from "./presets";
import { menuReady, templatesReady } from "./service";
import { TEMPLATES_0032 } from "./presets";

/**
 * Carta de demostración (V2-6): crea platos armables de ejemplo con sus insumos y recetas para probar el configurador, el pedido por QR, la cocina y el inventario.
 * Los platos y las ilustraciones son DE EJEMPLO (no fotografías): el local los reemplaza por los suyos. No toca productos que ya existan con el mismo nombre.
 */
type Opt = { name: string; price?: number; included?: number; max?: number; required?: boolean; preset?: string; uses?: string };
type Grp = { name: string; min: number; max: number; halves?: boolean; options: Opt[] };
type Dish = { name: string; price: number; template: Template; category: string; description: string; halves?: boolean; base: string; groups: Grp[]; conflicts?: [string, string][] };

export const INGREDIENTS = ["Envase de hamburguesa", "Caja de pizza personal", "Cucharita desechable", "Vaso de café con tapa",
  "Carne de res (porción)", "Pollo crispy (porción)", "Lechuga (porción)", "Tomate (rodajas)", "Queso cheddar (lámina)", "Queso suizo (lámina)", "Tocino (porción)", "Huevo", "Cebolla (porción)", "Cebolla caramelizada (porción)", "Salsa BBQ (porción)", "Mayonesa (porción)", "Kétchup (porción)", "Pan brioche", "Pan de ajonjolí", "Pan integral",
  "Masa de pizza clásica", "Masa de pizza delgada", "Masa de pizza gruesa", "Salsa de tomate (porción)", "Mozzarella (porción)", "Extra queso (porción)", "Pepperoni (porción)", "Jamón (porción)", "Champiñones (porción)", "Aceitunas (porción)",
  "Cono", "Cono waffle", "Vaso de helado", "Helado de vainilla (bola)", "Helado de chocolate (bola)", "Helado de fresa (bola)", "Helado de lúcuma (bola)", "Salsa de chocolate (porción)", "Salsa de caramelo (porción)", "Grageas (porción)", "Galleta triturada (porción)", "Maní picado (porción)", "Cereza",
  "Masa de waffle clásico", "Masa de waffle de chocolate", "Fresas (porción)", "Plátano (porción)", "Manjar blanco (porción)", "Crema chantilly (porción)", "Nueces (porción)", "Café molido (shot)", "Leche (porción)", "Leche de avena (porción)", "Jarabe de vainilla (porción)",
  "Vaso de malteada con tapa", "Plato de postre", "Vaso de bebida", "Brownie (porción)", "Cheesecake (porción)", "Torta de chocolate (porción)", "Flan (porción)", "Arándanos (porción)",
  "Limón (porción)", "Naranja (porción)", "Maracuyá (porción)", "Chicha morada (porción)", "Chocolate caliente (porción)", "Hielo (porción)", "Jarabe de caramelo (porción)", "Hierbabuena (porción)", "Canela (porción)"];

export const DISHES: Dish[] = [
  { name: "Hamburguesa armable", price: 18, template: "BURGER", category: "Hamburguesas", description: "Elige tu pan, tu proteína, quesos y extras. Ilustración de referencia.", base: "Envase de hamburguesa", groups: [
    { name: "Pan", min: 1, max: 1, options: [{ name: "Brioche", included: 1, preset: "bun-brioche", uses: "Pan brioche" }, { name: "Ajonjolí", price: 1, preset: "bun-sesame", uses: "Pan de ajonjolí" }, { name: "Integral", price: 1.5, preset: "bun-integral", uses: "Pan integral" }] },
    { name: "Proteína", min: 1, max: 1, options: [{ name: "Carne de res", price: 6, included: 1, max: 3, preset: "beef", uses: "Carne de res (porción)" }, { name: "Pollo crispy", price: 6, included: 1, max: 3, preset: "crispy-chicken", uses: "Pollo crispy (porción)" }] },
    { name: "Quesos", min: 0, max: 2, options: [{ name: "Cheddar", price: 3, max: 2, preset: "cheddar", uses: "Queso cheddar (lámina)" }, { name: "Suizo", price: 3.5, max: 2, preset: "swiss", uses: "Queso suizo (lámina)" }] },
    { name: "Extras", min: 0, max: 4, options: [{ name: "Tocino", price: 4, max: 3, preset: "bacon", uses: "Tocino (porción)" }, { name: "Huevo frito", price: 2.5, preset: "egg", uses: "Huevo" }, { name: "Cebolla caramelizada", price: 1.5, preset: "caramelized-onion", uses: "Cebolla caramelizada (porción)" }] },
    { name: "Vegetales", min: 0, max: 5, options: [{ name: "Lechuga", included: 1, preset: "lettuce", uses: "Lechuga (porción)" }, { name: "Tomate", included: 1, preset: "tomato", uses: "Tomate (rodajas)" }, { name: "Cebolla", included: 1, preset: "onion", uses: "Cebolla (porción)" }] },
    { name: "Salsas", min: 0, max: 3, options: [{ name: "Mayonesa", included: 1, preset: "sauce-mayo", uses: "Mayonesa (porción)" }, { name: "Kétchup", included: 1, preset: "sauce-ketchup", uses: "Kétchup (porción)" }, { name: "BBQ", price: 1, preset: "sauce-bbq", uses: "Salsa BBQ (porción)" }] },
  ], conflicts: [["Vegetales/Cebolla", "Extras/Cebolla caramelizada"]] },
  { name: "Pizza personal armable", price: 24, template: "PIZZA", category: "Pizzas", description: "Masa, salsa, quesos e ingredientes; puedes pedir mitades distintas.", halves: true, base: "Caja de pizza personal", groups: [
    { name: "Tamaño", min: 1, max: 1, options: [{ name: "Personal", included: 1, preset: "pz-size-s" }, { name: "Mediana", price: 10, preset: "pz-size-m" }, { name: "Familiar", price: 20, preset: "pz-size-l" }] },
    { name: "Masa", min: 1, max: 1, options: [{ name: "Clásica", included: 1, preset: "dough-classic", uses: "Masa de pizza clásica" }, { name: "Delgada", included: 1, preset: "dough-thin", uses: "Masa de pizza delgada" }, { name: "Gruesa", price: 2, preset: "dough-thick", uses: "Masa de pizza gruesa" }] },
    { name: "Salsa base", min: 1, max: 1, options: [{ name: "Tomate", included: 1, preset: "pizza-sauce-tomato", uses: "Salsa de tomate (porción)" }, { name: "BBQ", price: 1, preset: "pizza-sauce-bbq" }, { name: "Blanca", price: 1, preset: "pizza-sauce-white" }] },
    { name: "Quesos", min: 0, max: 2, options: [{ name: "Mozzarella", included: 1, preset: "pizza-mozzarella", uses: "Mozzarella (porción)" }, { name: "Extra queso", price: 4, preset: "pizza-extra-cheese", uses: "Extra queso (porción)" }] },
    { name: "Ingredientes", min: 0, max: 5, halves: true, options: [{ name: "Pepperoni", price: 4, max: 2, preset: "pepperoni", uses: "Pepperoni (porción)" }, { name: "Jamón", price: 3, max: 2, preset: "ham", uses: "Jamón (porción)" }, { name: "Champiñones", price: 3, preset: "mushroom", uses: "Champiñones (porción)" }, { name: "Aceitunas", price: 2, preset: "olive", uses: "Aceitunas (porción)" }, { name: "Pimientos", price: 2, preset: "pepper" }, { name: "Albahaca", price: 1, preset: "basil" }] },
  ] },
  { name: "Helado artesanal", price: 4, template: "ICE_CREAM", category: "Helados", description: "Arma tu helado: envase, hasta 3 sabores (cada bola cuesta S/ 2.50), salsa y toppings.", base: "Cucharita desechable", groups: [
    { name: "Tamaño", min: 1, max: 1, options: [{ name: "Chico", included: 1, preset: "ic-size-s" }, { name: "Mediano", price: 1.5, preset: "ic-size-m" }, { name: "Grande", price: 3, preset: "ic-size-l" }] },
    { name: "Envase", min: 1, max: 1, options: [{ name: "Cono", included: 1, preset: "ic-cone", uses: "Cono" }, { name: "Vaso", included: 1, preset: "ic-cup", uses: "Vaso de helado" }, { name: "Cono waffle", price: 1.5, preset: "ic-waffle-cone", uses: "Cono waffle" }] },
    { name: "Sabores", min: 1, max: 3, options: [{ name: "Vainilla", price: 2.5, max: 3, preset: "ic-vanilla", uses: "Helado de vainilla (bola)" }, { name: "Chocolate", price: 2.5, max: 3, preset: "ic-chocolate", uses: "Helado de chocolate (bola)" }, { name: "Fresa", price: 2.5, max: 3, preset: "ic-strawberry", uses: "Helado de fresa (bola)" }, { name: "Lúcuma", price: 2.5, max: 3, preset: "ic-lucuma", uses: "Helado de lúcuma (bola)" }] },
    { name: "Salsa", min: 0, max: 1, options: [{ name: "Chocolate", price: 1, preset: "ic-sauce-chocolate", uses: "Salsa de chocolate (porción)" }, { name: "Caramelo", price: 1, preset: "ic-sauce-caramel", uses: "Salsa de caramelo (porción)" }] },
    { name: "Toppings", min: 0, max: 2, options: [{ name: "Grageas", price: 1, preset: "ic-sprinkles", uses: "Grageas (porción)" }, { name: "Galleta triturada", price: 1.5, preset: "ic-oreo", uses: "Galleta triturada (porción)" }, { name: "Maní picado", price: 1.5, preset: "ic-nuts", uses: "Maní picado (porción)" }] },
    { name: "Extra", min: 0, max: 1, options: [{ name: "Cereza", price: 1, preset: "ic-cherry", uses: "Cereza" }] },
  ] },
  { name: "Waffle armable", price: 14, template: "WAFFLE", category: "Waffles", description: "Waffle con helado, frutas, salsas y toppings a tu gusto.", base: "Cucharita desechable", groups: [
    { name: "Base", min: 1, max: 1, options: [{ name: "Clásico", included: 1, preset: "wf-classic", uses: "Masa de waffle clásico" }, { name: "De chocolate", price: 1.5, preset: "wf-chocolate", uses: "Masa de waffle de chocolate" }] },
    { name: "Helado", min: 0, max: 2, options: [{ name: "Vainilla", price: 2.5, max: 2, preset: "wf-icecream-vanilla", uses: "Helado de vainilla (bola)" }, { name: "Chocolate", price: 2.5, max: 2, preset: "wf-icecream-chocolate", uses: "Helado de chocolate (bola)" }] },
    { name: "Frutas", min: 0, max: 3, options: [{ name: "Fresas", price: 2, preset: "wf-strawberry", uses: "Fresas (porción)" }, { name: "Plátano", price: 1.5, preset: "wf-banana", uses: "Plátano (porción)" }, { name: "Arándanos", price: 3, preset: "wf-blueberry" }] },
    { name: "Salsas", min: 0, max: 2, options: [{ name: "Chocolate", price: 1, preset: "wf-sauce-chocolate", uses: "Salsa de chocolate (porción)" }, { name: "Miel de maple", price: 1.5, preset: "wf-sauce-maple" }, { name: "Manjar blanco", price: 1, preset: "wf-sauce-dulce", uses: "Manjar blanco (porción)" }] },
    { name: "Toppings", min: 0, max: 2, options: [{ name: "Crema chantilly", price: 1.5, preset: "wf-whipped", uses: "Crema chantilly (porción)" }, { name: "Grageas", price: 1, preset: "wf-sprinkles", uses: "Grageas (porción)" }, { name: "Nueces", price: 2, preset: "wf-nuts", uses: "Nueces (porción)" }] },
  ] },
  { name: "Malteada armable", price: 9, template: "SHAKE", category: "Malteadas", description: "Elige vaso, sabores, crema, salsa y toppings. Ilustración de referencia.", base: "Vaso de malteada con tapa", groups: [
    { name: "Tamaño", min: 1, max: 1, options: [{ name: "Chica", included: 1, preset: "sh-size-s" }, { name: "Mediana", price: 2, preset: "sh-size-m" }, { name: "Grande", price: 4, preset: "sh-size-l" }] },
    { name: "Vaso", min: 1, max: 1, options: [{ name: "Vaso alto", included: 1, preset: "sh-glass" }, { name: "Con tapa y sorbete", price: 1, preset: "sh-mason" }, { name: "Copa", price: 1.5, preset: "sh-goblet" }] },
    { name: "Sabor", min: 1, max: 2, options: [{ name: "Vainilla", included: 1, preset: "sh-vanilla", uses: "Helado de vainilla (bola)" }, { name: "Chocolate", price: 1, preset: "sh-chocolate", uses: "Helado de chocolate (bola)" }, { name: "Fresa", price: 1, preset: "sh-strawberry", uses: "Helado de fresa (bola)" }, { name: "Lúcuma", price: 1, preset: "sh-lucuma", uses: "Helado de lúcuma (bola)" }] },
    { name: "Crema", min: 0, max: 1, options: [{ name: "Chantilly", price: 1.5, preset: "sh-whipped", uses: "Crema chantilly (porción)" }] },
    { name: "Salsa", min: 0, max: 1, options: [{ name: "Chocolate", price: 1, preset: "sh-sauce-chocolate", uses: "Salsa de chocolate (porción)" }, { name: "Caramelo", price: 1, preset: "sh-sauce-caramel", uses: "Salsa de caramelo (porción)" }, { name: "Fresa", price: 1, preset: "sh-sauce-strawberry" }] },
    { name: "Toppings", min: 0, max: 2, options: [{ name: "Grageas", price: 1, preset: "sh-sprinkles", uses: "Grageas (porción)" }, { name: "Galleta triturada", price: 1.5, preset: "sh-oreo-crumb", uses: "Galleta triturada (porción)" }, { name: "Maní picado", price: 1.5, preset: "sh-nuts", uses: "Maní picado (porción)" }] },
    { name: "Extra", min: 0, max: 1, options: [{ name: "Cereza", price: 1, preset: "sh-cherry", uses: "Cereza" }] },
  ] },
  { name: "Postre armable", price: 10, template: "DESSERT", category: "Postres", description: "Base, helado, salsas, frutas y toppings a tu gusto. Ilustración de referencia.", base: "Plato de postre", groups: [
    { name: "Porción", min: 1, max: 1, options: [{ name: "Individual", included: 1, preset: "ds-size-m" }, { name: "Para compartir", price: 6, preset: "ds-size-l" }] },
    { name: "Base", min: 1, max: 1, options: [{ name: "Brownie", included: 1, preset: "ds-brownie", uses: "Brownie (porción)" }, { name: "Cheesecake", price: 2, preset: "ds-cheesecake", uses: "Cheesecake (porción)" }, { name: "Torta de chocolate", price: 1.5, preset: "ds-cake", uses: "Torta de chocolate (porción)" }, { name: "Flan", preset: "ds-flan", uses: "Flan (porción)" }] },
    { name: "Helado", min: 0, max: 2, options: [{ name: "Vainilla", price: 2.5, max: 2, preset: "ds-scoop-vanilla", uses: "Helado de vainilla (bola)" }, { name: "Chocolate", price: 2.5, max: 2, preset: "ds-scoop-chocolate", uses: "Helado de chocolate (bola)" }] },
    { name: "Salsas", min: 0, max: 2, options: [{ name: "Chocolate", price: 1, preset: "ds-sauce-chocolate", uses: "Salsa de chocolate (porción)" }, { name: "Caramelo", price: 1, preset: "ds-sauce-caramel", uses: "Salsa de caramelo (porción)" }, { name: "Manjar blanco", price: 1, preset: "ds-sauce-manjar", uses: "Manjar blanco (porción)" }] },
    { name: "Frutas", min: 0, max: 2, options: [{ name: "Fresas", price: 2, preset: "ds-strawberry", uses: "Fresas (porción)" }, { name: "Arándanos", price: 3, preset: "ds-blueberry", uses: "Arándanos (porción)" }, { name: "Plátano", price: 1.5, preset: "ds-banana", uses: "Plátano (porción)" }] },
    { name: "Toppings", min: 0, max: 3, options: [{ name: "Crema chantilly", price: 1.5, preset: "ds-whipped", uses: "Crema chantilly (porción)" }, { name: "Grageas", price: 1, preset: "ds-sprinkles", uses: "Grageas (porción)" }, { name: "Nueces", price: 2, preset: "ds-nuts", uses: "Nueces (porción)" }] },
  ] },
  { name: "Bebida especial", price: 6, template: "DRINK", category: "Bebidas", description: "Elige tamaño, servicio, bebida, hielo, espuma, jarabe y adornos. Ilustración de referencia.", base: "Vaso de bebida", groups: [
    { name: "Tamaño", min: 1, max: 1, options: [{ name: "Chico (8 oz)", included: 1, preset: "dr-size-s" }, { name: "Mediano (12 oz)", price: 2, preset: "dr-size-m" }, { name: "Grande (16 oz)", price: 3, preset: "dr-size-l" }] },
    { name: "Servicio", min: 1, max: 1, options: [{ name: "Frío", included: 1, preset: "dr-glass" }, { name: "Vaso alto", price: 0.5, preset: "dr-tall" }, { name: "Caliente (taza)", preset: "dr-cup" }] },
    { name: "Bebida", min: 1, max: 1, options: [{ name: "Limonada", included: 1, preset: "dr-lemonade", uses: "Limón (porción)" }, { name: "Naranja", price: 1, preset: "dr-orange", uses: "Naranja (porción)" }, { name: "Maracuyá", price: 1.5, preset: "dr-passion", uses: "Maracuyá (porción)" }, { name: "Chicha morada", price: 1, preset: "dr-chicha", uses: "Chicha morada (porción)" }, { name: "Chocolate caliente", price: 1.5, preset: "dr-chocolate", uses: "Chocolate caliente (porción)" }, { name: "Café con leche", price: 2, preset: "dr-latte", uses: "Café molido (shot)" }] },
    { name: "Extras", min: 0, max: 3, options: [{ name: "Hielo", included: 1, preset: "dr-ice", uses: "Hielo (porción)" }, { name: "Espuma de leche", price: 1.5, preset: "dr-foam", uses: "Leche (porción)" }, { name: "Crema chantilly", price: 1.5, preset: "dr-whipped", uses: "Crema chantilly (porción)" }] },
    { name: "Jarabe", min: 0, max: 1, options: [{ name: "Vainilla", price: 1.5, preset: "dr-syrup-vanilla", uses: "Jarabe de vainilla (porción)" }, { name: "Caramelo", price: 1.5, preset: "dr-syrup-caramel", uses: "Jarabe de caramelo (porción)" }, { name: "Chocolate", price: 1.5, preset: "dr-syrup-chocolate", uses: "Salsa de chocolate (porción)" }] },
    { name: "Adornos", min: 0, max: 3, options: [{ name: "Rodaja de limón", price: 0.5, preset: "dr-lemon", uses: "Limón (porción)" }, { name: "Hierbabuena", price: 0.5, preset: "dr-mint", uses: "Hierbabuena (porción)" }, { name: "Cereza", price: 1, preset: "dr-cherry", uses: "Cereza" }, { name: "Canela", price: 0.5, preset: "dr-cinnamon", uses: "Canela (porción)" }] },
  ], conflicts: [["Servicio/Caliente (taza)", "Extras/Hielo"]] },
  { name: "Café especial", price: 8, template: "GENERIC", category: "Cafés", description: "Elige el tamaño, la leche y los extras.", base: "Vaso de café con tapa", groups: [
    { name: "Tamaño", min: 1, max: 1, options: [{ name: "Chico (8 oz)", included: 1 }, { name: "Mediano (12 oz)", price: 2 }, { name: "Grande (16 oz)", price: 3 }] },
    { name: "Leche", min: 1, max: 1, options: [{ name: "Entera", included: 1, uses: "Leche (porción)" }, { name: "De avena", price: 2, uses: "Leche de avena (porción)" }] },
    { name: "Extras", min: 0, max: 2, options: [{ name: "Shot extra de café", price: 3, max: 2, uses: "Café molido (shot)" }, { name: "Jarabe de vainilla", price: 1.5, uses: "Jarabe de vainilla (porción)" }] },
  ] },
];

/**
 * Crea los platos de ejemplo que falten (sin tocar los que ya existen) con sus insumos, recetas, grupos, opciones e incompatibilidades.
 * AGRUPADO: se calcula todo en memoria y se inserta con pocas sentencias (una por tabla) dentro de UNA transacción: antes eran ~670 consultas secuenciales (una por fila), que por red
 * (Turso) tardaban segundos o minutos; ahora son unas 20 y el resultado es TODO o NADA. Produce exactamente las mismas filas que la versión secuencial (lo demuestra una prueba).
 */
export async function seedDemoMenu(tenantId: string, userId: string): Promise<{ created: string[]; existing: string[]; skipped: string[] }> {
  if (!(await menuReady())) throw new BillingError("Falta aplicar la migración 0031 en la base de datos");
  if (!(await inventoryReady())) throw new Error("MIGRATION_PENDING");
  const newTemplates = await templatesReady();
  const prod = new Map((await db.product.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((p) => [p.name, p.id]));
  const catIds = new Map((await db.productCategory.findMany({ where: { tenantId } })).map((c) => [c.name, c.id]));
  const created: string[] = [], existing: string[] = [], skipped: string[] = [];
  const todo: Dish[] = [];
  for (const d of DISHES) {
    if (prod.has(d.name)) { existing.push(d.name); continue; }
    if (TEMPLATES_0032.includes(d.template) && !newTemplates) { skipped.push(d.name); continue; }       // sin la migración 0032 no se pueden guardar malteadas, postres ni bebidas
    todo.push(d);
  }

  // ---- todo en memoria (ids propios; las filas dependientes los usan sin consultar)
  const productRows: { id: string; tenantId: string; name: string; sku: null; unit: string; priceCents: number; minStock: number; isActive: boolean; stock?: number }[] = [];
  const detailRows: { id: string; tenantId: string; productId: string; kind: string; sellable: boolean; categoryId: string | null; description: string | null; stockMode?: string; updatedById: string }[] = [];
  const priceRows: { tenantId: string; productId: string; field: string; oldValue: null; newValue: number; reason: string; changedById: string }[] = [];
  const addProduct = (name: string, o: { kind: "INGREDIENT" | "FINISHED"; sellable: boolean; priceCents: number; minStock: number; stock?: number; categoryId?: string | null; description?: string | null; recipe?: boolean }) => {
    const id = randomUUID(); prod.set(name, id);
    productRows.push({ id, tenantId, name, sku: null, unit: "unidad", priceCents: o.priceCents, minStock: o.minStock, isActive: true, ...(o.stock !== undefined ? { stock: o.stock } : {}) });
    detailRows.push({ id: randomUUID(), tenantId, productId: id, kind: o.kind, sellable: o.sellable, categoryId: o.categoryId ?? null, description: o.description ?? null, ...(o.recipe ? { stockMode: "RECIPE" } : {}), updatedById: userId });
    priceRows.push({ tenantId, productId: id, field: "PRICE", oldValue: null, newValue: o.priceCents, reason: "Alta del producto", changedById: userId });
    return id;
  };
  for (const n of INGREDIENTS) if (!prod.has(n)) addProduct(n, { kind: "INGREDIENT", sellable: false, priceCents: 0, minStock: 20, stock: 200 });       // existencias de ejemplo
  const catRows: { id: string; tenantId: string; name: string; sortOrder: number }[] = [];
  let sort = (await db.productCategory.aggregate({ where: { tenantId }, _max: { sortOrder: true } }))._max.sortOrder ?? 0;
  const ensureCat = (n: string) => { if (!catIds.has(n)) { const id = randomUUID(); catIds.set(n, id); catRows.push({ id, tenantId, name: n.trim(), sortOrder: ++sort }); } return catIds.get(n)!; };

  const recipeRows: { id: string; tenantId: string; productId: string; notes: string; isActive: boolean; updatedById: string }[] = [];
  const itemRows: { tenantId: string; recipeId: string; ingredientId: string; quantity: number }[] = [];
  const menuProductRows: { tenantId: string; productId: string; visible: boolean; featured: boolean; template: string; allowHalves: boolean }[] = [];
  const groupRows: { id: string; tenantId: string; productId: string; name: string; minSelect: number; maxSelect: number; allowHalves: boolean; sortOrder: number }[] = [];
  const optionRows: { id: string; tenantId: string; groupId: string; name: string; priceCents: number; includedQty: number; maxQty: number; isRequired: boolean; presetKey: string | null; consumeProductId: string | null; consumeQty: number; sortOrder: number }[] = [];
  const conflictRows: { tenantId: string; optionAId: string; optionBId: string }[] = [];
  for (const d of todo) {
    const id = addProduct(d.name, { kind: "FINISHED", sellable: true, priceCents: Math.round(d.price * 100), minStock: 0, categoryId: ensureCat(d.category), description: d.description, recipe: true });
    const recipeId = randomUUID();
    recipeRows.push({ id: recipeId, tenantId, productId: id, notes: "Receta base de ejemplo (el resto de insumos sale de las opciones elegidas)", isActive: true, updatedById: userId });
    itemRows.push({ tenantId, recipeId, ingredientId: prod.get(d.base)!, quantity: 1 });
    menuProductRows.push({ tenantId, productId: id, visible: true, featured: created.length === 0, template: d.template, allowHalves: !!d.halves });
    const optId = new Map<string, string>(); let gi = 0;
    for (const g of d.groups) {
      const groupId = randomUUID();
      groupRows.push({ id: groupId, tenantId, productId: id, name: g.name, minSelect: g.min, maxSelect: g.max, allowHalves: !!g.halves, sortOrder: ++gi });
      let oi = 0;
      for (const o of g.options) {
        const oid = randomUUID(); optId.set(`${g.name}/${o.name}`, oid);
        optionRows.push({ id: oid, tenantId, groupId, name: o.name, priceCents: Math.round((o.price ?? 0) * 100), includedQty: o.included ?? 0, maxQty: Math.max(o.max ?? 1, o.included ?? 0, 1), isRequired: !!o.required, presetKey: o.preset ?? null, consumeProductId: o.uses ? prod.get(o.uses) ?? null : null, consumeQty: 1, sortOrder: ++oi });
      }
    }
    for (const [a, b] of d.conflicts ?? []) { const x = optId.get(a), y = optId.get(b); if (x && y) { const [p, q] = x < y ? [x, y] : [y, x]; conflictRows.push({ tenantId, optionAId: p, optionBId: q }); } }
    created.push(d.name);
  }

  // ---- una transacción, una sentencia por tabla (todo o nada)
  await transact(async (tx) => {
    if (catRows.length) await tx.productCategory.createMany({ data: catRows });
    if (productRows.length) await tx.product.createMany({ data: productRows });
    if (detailRows.length) await tx.productDetail.createMany({ data: detailRows });
    if (priceRows.length) await tx.productPriceChange.createMany({ data: priceRows });
    if (recipeRows.length) { await tx.recipe.createMany({ data: recipeRows }); await tx.recipeItem.createMany({ data: itemRows }); }
    if (menuProductRows.length) await tx.menuProduct.createMany({ data: menuProductRows });
    if (groupRows.length) await tx.menuGroup.createMany({ data: groupRows });
    if (optionRows.length) await tx.menuOption.createMany({ data: optionRows });
    if (conflictRows.length) await tx.menuConflict.createMany({ data: conflictRows });
  });
  await audit({ tenantId, actorId: userId, action: "menu.demo.seed", entity: "MenuSettings", entityId: tenantId, metadata: { created: created.length } });
  return { created, existing, skipped };
}
