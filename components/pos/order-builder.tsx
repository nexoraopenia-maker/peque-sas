"use client";
import { useEffect, useMemo, useState } from "react";
import { createOrderAction } from "@/actions/pos";
import { formatSoles } from "@/lib/billing/money";
import type { Selection } from "@/lib/menu/engine";
import type { Dish } from "@/lib/menu/service";
import { Configurator } from "@/components/menu/configurator";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type BuilderProduct = { id: string; name: string; priceCents: number; category: string | null; categorySort?: number; stock: number | null; makeable: number | null };
/** Destinos de «Cargar a cuenta»: menores con sesión abierta y eventos (valor «SESSION:<id>» o «EVENT:<id>»). */
export type ChargeTargetOption = { value: string; label: string };
type Row = { qty: number; notes: string };
/** Plato armado en el configurador: una línea por cada combinación distinta. El precio mostrado es una vista previa; el servidor lo recalcula al enviar. */
type Armed = { key: number; productId: string; name: string; selections: Selection[]; qty: number; unitPriceCents: number; summary: string; notes: string };

/**
 * Armador de comandas: toca un producto para sumarlo, ajusta cantidades y agrega una nota por ítem («sin cebolla»). Los productos con opciones (hamburguesa, pizza,
 * helado, waffle, malteada, postre, bebida…) se arman con el configurador: eligen tamaño, ingredientes y extras, ven el dibujo y el precio, y la comanda lleva el detalle a cocina.
 * El precio lo calcula el servidor (aquí solo se muestra una vista previa); la clave de operación evita que un doble toque cree dos comandas.
 */
