import { VoucherFields } from "./voucher-fields";
import { METHODS, METHOD_LABEL } from "@/lib/billing/money";
import { Field } from "@/components/ui/field";

const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";

/** Método de pago; opcionalmente un monto parcial y un segundo método para el resto (pago mixto). */
export function PaymentFields() {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Field label="Método de pago"><select name="method" required defaultValue="EFECTIVO" className={sel}>
        {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
      </select></Field>
      <Field label="Monto con este método"><input name="amount" inputMode="decimal" className={sel + " w-36"} /></Field>
      <Field label="Método para el resto"><select name="method2" defaultValue="" className={sel}>
        <option value="">Resto con…</option>
        {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
      </select></Field>
      <VoucherFields />
    </span>
  );
}
