"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { checkCouponAction, createOrderAction } from "@/actions/pos";
import { formatSoles } from "@/lib/billing/money";
import type { CouponPreview } from "@/lib/pos/coupon-pure";
import type { Selection } from "@/lib/menu/engine";
import type { Dish } from "@/lib/menu/service";
import { Configurator } from "@/components/menu/configurator";
import { OrderBar } from "@/components/pos/order-bar";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type BuilderProduct = { id: string; name: string; priceCents: number; category: string | null; categorySort?: number; stock: number | null; makeable: number | null };
/** Destinos de «Cargar a cuenta»: menores con sesión abierta y eventos (valor «SESSION:<id>» o «EVENT:<id>»). */
export type ChargeTargetOption = { value: string; label: string };
/** Cuenta abierta a la que se puede asociar un «Cupón 5D» sin rehacer su pedido. */
export type CouponAccount = { accountId: string; label: string; totalCents: number };
type Row = { qty: number; notes: string };
/** Plato armado en el configurador: una línea por cada combinación distinta. El precio mostrado es una vista previa; el servidor lo recalcula al enviar. */
type Armed = { key: number; productId: string; name: string; selections: Selection[]; qty: number; unitPriceCents: number; summary: string; notes: string };
type Mode = "CARTA" | "CUPON";

/**
 * Toma de pedido en un solo cajón (V2-17). Arriba, 2 opciones:
 * - «Carta digital»: categorías en negrita y 1 toque por producto; los platos con opciones (hamburguesa, pizza, helado…) se arman en el configurador.
 * - «Cupón 5D»: valida un cupón (solo lectura) y lo asocia a ESTE pedido o a una cuenta abierta, sin rehacer la orden. El descuento lo aplica el servidor al cobrar.
 * El precio lo calcula el servidor (aquí solo se muestra una vista previa); la clave de operación evita que un doble toque cree dos comandas.
 */
