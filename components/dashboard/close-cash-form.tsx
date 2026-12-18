"use client";
import { useId, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { closeCashAction } from "@/actions/cash";
import { cashDifference, formatSoles, parseSoles } from "@/lib/billing/money";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type CloseSummary = { openingCents: number; cashSalesCents: number; refundsCents: number; expensesCents: number; /** ingresos − retiros de efectivo del turno (V2-3) */ movementsNetCents?: number; expectedCents: number; yapePlinCents: number; cardCents: number; transferCents: number; salesCount: number; totalCents: number };
const ALERT_CENTS = 500; // diferencias mayores a S/ 5.00 avisan al propietario

/**
 * Cierre de caja en dos pasos: «Revisar cierre» muestra el desglose y la diferencia calculada con lo contado, y solo «Confirmar cierre» envía.
 * El cierre es irreversible, por eso no se envía con un solo clic. El servidor recalcula todo: lo mostrado aquí es solo una vista previa.
 */
export function CloseCashForm({ s }: { s: CloseSummary }) {
  const formId = useId();
  const [declared, setDeclared] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const cents = parseSoles(declared);
  const diff = cents === null ? null : cashDifference(cents, s.expectedCents);

  const review = () => {
    if (cents === null) { setError("Indica el efectivo contado en soles, con hasta 2 decimales (ej. 150.50)."); return; }
    setError(null); setOpen(true);
  };
  return (
    <form id={formId} action={closeCashAction} onSubmit={(e) => { if (cents === null) e.preventDefault(); }} className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Efectivo contado en caja (S/)" error={error ?? undefined} hint="Cuenta los billetes y monedas del cajón antes de cerrar.">
          <Input name="declared" inputMode="decimal" required value={declared} onChange={(e) => { setDeclared(e.target.value); setError(null); }} />
        </Field>
        <Button type="button" variant="destructive" onClick={review}>Revisar cierre</Button>
      </div>
      <p className="text-sm text-muted-foreground">Diferencia = efectivo contado − efectivo esperado. Los pagos electrónicos no suman al efectivo. El cierre no se puede deshacer.</p>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(92vw,30rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
            <Dialog.Title className="text-lg font-semibold">Confirmar cierre de caja</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">Revisa el resumen. Al confirmar, el turno se cierra y no se puede reabrir.</Dialog.Description>
            <dl className="mt-4 space-y-1.5 text-sm">
              {([
                ["Sencillo inicial", s.openingCents], ["+ Ventas en efectivo", s.cashSalesCents], ["− Devoluciones en efectivo", s.refundsCents], ["− Gastos del cajón", s.expensesCents],
                ...((s.movementsNetCents ?? 0) !== 0 ? [["± Ingresos y retiros de efectivo", s.movementsNetCents ?? 0] as [string, number]] : []),
              ] as [string, number][]).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-muted-foreground">{k}</dt><dd>{formatSoles(v)}</dd></div>)}
              <div className="flex justify-between border-t border-border pt-1.5 font-medium"><dt>Efectivo esperado</dt><dd>{formatSoles(s.expectedCents)}</dd></div>
              <div className="flex justify-between font-medium"><dt>Efectivo contado</dt><dd>{cents === null ? "—" : formatSoles(cents)}</dd></div>
              <div className={`flex justify-between border-t border-border pt-1.5 text-base font-bold ${diff === 0 ? "text-success-fg" : "text-warning-fg"}`}><dt>Diferencia</dt><dd data-testid="close-diff">{diff === null ? "—" : formatSoles(diff)}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Otros medios del turno (no suman al efectivo): Yape/Plin {formatSoles(s.yapePlinCents)} · Tarjeta {formatSoles(s.cardCents)} · Transferencia {formatSoles(s.transferCents)} · {s.salesCount} ventas, {formatSoles(s.totalCents)} en total.</p>
            {diff !== null && Math.abs(diff) > ALERT_CENTS && <Alert tone="warning" className="mt-3">La diferencia supera S/ 5.00: se avisará al propietario por WhatsApp si está configurado. Vuelve a contar antes de confirmar.</Alert>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>Volver y contar de nuevo</Dialog.Close>
              <Button type="submit" form={formId} variant="destructive">Confirmar cierre</Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </form>
  );
}
