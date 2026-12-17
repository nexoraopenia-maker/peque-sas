"use client";
import { useState } from "react";
import { saveRecipeAction } from "@/actions/inventory";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export type IngredientOption = { id: string; label: string; unit: string };
type Line = { key: number; ingredientId: string; quantity: string };

/** Editor de la ficha técnica: una fila por ingrediente (cantidad en la unidad del ingrediente: g, ml, unidad…). El servidor vuelve a validar todo. */
export function RecipeEditor({ productId, options, initial, notes, deduct }: { productId: string; options: IngredientOption[]; initial: { ingredientId: string; quantity: number }[]; notes: string; deduct: boolean }) {
  const [lines, setLines] = useState<Line[]>(() => (initial.length ? initial.map((l, i) => ({ key: i, ingredientId: l.ingredientId, quantity: String(l.quantity) })) : [{ key: 0, ingredientId: "", quantity: "" }]));
  const [next, setNext] = useState(initial.length + 1);
  const unitOf = (id: string) => options.find((o) => o.id === id)?.unit ?? "";
  return (
    <form action={saveRecipeAction} className="space-y-3 rounded-lg border border-border p-4" data-testid="recipe-form">
      <input type="hidden" name="productId" value={productId} />
      <ul className="space-y-2">
        {lines.map((l, i) => (
          <li key={l.key} className="grid items-end gap-2 sm:grid-cols-[1fr_9rem_auto]" data-testid="recipe-line">
            <Field label={`Ingrediente ${i + 1}`}>
              <Select name="ingredientId" value={l.ingredientId} onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, ingredientId: e.target.value } : x)))}>
                <option value="">— elegir —</option>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label={`Cantidad ${i + 1}${unitOf(l.ingredientId) ? ` (${unitOf(l.ingredientId)})` : ""}`}>
              <Input name="quantity" type="number" min="1" max="1000000" step="1" value={l.quantity} onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, quantity: e.target.value } : x)))} />
            </Field>
            <Button type="button" variant="ghost" size="sm" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : [{ key: next, ingredientId: "", quantity: "" }]))}>Quitar</Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="outline" size="sm" onClick={() => { setLines((ls) => [...ls, { key: next, ingredientId: "", quantity: "" }]); setNext((n) => n + 1); }}>+ Agregar ingrediente</Button>
      <Field label="Notas de preparación (ficha técnica)"><Input name="notes" maxLength={1000} defaultValue={notes} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="deduct" defaultChecked={deduct} /> Al vender, descontar los ingredientes de esta receta (en lugar del stock propio del producto)</label>
      <Button>Guardar receta</Button>
    </form>
  );
}
