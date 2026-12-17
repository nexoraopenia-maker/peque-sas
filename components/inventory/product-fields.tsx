import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { AVAILABILITY_LABEL } from "@/lib/inventory/availability";
import { KIND_LABEL, KINDS, type CatalogRow } from "@/lib/inventory/catalog";
import { formatMilliAsSoles } from "@/lib/inventory/pricing";

const dateOnly = (d: Date | null) => (d ? new Date(d.getTime() - 5 * 3600_000).toISOString().slice(0, 10) : "");

/** Campos comunes de alta y edición de un producto. Cada control lleva su etiqueta visible. */
export function ProductFields({ p, categories, withReason = false }: { p?: CatalogRow; categories: { id: string; name: string }[]; withReason?: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Field label="Producto"><Input name="name" required maxLength={80} defaultValue={p?.name ?? ""} /></Field>
      <Field label="Tipo"><Select name="kind" defaultValue={p?.kind ?? "FINISHED"}>{KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</Select></Field>
      <Field label="Categoría"><Select name="categoryId" defaultValue={p?.categoryId ?? ""}><option value="">Sin categoría</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      <Field label="SKU"><Input name="sku" maxLength={40} defaultValue={p?.sku ?? ""} /></Field>
      <Field label="Precio de venta (S/)"><Input name="price" inputMode="decimal" required defaultValue={p ? (p.priceCents / 100).toFixed(2) : "0.00"} /></Field>
      <Field label="Costo por unidad (S/)" hint="Puede tener hasta 5 decimales (ej. 0.0200 por gramo)."><Input name="cost" inputMode="decimal" defaultValue={p?.unitCostMilli !== null && p?.unitCostMilli !== undefined && !p.costFromRecipe ? formatMilliAsSoles(p.unitCostMilli) : ""} placeholder={p?.costFromRecipe ? "Calculado por la receta" : ""} /></Field>
      <Field label="Unidad"><Input name="unit" maxLength={20} defaultValue={p?.unit ?? "unidad"} /></Field>
      <Field label="Stock mínimo (alerta)"><Input name="minStock" type="number" min="0" max="1000000" required defaultValue={p?.minStock ?? 0} /></Field>
      <Field label="Disponibilidad"><Select name="availability" defaultValue={p?.availability ?? "AVAILABLE"}>{(Object.keys(AVAILABILITY_LABEL) as (keyof typeof AVAILABILITY_LABEL)[]).map((a) => <option key={a} value={a}>{AVAILABILITY_LABEL[a]}</option>)}</Select></Field>
      <Field label="Hasta (fecha, opcional)" hint="Pasada esa fecha vuelve a estar disponible."><Input name="availabilityUntil" type="date" defaultValue={dateOnly(p?.availabilityUntil ?? null)} /></Field>
      <Field label="Nota de disponibilidad"><Input name="availabilityNote" maxLength={200} defaultValue={p?.availabilityNote ?? ""} /></Field>
      <Field label="Descripción"><Input name="description" maxLength={500} defaultValue={p?.description ?? ""} /></Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="sellable" defaultChecked={p ? p.sellable : true} /> Se vende (los insumos no)</label>
      {p && <Field label="Estado"><Select name="isActive" defaultValue={p.isActive ? "1" : "0"}><option value="1">Activo</option><option value="0">Desactivado (no se borra)</option></Select></Field>}
      {withReason && <Field label="Motivo del cambio de precio o costo" hint="Queda en el historial."><Input name="reason" maxLength={200} /></Field>}
    </div>
  );
}
