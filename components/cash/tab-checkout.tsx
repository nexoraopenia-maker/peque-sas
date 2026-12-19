import { randomUUID } from "node:crypto";
import Link from "next/link";
import { formatSoles } from "@/lib/billing/money";
import { ORDER_LABEL, SERVICE_LABEL, isFinal, type ServiceKind } from "@/lib/pos/orders-pure";
import type { tabDetail } from "@/lib/pos/tabs";
import { chargeFromCashAction, settleFromCashAction } from "@/actions/cash";
import { PayLines } from "@/components/pos/pay-lines";
import { PromoFields } from "@/components/dashboard/promo-fields";
import { VoucherFields } from "@/components/dashboard/voucher-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

type Detail = NonNullable<Awaited<ReturnType<typeof tabDetail>>>;
export type PayMethodOpt = { code: string; label: string; requiresReference: boolean };

/**
 * Cuenta de una mesa o pedido lista para cobrar dentro de Caja: cargos, total y el cobro (el mismo `settleTab` de Cafetería; una venta por cuenta).
 * Si hay menores con sesión abierta o eventos, también se puede cargar toda la cuenta a ellos (se cobra con su salida o con el saldo del evento).
 * Pedir más productos o editar la cuenta se hace en Cafetería (enlace), para que Caja no vuelva a ser una pantalla larga.
 */
export function TabCheckout({ d, methods, targets, cashOpen }: { d: Detail; methods: PayMethodOpt[]; targets: { value: string; label: string }[]; cashOpen: boolean }) {
  const live = d.lines.filter((l) => !l.voidedAt);
  const total = d.totalCents;
  const kind = (d.info?.serviceKind ?? "TABLE") as ServiceKind;
  const kitchen = d.orders.filter((o) => !isFinal(o.status));
  return (
    <section className="space-y-3 rounded-lg border-2 border-primary/40 p-4" aria-label={`Cobrar ${d.account.label}`} data-testid="caja-checkout" data-account={d.account.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold" data-testid="caja-checkout-title">{d.account.label}</h3>
        <span className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone="info">{SERVICE_LABEL[kind]}</Badge>
          {d.info?.billRequestedAt && <Badge tone="danger">Cuenta solicitada</Badge>}
          <Link href={`/pos/tab/${d.account.id}`} className="underline">Ver o agregar pedido</Link>
        </span>
      </div>
      {kitchen.length > 0 && <p className="text-sm text-warning-fg">En cocina: {kitchen.map((o) => `#${o.number} ${ORDER_LABEL[o.status]}`).join(" · ")}. Se puede cobrar igual.</p>}
      {live.length === 0 ? (
        <p className="text-sm text-muted-foreground">La cuenta no tiene cargos. Agrega un pedido en Cafetería o ciérrala sin cobro desde allí.</p>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {live.map((l) => <li key={l.id} className="flex justify-between gap-2"><span>{l.description} × {l.quantity}</span><span>{formatSoles(l.totalCents)}</span></li>)}
          </ul>
          <p className="flex justify-between border-t border-border pt-2 text-lg font-bold"><span>Total</span><span data-testid="caja-checkout-total">{formatSoles(total)}</span></p>
          <form action={settleFromCashAction} className="space-y-3" data-testid="caja-settle-form">
            <input type="hidden" name="accountId" value={d.account.id} /><input type="hidden" name="key" value={randomUUID()} />
            {!cashOpen && <p className="text-sm text-warning-fg">No hay turno de caja abierto: ábrelo para cobrar.</p>}
            <PayLines methods={methods} totalCents={total} />
            <PromoFields />
            <VoucherFields />
            <Button size="lg" className="min-h-12" disabled={!cashOpen} data-testid="caja-settle-submit">Cobrar {formatSoles(total)} y cerrar la cuenta</Button>
          </form>
          {targets.length > 0 && (
            <form action={chargeFromCashAction} className="flex flex-wrap items-end gap-2 border-t border-border pt-3" data-testid="caja-charge-form">
              <input type="hidden" name="accountId" value={d.account.id} />
              <Field label="O cargar toda la cuenta a (se cobra después)"><Select name="target" className="w-80">{targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
              <ConfirmSubmit message="¿Pasar toda esta cuenta a la cuenta elegida? Se cobrará junto con ella y la mesa quedará disponible." size="sm" variant="outline">Cargar a esa cuenta</ConfirmSubmit>
            </form>
          )}
        </>
      )}
    </section>
  );
}
