"use client";
import { useMemo, useState } from "react";
import { createOrderAction } from "@/actions/pos";
import { formatSoles } from "@/lib/billing/money";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type BuilderProduct = { id: string; name: string; priceCents: number; category: string | null; stock: number | null; makeable: number | null };
type Row = { qty: number; notes: string };

/**
 * Armador de comandas: toca un producto para sumarlo, ajusta cantidades y agrega una nota por ítem («sin cebolla»). El precio lo calcula el servidor
 * (aquí solo se muestra una vista previa); la clave de operación evita que un doble toque cree dos comandas.
 */
export function OrderBuilder({ products, accountId, tableId, kind, keyValue, submitLabel = "Enviar comanda a cocina" }: { products: BuilderProduct[]; accountId?: string; tableId?: string; kind?: "TABLE" | "TAKEAWAY" | "COUNTER"; keyValue: string; submitLabel?: string }) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [q, setQ] = useState("");
  const [customer, setCustomer] = useState("");
  const [notes, setNotes] = useState("");
  const byCat = useMemo(() => {
    const m = new Map<string, BuilderProduct[]>();
    for (const p of products.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()))) { const k = p.category ?? "Otros"; m.set(k, [...(m.get(k) ?? []), p]); }
    return [...m];
  }, [products, q]);
  const chosen = products.filter((p) => (rows[p.id]?.qty ?? 0) > 0);
  const total = chosen.reduce((n, p) => n + p.priceCents * rows[p.id]!.qty, 0);
  const set = (id: string, f: (r: Row) => Row) => setRows((s) => { const r = f(s[id] ?? { qty: 0, notes: "" }); const n = { ...s }; if (r.qty <= 0) delete n[id]; else n[id] = r; return n; });
  const payload = JSON.stringify(chosen.map((p) => ({ productId: p.id, quantity: rows[p.id]!.qty, notes: rows[p.id]!.notes })));

  return (
    <form action={createOrderAction} className="space-y-3 rounded-lg border border-border p-3" data-testid="order-builder">
      <input type="hidden" name="key" value={keyValue} />
      {accountId && <input type="hidden" name="accountId" value={accountId} />}
      {tableId && <input type="hidden" name="tableId" value={tableId} />}
      {kind && <input type="hidden" name="kind" value={kind} />}
      <input type="hidden" name="items" value={payload} />
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Buscar producto"><Input value={q} onChange={(e) => setQ(e.target.value)} className="w-52" autoComplete="off" /></Field>
        {!accountId && kind !== "TABLE" && <Field label="Nombre del cliente (opcional)"><Input name="customer" value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={60} className="w-52" /></Field>}
        <Field label="Nota para cocina (opcional)"><Input name="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} className="w-64" /></Field>
      </div>
      {products.length === 0 && <p className="text-sm text-muted-foreground">No hay productos disponibles para vender. Revisa el catálogo en Inventario.</p>}
      {byCat.map(([cat, list]) => (
        <section key={cat} className="space-y-1">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{cat}</h3>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((p) => {
              const r = rows[p.id];
              return (
                <li key={p.id} className={`rounded-md border p-2 text-sm ${r ? "border-primary bg-primary/5" : "border-border"}`}>
                  <button type="button" className="flex w-full items-start justify-between gap-2 text-left" onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty + 1 }))} aria-label={`Agregar ${p.name}`}>
                    <span className="font-medium">{p.name}</span><span className="whitespace-nowrap">{formatSoles(p.priceCents)}</span>
                  </button>
                  <p className="text-xs text-muted-foreground">{p.makeable !== null ? `Se pueden preparar ${p.makeable}` : p.stock !== null ? `Stock ${p.stock}` : ""}</p>
                  {r && (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Button type="button" size="xs" variant="outline" aria-label={`Quitar uno de ${p.name}`} onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty - 1 }))}>−</Button>
                      <span className="min-w-6 text-center font-semibold" data-testid={`qty-${p.name}`}>{r.qty}</span>
                      <Button type="button" size="xs" variant="outline" aria-label={`Sumar uno de ${p.name}`} onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty + 1 }))}>+</Button>
                      <label className="flex flex-1 items-center gap-1 text-xs"><span className="sr-only">Nota de {p.name}</span><Input value={r.notes} onChange={(e) => set(p.id, (x) => ({ ...x, notes: e.target.value }))} maxLength={120} placeholder="Nota (sin cebolla…)" className="h-7 min-w-24 text-xs" aria-label={`Nota de ${p.name}`} /></label>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <p className="text-sm">{chosen.length === 0 ? "Toca los productos para armar la comanda." : <><span className="font-semibold">{chosen.reduce((n, p) => n + rows[p.id]!.qty, 0)}</span> ítems · <span className="font-semibold" data-testid="builder-total">{formatSoles(total)}</span></>}</p>
        <Button disabled={chosen.length === 0}>{submitLabel}</Button>
      </div>
    </form>
  );
}