export function OrderBuilder({ products, dishes = [], accountId, tableId, kind, keyValue, submitLabel = "Enviar comanda a cocina", targets = [] }: { products: BuilderProduct[]; dishes?: Dish[]; accountId?: string; tableId?: string; kind?: "TABLE" | "TAKEAWAY" | "COUNTER"; keyValue: string; submitLabel?: string; targets?: ChargeTargetOption[] }) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [armed, setArmed] = useState<Armed[]>([]);
  const [open, setOpen] = useState<Dish | null>(null);
  const [q, setQ] = useState("");
  const [customer, setCustomer] = useState("");
  const [notes, setNotes] = useState("");
  const chargeable = !accountId && !tableId && (kind === "TAKEAWAY" || kind === "COUNTER");
  const dishOf = useMemo(() => new Map(dishes.map((d) => [d.productId, d])), [dishes]);
  const [cat, setCat] = useState<string>("ALL");
  /** Categorías con productos, en el orden que define el administrador en Productos (sortOrder); «Otros» (sin categoría) al final. */
  const categories = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) { const k = p.category ?? "Otros"; m.set(k, Math.min(m.get(k) ?? 99999, p.category ? (p.categorySort ?? 0) : 99999)); }
    return [...m].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], "es")).map(([name]) => name);
  }, [products]);
  const byCat = useMemo(() => {
    const m = new Map<string, BuilderProduct[]>();
    for (const p of products.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()))) { const k = p.category ?? "Otros"; if (cat !== "ALL" && k !== cat) continue; m.set(k, [...(m.get(k) ?? []), p]); }
    return [...m].sort((a, b) => categories.indexOf(a[0]) - categories.indexOf(b[0]));
  }, [products, q, cat, categories]);
  useEffect(() => { if (!open) return; const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [open]);
  const chosen = products.filter((p) => (rows[p.id]?.qty ?? 0) > 0);
  const total = chosen.reduce((n, p) => n + p.priceCents * rows[p.id]!.qty, 0) + armed.reduce((n, a) => n + a.unitPriceCents * a.qty, 0);
  const count = chosen.reduce((n, p) => n + rows[p.id]!.qty, 0) + armed.reduce((n, a) => n + a.qty, 0);
  const set = (id: string, f: (r: Row) => Row) => setRows((s) => { const r = f(s[id] ?? { qty: 0, notes: "" }); const n = { ...s }; if (r.qty <= 0) delete n[id]; else n[id] = r; return n; });
  const setArm = (key: number, f: (a: Armed) => Armed | null) => setArmed((cur) => cur.flatMap((a) => { if (a.key !== key) return [a]; const n = f(a); return n ? [n] : []; }));
  const payload = JSON.stringify([...chosen.map((p) => ({ productId: p.id, quantity: rows[p.id]!.qty, notes: rows[p.id]!.notes })), ...armed.map((a) => ({ productId: a.productId, quantity: a.qty, notes: a.notes, selections: a.selections }))]);

  return (
    <>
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
      {categories.length > 1 && (
        <div role="group" aria-label="Categorías" className="flex gap-2 overflow-x-auto pb-1" data-testid="category-bar">
          {["ALL", ...categories].map((c) => (
            <button key={c} type="button" onClick={() => setCat(c)} aria-pressed={cat === c} data-testid={`cat-${c}`}
              className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${cat === c ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>{c === "ALL" ? "Todo" : c}</button>
          ))}
        </div>
      )}
      {byCat.map(([cat, list]) => (
        <section key={cat} className="space-y-1">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{cat}</h3>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((p) => {
              const r = rows[p.id], dish = dishOf.get(p.id), mine = armed.filter((a) => a.productId === p.id).reduce((n, a) => n + a.qty, 0);
              return (
                <li key={p.id} className={`rounded-md border p-2 text-sm ${r || mine ? "border-primary bg-primary/5" : "border-border"}`}>
                  {dish ? (
                    <button type="button" className="flex w-full items-start justify-between gap-2 text-left" onClick={() => setOpen(dish)} aria-label={`Armar ${p.name}`} data-testid={`arm-${p.name}`}>
                      <span className="font-bold">{p.name}<span className="ml-1 rounded bg-primary/10 px-1 text-[10px] font-semibold uppercase">Armar</span></span><span className="whitespace-nowrap">desde {formatSoles(p.priceCents)}</span>
                    </button>
                  ) : (
                    <button type="button" className="flex w-full items-start justify-between gap-2 text-left" onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty + 1 }))} aria-label={`Agregar ${p.name}`}>
                      <span className="font-bold">{p.name}</span><span className="whitespace-nowrap">{formatSoles(p.priceCents)}</span>
                    </button>
                  )}
                  <p className="text-xs text-muted-foreground">{p.makeable !== null ? `Se pueden preparar ${p.makeable}` : p.stock !== null ? `Stock ${p.stock}` : ""}{mine > 0 ? ` · ${mine} armado(s) en la comanda` : ""}</p>
                  {r && !dish && (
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

      {armed.length > 0 && (
        <section className="space-y-1 rounded-md border border-border p-2" aria-label="Platos armados" data-testid="armed-list">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Platos armados</h3>
          <ul className="space-y-2">{armed.map((a) => (
            <li key={a.key} className="space-y-1 text-sm" data-testid="armed-item">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{a.name}</span><span>{formatSoles(a.unitPriceCents)}</span>
                <Button type="button" size="xs" variant="outline" aria-label={`Quitar uno de ${a.name} armado`} onClick={() => setArm(a.key, (x) => (x.qty > 1 ? { ...x, qty: x.qty - 1 } : null))}>−</Button>
                <span className="min-w-6 text-center font-semibold" data-testid="armed-qty">{a.qty}</span>
                <Button type="button" size="xs" variant="outline" aria-label={`Sumar uno de ${a.name} armado`} onClick={() => setArm(a.key, (x) => ({ ...x, qty: Math.min(20, x.qty + 1) }))}>+</Button>
                <Button type="button" size="xs" variant="ghost" aria-label={`Quitar ${a.name} armado`} onClick={() => setArm(a.key, () => null)}>Quitar</Button></div>
              {a.summary && <p className="text-xs text-muted-foreground">{a.summary}</p>}
              <label className="flex items-center gap-1 text-xs"><span className="sr-only">Nota de {a.name} armado</span><Input value={a.notes} onChange={(e) => setArm(a.key, (x) => ({ ...x, notes: e.target.value }))} maxLength={60} placeholder="Nota (para cocina)" className="h-7 max-w-xs text-xs" aria-label={`Nota de ${a.name} armado`} /></label>
            </li>))}</ul>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
        <p className="text-sm">{count === 0 ? "Toca los productos para armar la comanda." : <><span className="font-semibold">{count}</span> ítems · <span className="font-semibold" data-testid="builder-total">{formatSoles(total)}</span></>}</p>
        {!chargeable && <Button disabled={count === 0}>{submitLabel}</Button>}
      </div>
      {chargeable && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3" data-testid="order-modes" role="group" aria-label="Qué hacer con el pedido">
          <div className="flex flex-wrap items-end gap-2">
            <Button size="lg" name="mode" value="PAY" disabled={count === 0} data-testid="mode-pay" className="min-h-12 flex-1 text-base">Cobrar ahora</Button>
            <div className="flex min-w-[16rem] flex-[2] flex-wrap items-end gap-2">
              <label className="min-w-40 flex-1 text-xs font-medium">Cuenta (niño o evento)
                <select name="chargeTo" defaultValue="" className="mt-1 h-12 w-full rounded-md border border-input bg-background px-2 text-base" data-testid="charge-to">
                  <option value="">{targets.length === 0 ? "No hay cuentas activas" : "Elige…"}</option>
                  {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select></label>
              <Button size="lg" variant="outline" name="mode" value="CHARGE" disabled={count === 0 || targets.length === 0} data-testid="mode-charge" className="min-h-12 text-base">Cargar a cuenta</Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground"><b>Cobrar ahora</b>: clientes de paso; la comanda va a cocina y cobras en la pantalla siguiente. <b>Cargar a cuenta</b>: la comanda va a cocina y queda en la cuenta del niño o del evento; no se cobra aquí, se cobra una sola vez con su salida o cierre.</p>
        </div>
      )}

    </form>
      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label={`Armar ${open.name}`} data-testid="arm-dialog" onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}>
          <div className="w-full max-w-4xl space-y-3 rounded-xl bg-background p-4 shadow-xl">
            <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold">{open.name}</h2><Button type="button" size="sm" variant="outline" onClick={() => setOpen(null)} data-testid="arm-close">Cerrar</Button></div>
            <Configurator key={open.productId} name={open.name} template={open.template} config={open.config} groups={open.groups} addLabel="Agregar a la comanda"
              onAdd={(r) => { setArmed((cur) => [...cur, { key: Date.now() + cur.length, productId: open.productId, name: open.name, selections: r.selections, qty: r.quantity, unitPriceCents: r.unitPriceCents, summary: r.summary, notes: "" }]); setOpen(null); }} />
          </div>
        </div>
      )}
    </>
  );
}
