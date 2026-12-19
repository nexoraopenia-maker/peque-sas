"use client";
import { useFormStatus } from "react-dom";
import { formatSoles } from "@/lib/billing/money";
import { Button } from "@/components/ui/button";

/**
 * Barra fija del pedido (V2-21, integrada con V2-16 y V2-17). Va dentro del <form> del armador: se queda pegada al borde inferior del panel mientras se desliza la carta
 * (iPad / Safari: `sticky` + `env(safe-area-inset-bottom)`), con el resumen corto (ítems + total) y estas acciones:
 * - «Enviar a caja» (principal; en pedidos para llevar / mostrador se llama «Cobrar ahora»): crea la comanda y abre la cuenta directo en el cobro (`to=caja`). No cobra nada por sí misma.
 * - La acción compacta (`secondaryLabel`, «Enviar pedido» en la toma rápida): crea la comanda y deja la cuenta abierta para cobrar después.
 * - Solo para llevar / mostrador (`chargeable`): «Cargar a cuenta» (V2-16) a un niño con sesión abierta o a un evento; la comanda va a cocina y se cobra una sola vez con su salida o cierre.
 * Un solo envío a la vez: mientras el formulario está en curso todos los botones se bloquean, y la clave de operación del formulario hace que un reenvío no cree otra comanda;
 * el cobro real sigue siendo `settleTabAction` (una vez por cuenta). Sin turno de caja no se ofrece cobrar (la comanda se puede tomar igual).
 */
export function OrderBar({ count, totalCents, secondaryLabel, cashOpen = true, chargeable = false, targets = [], inSheet = false }: {
  count: number; totalCents: number; secondaryLabel: string; cashOpen?: boolean; chargeable?: boolean; targets?: { value: string; label: string }[];
  /** Dentro del cajón de pedido (cubre la navegación inferior): sin el desplazamiento que deja sitio a esa navegación */
  inSheet?: boolean;
}) {
  const { pending } = useFormStatus();
  const empty = count === 0;
  const payLabel = chargeable ? "Cobrar ahora" : "Enviar a caja";
  return (
    <div className={`sticky z-20 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-2 shadow-[0_-4px_16px_rgba(0,0,0,0.12)] ${inSheet ? "bottom-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]" : "bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] md:bottom-[env(safe-area-inset-bottom)]"}`} data-testid="order-bar">
      <p className="min-w-0 text-sm" aria-live="polite">
        {empty ? "Toca los productos para armar el pedido." : <><span className="font-semibold" data-testid="builder-count">{count}</span> {count === 1 ? "ítem" : "ítems"} · <span className="text-base font-bold" data-testid="builder-total">{formatSoles(totalCents)}</span></>}
        {!cashOpen && <span className="block text-xs text-warning-fg" data-testid="order-bar-nocash">Sin turno de caja: no se puede enviar a caja.</span>}
      </p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {chargeable && (
          <div className="flex items-center gap-2" data-testid="order-modes" role="group" aria-label="Cargar el pedido a una cuenta">
            <span id="order-charge-to-label" className="sr-only">Cuenta (niño o evento)</span>
            <select id="order-charge-to" aria-labelledby="order-charge-to-label" name="chargeTo" defaultValue="" className="h-11 max-w-[14rem] rounded-md border border-input bg-background px-2 text-sm" data-testid="charge-to">
              <option value="">{targets.length === 0 ? "No hay cuentas activas" : "Cuenta (niño o evento)…"}</option>
              {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
            <Button type="submit" variant="outline" size="sm" className="min-h-11" name="mode" value="CHARGE" disabled={empty || pending || targets.length === 0} data-testid="mode-charge">Cargar a cuenta</Button>
          </div>
        )}
        <Button type="submit" variant="outline" size="sm" className="min-h-11" disabled={empty || pending} data-testid="send-order">{secondaryLabel}</Button>
        <Button type="submit" name="to" value="caja" size="lg" className="min-h-11 px-5" disabled={empty || pending || !cashOpen} title={cashOpen ? undefined : "Abre el turno de caja para cobrar"} data-testid={chargeable ? "mode-pay" : "send-to-cashier"}>{payLabel}</Button>
      </div>
    </div>
  );
}
