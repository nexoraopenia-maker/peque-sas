"use client";
import Link from "next/link";
import { useState } from "react";
import { settleTabAction } from "@/actions/pos";
import { formatSoles } from "@/lib/billing/money";
import type { PayMethod } from "@/components/pos/pay-lines";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * «Cobrar ahora» (V2-17): cobra TODA la cuenta del pedido con un medio de pago, sin salir de la cola. Usa la misma acción que la cuenta (`settleTabAction`):
 * venta en el turno de caja abierto, clave de operación (un doble toque no cobra dos veces) y la cuenta se cierra (otro cobro o carga posterior se rechaza).
 * Pagos mixtos, división por personas o comprobante: «Más opciones» abre la cuenta completa.
 */
export function QuickPay({ accountId, totalCents, methods, keyValue, cashOpen, couponEnabled, coupon = "" }: { accountId: string; totalCents: number; methods: PayMethod[]; keyValue: string; cashOpen: boolean; couponEnabled: boolean; coupon?: string }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(methods[0]?.code ?? "EFECTIVO");
  const [reference, setReference] = useState("");
  const m = methods.find((x) => x.code === code);
  if (!open) return <Button type="button" size="lg" className="min-h-11" onClick={() => setOpen(true)} disabled={!cashOpen} title={cashOpen ? undefined : "Abre el turno de caja para cobrar"} data-testid="quick-pay-open">Cobrar ahora · {formatSoles(totalCents)}</Button>;
  return (
    <form action={settleTabAction} className="w-full space-y-2 rounded-lg border-2 border-primary/40 p-2" data-testid="quick-pay">
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="key" value={keyValue} />
      <input type="hidden" name="payLines" value={JSON.stringify([{ code, amount: "", reference }])} />
      <fieldset className="flex flex-wrap gap-1.5"><legend className="sr-only">Medio de pago</legend>
        {methods.map((x) => (
          <label key={x.code} className={`flex min-h-11 cursor-pointer items-center rounded-lg border-2 px-3 text-sm font-semibold ${code === x.code ? "border-primary bg-primary/10" : "border-border"}`}>
            <input type="radio" name="quickMethod" value={x.code} checked={code === x.code} onChange={() => setCode(x.code)} className="sr-only" />{x.label}
          </label>
        ))}
      </fieldset>
      {m?.requiresReference && <label className="flex items-center gap-2 text-sm">N.º de operación<Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} required className="h-10 w-40" /></label>}
      {couponEnabled && <label className="flex items-center gap-2 text-sm">Cupón<Input name="coupon" defaultValue={coupon} maxLength={32} className="h-10 w-32 uppercase" autoComplete="off" /></label>}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="lg" className="min-h-11" data-testid="quick-pay-submit">Cobrar {formatSoles(totalCents)}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
        <Link href={`/pos/tab/${accountId}#cobrar`} className="text-sm underline">Más opciones (pago mixto, comprobante)</Link>
      </div>
    </form>
  );
}
