"use client";
import { useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { Button } from "@/components/ui/button";
import { chargeAccountAction } from "@/actions/accounts";
import { formatSoles } from "@/lib/billing/money";

export type ChargeProduct = { id: string; name: string; priceCents: number; stock: number };

/**
 * «Cargar consumo»: cajón que se abre desde la tarjeta de la cuenta, con los productos como botones grandes (táctil) y un cargo libre. Un toque en un producto lo carga a la cuenta
 * (cantidad 1; se puede subir antes). La clave de operación evita que un doble toque cargue dos veces. El servidor decide a qué tipo de cuenta se carga y qué permiso exige.
 */
export function ChargeDrawer({ accountId, title, products, canFree = true, back = "cuentas" }: { accountId: string; title: string; products: ChargeProduct[]; canFree?: boolean; back?: "cuentas" | "caja" }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [qty, setQty] = useState(1);
  const [key, setKey] = useState("");   // clave de operación nueva cada vez que se abre el cajón (se genera en el evento, no al dibujar)
  const list = products.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <Button type="button" size="lg" className="min-h-11 flex-1" onClick={() => { setKey(`${accountId}-${Math.random().toString(36).slice(2)}-${Date.now()}`); setQty(1); setOpen(true); }} data-testid="charge-open">Cargar consumo</Button>
      <Drawer open={open} onOpenChange={setOpen} title="Cargar consumo" description={title}>
        <div className="space-y-4">
          {products.length > 0 && (
            <section className="space-y-2" aria-label="Productos">
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-40 flex-1 text-sm font-medium">Buscar producto
                  <input value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base" /></label>
                <label className="w-24 text-sm font-medium">Cantidad
                  <input type="number" min={1} max={99} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base" /></label>
              </div>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {list.map((p) => (
                  <li key={p.id}>
                    <form action={chargeAccountAction}>
                      <input type="hidden" name="accountId" value={accountId} /><input type="hidden" name="mode" value="product" /><input type="hidden" name="productId" value={p.id} />
                      <input type="hidden" name="quantity" value={qty} /><input type="hidden" name="key" value={`${key}-${p.id}`} /><input type="hidden" name="back" value={back === "caja" ? "caja" : "cuentas"} />
                      <button className="flex min-h-14 w-full items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" data-testid="charge-product">
                        <span className="min-w-0 font-bold break-words">{p.name}<span className="block text-xs font-normal text-muted-foreground">Stock {p.stock}</span></span>
                        <span className="shrink-0 font-semibold">{formatSoles(p.priceCents)}</span>
                      </button>
                    </form>
                  </li>
                ))}
                {list.length === 0 && <li className="text-sm text-muted-foreground">No hay productos con ese nombre.</li>}
              </ul>
            </section>
          )}
          {canFree && (
            <form action={chargeAccountAction} className="space-y-2 rounded-lg border border-border p-3" aria-label="Cargo libre">
              <h3 className="text-sm font-semibold">Cargo libre (servicio o extra)</h3>
              <input type="hidden" name="accountId" value={accountId} /><input type="hidden" name="mode" value="extra" /><input type="hidden" name="key" value={`${key}-extra`} /><input type="hidden" name="back" value={back === "caja" ? "caja" : "cuentas"} />
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-40 flex-[2] text-sm font-medium">Concepto<input name="description" required minLength={3} maxLength={160} placeholder="Ej.: Alquiler de mesa" className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base" /></label>
                <label className="w-28 text-sm font-medium">Importe (S/)<input name="amount" inputMode="decimal" required className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base" /></label>
                <label className="w-20 text-sm font-medium">Cant.<input name="quantity" type="number" min={1} max={1000} defaultValue={1} className="mt-1 h-11 w-full rounded-md border border-input bg-background px-3 text-base" /></label>
                <Button size="lg" variant="outline" className="min-h-11">Cargar</Button>
              </div>
            </form>
          )}
          {products.length === 0 && !canFree && <p className="text-sm text-muted-foreground">No hay productos para cargar.</p>}
        </div>
      </Drawer>
    </>
  );
}
