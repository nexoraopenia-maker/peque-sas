// Lectura y validación del formulario de producto (lógica pura; el servidor vuelve a validar).
import { parseAvailability } from "./availability";
import { parsePriceCents, parseSolesToMilli } from "./pricing";
import type { Kind, ProductInput } from "./catalog-types";

const KINDS = ["FINISHED", "INGREDIENT", "SUPPLY", "TOPPING", "PACKAGING"];
const txt = (v: FormDataEntryValue | null, max: number) => String(v ?? "").trim().slice(0, max);

export function parseProductForm(form: { get(name: string): FormDataEntryValue | null }): { ok: true; input: ProductInput } | { ok: false; error: string } {
  try {
    const name = txt(form.get("name"), 80);
    if (!name) return { ok: false, error: "El producto necesita un nombre" };
    const kind = String(form.get("kind") ?? "FINISHED");
    if (!KINDS.includes(kind)) return { ok: false, error: "Tipo de producto no válido" };
    const av = parseAvailability({ availability: form.get("availability") ?? "AVAILABLE", until: form.get("availabilityUntil") });
    if (!av.ok) return { ok: false, error: av.error };
    const minStock = Number(form.get("minStock") ?? 0);
    if (!Number.isInteger(minStock) || minStock < 0 || minStock > 1_000_000) return { ok: false, error: "El stock mínimo debe ser un entero de 0 a 1 000 000" };
    const description = txt(form.get("description"), 500), note = txt(form.get("availabilityNote"), 200), sku = txt(form.get("sku"), 40);
    return {
      ok: true,
      input: {
        name, sku: sku || null, unit: txt(form.get("unit"), 20) || "unidad", priceCents: parsePriceCents(form.get("price") ?? "0"), minStock, isActive: form.get("isActive") !== "0",
        kind: kind as Kind, sellable: form.get("sellable") === "on" || (form.get("sellable") === null && kind === "FINISHED"), categoryId: txt(form.get("categoryId"), 60) || null,
        description: description || null, unitCostMilli: parseSolesToMilli(form.get("cost")), availability: av.availability, availabilityUntil: av.until, availabilityNote: note || null, reason: txt(form.get("reason"), 200) || null,
      },
    };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "Revisa los datos del formulario" }; }
}