export function OrderBuilder({ products, dishes = [], accountId, tableId, kind, keyValue, submitLabel = "Enviar pedido", back, couponEnabled = false, couponAccounts = [], targets = [], cashOpen = true, inSheet = false }: {
  products: BuilderProduct[]; dishes?: Dish[]; accountId?: string; tableId?: string; kind?: "TABLE" | "TAKEAWAY" | "COUNTER"; keyValue: string; submitLabel?: string;
  /** "/pos": tras enviar, vuelve a la cola en lugar de abrir la cuenta */
  back?: string; couponEnabled?: boolean; couponAccounts?: CouponAccount[];
  /** V2-16: destinos de «Cargar a cuenta» (niño o evento) para pedidos para llevar / mostrador */
  targets?: ChargeTargetOption[];
  /** V2-21: sin turno de caja abierto no se ofrece «Enviar a caja» / «Cobrar ahora» */
  cashOpen?: boolean;
  /** El armador va dentro del cajón de «Cafetería y mesas» (a pantalla completa, sin navegación inferior debajo): la barra se pega al borde del cajón */
  inSheet?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("CARTA");
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [armed, setArmed] = useState<Armed[]>([]);
  const [open, setOpen] = useState<Dish | null>(null);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [customer, setCustomer] = useState("");
  const [notes, setNotes] = useState("");
  const [code, setCode] = useState("");
  const [preview, setPreview] = useState<CouponPreview | null>(null);
  const [attached, setAttached] = useState<string | null>(null);
  const [checking, startCheck] = useTransition();
  const dishOf = useMemo(() => new Map(dishes.map((d) => [d.productId, d])), [dishes]);
  const chargeable = !accountId && !tableId && (kind === "TAKEAWAY" || kind === "COUNTER");
  /** Categorías con productos, en el orden que define el administrador en Productos (sortOrder); «Otros» (sin categoría) al final. */
  const cats = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) { const k = p.category ?? "Otros"; m.set(k, Math.min(m.get(k) ?? 99999, p.category ? (p.categorySort ?? 0) : 99999)); }
    return [...m].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], "es")).map(([name]) => name);
  }, [products]);
  const byCat = useMemo(() => {
    const m = new Map<string, BuilderProduct[]>();
    const term = q.trim().toLowerCase();
    for (const p of products.filter((x) => x.name.toLowerCase().includes(term) && (term || !cat || (x.category ?? "Otros") === cat))) { const k = p.category ?? "Otros"; m.set(k, [...(m.get(k) ?? []), p]); }
    return [...m].sort((a, b) => cats.indexOf(a[0]) - cats.indexOf(b[0]));
  }, [products, q, cat, cats]);
  useEffect(() => { if (!open) return; const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, [open]);
  const chosen = products.filter((p) => (rows[p.id]?.qty ?? 0) > 0);
  const total = chosen.reduce((n, p) => n + p.priceCents * rows[p.id]!.qty, 0) + armed.reduce((n, a) => n + a.unitPriceCents * a.qty, 0);
  const count = chosen.reduce((n, p) => n + rows[p.id]!.qty, 0) + armed.reduce((n, a) => n + a.qty, 0);
  const set = (id: string, f: (r: Row) => Row) => setRows((s) => { const r = f(s[id] ?? { qty: 0, notes: "" }); const n = { ...s }; if (r.qty <= 0) delete n[id]; else n[id] = r; return n; });
  const setArm = (key: number, f: (a: Armed) => Armed | null) => setArmed((cur) => cur.flatMap((a) => { if (a.key !== key) return [a]; const n = f(a); return n ? [n] : []; }));
  const payload = JSON.stringify([...chosen.map((p) => ({ productId: p.id, quantity: rows[p.id]!.qty, notes: rows[p.id]!.notes })), ...armed.map((a) => ({ productId: a.productId, quantity: a.qty, notes: a.notes, selections: a.selections }))]);
  const check = () => startCheck(async () => { setPreview(await checkCouponAction(code, total)); });
  const tab = (m: Mode, label: string) => (
    <button type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} data-testid={`mode-${m.toLowerCase()}`}
      className={`min-h-12 flex-1 rounded-lg px-4 text-base font-bold transition-colors ${mode === m ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:bg-muted"}`}>{label}</button>
  );

  return (
    <>
    <form action={createOrderAction} className="flex flex-col gap-3" data-testid="order-builder">
      <input type="hidden" name="key" value={keyValue} />
      {accountId && <input type="hidden" name="accountId" value={accountId} />}
      {tableId && <input type="hidden" name="tableId" value={tableId} />}
      {kind && <input type="hidden" name="kind" value={kind} />}
      {back && <input type="hidden" name="back" value={back} />}
      {attached && <input type="hidden" name="coupon" value={attached} />}
      <input type="hidden" name="items" value={payload} />

      <div role="tablist" aria-label="Cómo se pide" className="flex gap-1 rounded-xl border border-border bg-muted/40 p-1">{tab("CARTA", "Carta digital")}{tab("CUPON", "Cupón 5D")}</div>
      {attached && <p className="flex flex-wrap items-center gap-2 rounded-md border border-success/50 bg-success/10 px-3 py-2 text-sm" data-testid="coupon-attached">Cupón <strong>{attached}</strong> asociado: se aplicará al cobrar esta cuenta.<button type="button" className="underline" onClick={() => setAttached(null)}>Quitar</button></p>}

      {mode === "CARTA" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Buscar producto"><Input value={q} onChange={(e) => setQ(e.target.value)} className="w-52" autoComplete="off" /></Field>
            {!accountId && kind !== "TABLE" && <Field label="Nombre del cliente (opcional)"><Input name="customer" value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={60} className="w-52" /></Field>}
            <Field label="Nota para cocina (opcional)"><Input name="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} className="w-64" /></Field>
          </div>
          {cats.length > 1 && (
            <nav aria-label="Categorías" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" data-testid="category-chips">
              {[null, ...cats].map((c) => (
                <button key={c ?? "*"} type="button" onClick={() => setCat(c)} aria-pressed={cat === c}
                  className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold whitespace-nowrap ${cat === c ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>{c ?? "Todo"}</button>
              ))}
            </nav>
          )}
          {products.length === 0 && <p className="text-sm text-muted-foreground">No hay productos disponibles para vender. Revisa el catálogo en Inventario.</p>}
          {byCat.map(([c, list], i) => (
            <section key={c} className={`space-y-1.5 ${i === byCat.length - 1 ? "pb-16" : ""}`} data-testid="product-section">
              <h3 className="text-base font-extrabold tracking-wide uppercase">{c}</h3>
              <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
                {list.map((p) => {
                  const r = rows[p.id], dish = dishOf.get(p.id), mine = armed.filter((a) => a.productId === p.id).reduce((n, a) => n + a.qty, 0);
                  return (
                    <li key={p.id} className={`scroll-mb-32 rounded-xl border-2 text-sm ${r || mine ? "border-primary bg-primary/5" : "border-border bg-card"}`}>
                      {dish ? (
                        <button type="button" className="flex min-h-16 w-full flex-col items-start justify-between gap-1 p-2.5 text-left" onClick={() => setOpen(dish)} aria-label={`Armar ${p.name}`} data-testid={`arm-${p.name}`}>
                          <span className="font-semibold">{p.name}<span className="ml-1 rounded bg-primary/10 px-1 text-[10px] font-semibold uppercase">Armar</span></span><span className="text-muted-foreground">desde {formatSoles(p.priceCents)}</span>
                        </button>
                      ) : (
                        <button type="button" className="flex min-h-16 w-full flex-col items-start justify-between gap-1 p-2.5 text-left" onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty + 1 }))} aria-label={`Agregar ${p.name}`}>
                          <span className="font-semibold">{p.name}</span><span className="text-muted-foreground">{formatSoles(p.priceCents)}</span>
                        </button>
                      )}
                      {(p.makeable !== null || p.stock !== null || mine > 0) && <p className="px-2.5 pb-1 text-xs text-muted-foreground">{p.makeable !== null ? `Se pueden preparar ${p.makeable}` : p.stock !== null ? `Stock ${p.stock}` : ""}{mine > 0 ? ` · ${mine} armado(s)` : ""}</p>}
                      {r && !dish && (
                        <div className="flex flex-wrap items-center gap-1 border-t border-border p-2">
                          <Button type="button" size="sm" variant="outline" aria-label={`Quitar uno de ${p.name}`} onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty - 1 }))}>−</Button>
                          <span className="min-w-6 text-center font-semibold" data-testid={`qty-${p.name}`}>{r.qty}</span>
                          <Button type="button" size="sm" variant="outline" aria-label={`Sumar uno de ${p.name}`} onClick={() => set(p.id, (x) => ({ ...x, qty: x.qty + 1 }))}>+</Button>
                          <label className="flex min-w-0 flex-1 items-center gap-1 text-xs"><span className="sr-only">Nota de {p.name}</span><Input value={r.notes} onChange={(e) => set(p.id, (x) => ({ ...x, notes: e.target.value }))} maxLength={120} placeholder="Nota (sin hielo…)" className="h-8 min-w-20 text-xs" aria-label={`Nota de ${p.name}`} /></label>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {mode === "CUPON" && (
        <section className="space-y-3 rounded-xl border border-border p-3" aria-label="Cupón 5D" data-testid="coupon-panel">
          {!couponEnabled ? (
            <p className="text-sm text-muted-foreground">Los cupones requieren el módulo «Marketing y fidelización». Puedes seguir con la carta digital.</p>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Asocia un cupón o beneficio al pedido o a una cuenta abierta sin rehacer la orden. El descuento se valida y se aplica al cobrar.</p>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Código del cupón"><Input value={code} onChange={(e) => { setCode(e.target.value.toUpperCase()); setPreview(null); }} maxLength={32} className="w-48 uppercase" autoComplete="off" autoCapitalize="characters" /></Field>
                <Button type="button" variant="outline" onClick={check} disabled={!code.trim() || checking} data-testid="coupon-check">{checking ? "Validando…" : "Validar cupón"}</Button>
              </div>
              {preview && !preview.ok && <p role="alert" className="text-sm font-medium text-danger-fg" data-testid="coupon-error">{preview.error}</p>}
              {preview?.ok && (
                <div className="space-y-2" data-testid="coupon-ok">
                  <p className="text-sm"><strong>{preview.code}</strong> · {preview.summary}{preview.discountCents !== null ? ` · en este pedido: −${formatSoles(preview.discountCents)}` : ""}</p>
                  {preview.warnings.map((w) => <p key={w} className="text-xs text-warning-fg">{w}</p>)}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => { setAttached(preview.code); setMode("CARTA"); }} data-testid="coupon-attach">Asociar a este pedido</Button>
                    {couponAccounts.map((a) => (
                      <Link key={a.accountId} href={`/pos/tab/${a.accountId}?cupon=${encodeURIComponent(preview.code)}#cobrar`} className="inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted" data-testid="coupon-account">
                        Aplicar a {a.label} · {formatSoles(a.totalCents)}
                      </Link>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">Reservas y cumpleaños: su cobro todavía no admite cupones; carga el pedido a la reserva y cobra el cupón aparte.</p>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {armed.length > 0 && (
        <section className="space-y-1 rounded-md border border-border p-2" aria-label="Platos armados" data-testid="armed-list">
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Platos armados</h3>
          <ul className="space-y-2">{armed.map((a) => (
            <li key={a.key} className="space-y-1 text-sm" data-testid="armed-item">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{a.name}</span><span>{formatSoles(a.unitPriceCents)}</span>
                <Button type="button" size="sm" variant="outline" aria-label={`Quitar uno de ${a.name} armado`} onClick={() => setArm(a.key, (x) => (x.qty > 1 ? { ...x, qty: x.qty - 1 } : null))}>−</Button>
                <span className="min-w-6 text-center font-semibold" data-testid="armed-qty">{a.qty}</span>
                <Button type="button" size="sm" variant="outline" aria-label={`Sumar uno de ${a.name} armado`} onClick={() => setArm(a.key, (x) => ({ ...x, qty: Math.min(20, x.qty + 1) }))}>+</Button>
                <Button type="button" size="sm" variant="ghost" aria-label={`Quitar ${a.name} armado`} onClick={() => setArm(a.key, () => null)}>Quitar</Button></div>
              {a.summary && <p className="text-xs text-muted-foreground">{a.summary}</p>}
              <label className="flex items-center gap-1 text-xs"><span className="sr-only">Nota de {a.name} armado</span><Input value={a.notes} onChange={(e) => setArm(a.key, (x) => ({ ...x, notes: e.target.value }))} maxLength={60} placeholder="Nota (para cocina)" className="h-8 max-w-xs text-xs" aria-label={`Nota de ${a.name} armado`} /></label>
            </li>))}</ul>
        </section>
      )}

      <OrderBar count={count} totalCents={total} secondaryLabel={submitLabel} cashOpen={cashOpen} chargeable={chargeable} targets={targets} inSheet={inSheet} />
    </form>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label={`Armar ${open.name}`} data-testid="arm-dialog" onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}>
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
