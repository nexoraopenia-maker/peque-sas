"use client";
import { useFormStatus } from "react-dom";
import { formatSoles } from "@/lib/billing/money";
import { Button } from "@/components/ui/button";

/**
 * Barra fija del pedido (V2-21). Va dentro del <form> del armador: se queda pegada al borde inferior del panel mientras se desliza la carta
 * (iPad / Safari: `sticky` + `env(safe-area-inset-bottom)`), con el resumen corto (ítems + total) y dos acciones:
 * - «Enviar a caja» (principal): crea la comanda y abre la cuenta directo en el cobro (`to=caja`). No cobra nada por sí misma.
 * - La acción compacta de siempre (`secondaryLabel`): crea la comanda y deja la cuenta abierta para cobrar después.
 * Un solo envío a la vez: mientras el formulario está en curso ambos botones se bloquean, y la clave de operación del formulario hace que un
 * reenvío no cree otra comanda; el cobro real sigue siendo `settleTabAction` (una vez por cuenta). Sin turno de caja no se ofrece «Enviar a caja».
 */
export function OrderBar({ count, totalCents, secondaryLabel, cashOpen = true }: { count: number; totalCents: number; secondaryLabel: string; cashOpen?: boolean }) {
  const { pending } = useFormStatus();
  const empty = count === 0;
  return (
    <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] z-20 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-2 shadow-[0_-4px_16px_rgba(0,0,0,0.12)] md:bottom-[env(safe-area-inset-bottom)]" data-testid="order-bar">
      <p className="min-w-0 text-sm" aria-live="polite">
        {empty ? "Toca los productos para armar la comanda." : <><span className="font-semibold" data-testid="builder-count">{count}</span> {count === 1 ? "ítem" : "ítems"} · <span className="text-base font-bold" data-testid="builder-total">{formatSoles(totalCents)}</span></>}
        {!cashOpen && <span className="block text-xs text-warning-fg" data-testid="order-bar-nocash">Sin turno de caja: no se puede enviar a caja.</span>}
      </p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="submit" variant="outline" size="sm" className="min-h-11" disabled={empty || pending} data-testid="send-order">{secondaryLabel}</Button>
        <Button type="submit" name="to" value="caja" size="lg" className="min-h-11 px-5" disabled={empty || pending || !cashOpen} title={cashOpen ? undefined : "Abre el turno de caja para cobrar"} data-testid="send-to-cashier">Enviar a caja</Button>
      </div>
    </div>
  );
}
