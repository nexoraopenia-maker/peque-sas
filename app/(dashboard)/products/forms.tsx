"use client";
import { useActionState } from "react";
import { createProductAction, registerMovementAction } from "@/actions/products";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export function ProductForm() {
  const [s, action, pending] = useActionState(createProductAction, undefined);
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-5">
      <Field label="Producto"><Input name="name" required className="sm:col-span-2" /></Field>
      <Field label="SKU"><Input name="sku" /></Field>
      <Field label="Precio S/"><Input name="priceCents" type="number" step="0.01" min="0" required /></Field>
      <Field label="Stock mínimo"><Input name="minStock" type="number" min="0" defaultValue={0} required /></Field>
      {s?.error && <p role="alert" className="text-sm text-danger-fg sm:col-span-5">{s.error}</p>}
      <Button disabled={pending} className="sm:col-span-5">Crear producto</Button>
    </form>
  );
}

export function MovementForm({ products }: { products: { id: string; name: string }[] }) {
  const [s, action, pending] = useActionState(registerMovementAction, undefined);
  const sel = "h-9 rounded-md border border-input bg-background px-3 text-sm";
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-5">
      <Field label="Producto"><select name="productId" required className={sel}>
        {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></Field>
      <Field label="Tipo"><select name="type" className={sel}>
        <option value="IN">Entrada</option>
        <option value="OUT">Salida</option>
        <option value="ADJUST">Ajuste (fija el stock)</option>
      </select></Field>
      <Field label="Cantidad"><Input name="quantity" type="number" min="0" required /></Field>
      <Field label="Motivo"><Input name="reason" /></Field>
      <Button disabled={pending || products.length === 0}>Registrar</Button>
      {s?.error && <p role="alert" className="text-sm text-danger-fg sm:col-span-5">{s.error}</p>}
    </form>
  );
}
