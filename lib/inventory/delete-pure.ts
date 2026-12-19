// Borrado DEFINITIVO de productos e insumos (V2-16), lógica pura. Regla del producto: se borra de verdad lo que no tiene historia; lo que ya se vendió,
// se consumió, se compró o forma parte de la receta o la carta de OTRO producto que se queda, NO se borra: se ofrece desactivarlo (su historial se conserva).
import { DEMO_PRODUCTS } from "./sample-products";
import { DISHES, INGREDIENTS } from "@/lib/menu/demo-data";

/** Tipos de movimiento de inventario que son historia (vienen de una venta, un consumo, una compra o una devolución). Las entradas, mermas y ajustes manuales de algo que nunca se vendió no lo son. */
export const HISTORY_MOVEMENT_KINDS = ["SALE", "CONSUMPTION", "PURCHASE", "RETURN"] as const;

export type Blocker = "SALES" | "ORDERS" | "ACCOUNTS" | "PLAYGROUND" | "RECIPE_CONSUMPTION" | "PURCHASES" | "KITS" | "MOVEMENTS" | "RECIPE_OF" | "MENU_OF";
export const BLOCKER_LABEL: Record<Blocker, string> = {
  SALES: "tiene ventas registradas", ORDERS: "aparece en comandas", ACCOUNTS: "tiene cargos en cuentas", PLAYGROUND: "tiene consumos en la ludoteca",
  RECIPE_CONSUMPTION: "tiene consumos por receta", PURCHASES: "tiene compras registradas", KITS: "se usó en kits de reservas", MOVEMENTS: "tiene movimientos de venta, consumo o compra",
  RECIPE_OF: "es ingrediente de la receta de otro producto", MENU_OF: "se usa en las opciones de la carta de otro plato",
};

/** Texto para el usuario: por qué no se puede borrar y qué hacer en su lugar. */
export function blockedMessage(name: string, reasons: Blocker[]): string {
  const r = [...new Set(reasons)].map((b) => BLOCKER_LABEL[b]);
  const list = r.length <= 1 ? r[0] ?? "" : `${r.slice(0, -1).join(", ")} y ${r.at(-1)}`;
  return `No se puede borrar «${name}»: ${list}. Desactívalo para ocultarlo; su historial se conserva.`;
}

/**
 * ¿Es parte del catálogo de EJEMPLO? Productos de la demo (SKU y nombre exactos) o platos e insumos de la «Carta de ejemplo» (sin SKU y con el nombre exacto).
 * Solo sirve para PROPONER qué limpiar: el borrado vuelve a comprobar la historia de cada uno y nunca toca lo que ya tiene ventas o recetas reales.
 */
const SAMPLE_NAMES = new Set<string>([...DISHES.map((d) => d.name), ...INGREDIENTS]);
export const isSampleCatalogItem = (p: { sku: string | null; name: string }) =>
  DEMO_PRODUCTS.some((d) => d.sku === p.sku && d.name === p.name) || (p.sku === null && SAMPLE_NAMES.has(p.name));
/** Categorías que crea la carta de ejemplo (se borran solo si quedan vacías). */
export const SAMPLE_CATEGORIES = [...new Set(DISHES.map((d) => d.category))];

/**
 * Punto fijo: quita del conjunto lo bloqueado y vuelve a evaluar, porque un plato que se queda (p. ej. con ventas) protege también los insumos de su receta.
 * `blockersOf(set)` debe devolver, para cada id del conjunto, lo que lo bloquea considerando que todo el conjunto se borra a la vez.
 */
export async function settleDeletable(ids: string[], blockersOf: (set: string[]) => Promise<Map<string, Blocker[]>>): Promise<{ deletable: string[]; kept: Map<string, Blocker[]> }> {
  let set = [...new Set(ids)];
  const kept = new Map<string, Blocker[]>();
  for (let i = 0; i < 50 && set.length; i++) {
    const b = await blockersOf(set);
    const blocked = set.filter((id) => (b.get(id) ?? []).length > 0);
    if (!blocked.length) break;
    for (const id of blocked) kept.set(id, b.get(id)!);
    set = set.filter((id) => !kept.has(id));
  }
  return { deletable: set, kept };
}
