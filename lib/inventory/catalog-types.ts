import type { Availability } from "./availability";

export type Kind = "FINISHED" | "INGREDIENT" | "SUPPLY" | "TOPPING" | "PACKAGING";
export const KIND_LABEL: Record<Kind, string> = { FINISHED: "Producto terminado", INGREDIENT: "Ingrediente", SUPPLY: "Insumo", TOPPING: "Topping", PACKAGING: "Material de empaque" };
export const KINDS = Object.keys(KIND_LABEL) as Kind[];

export type ProductInput = {
  name: string; sku: string | null; unit: string; priceCents: number; minStock: number; isActive: boolean;
  kind: Kind; sellable: boolean; categoryId: string | null; description: string | null; unitCostMilli: number | null;
  availability: Availability; availabilityUntil: Date | null; availabilityNote: string | null; reason?: string | null;
};
