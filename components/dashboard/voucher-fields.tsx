const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
import { Field } from "@/components/ui/field";

/** Comprobante electrónico opcional al cobrar. Sin elección: según la configuración del establecimiento (boleta automática si está activa). */
export function VoucherFields() {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer select-none text-muted-foreground">Comprobante</summary>
      <span className="mt-1 flex flex-wrap items-center gap-2">
        <Field label="Tipo de comprobante"><select name="voucher" defaultValue="" className={sel}>
          <option value="">Según configuración</option><option value="BOLETA">Boleta con DNI</option><option value="FACTURA">Factura (RUC)</option>
        </select></Field>
        <Field label="DNI o RUC del comprador"><input name="vDoc" inputMode="numeric" maxLength={11} className={sel + " w-28"} /></Field>
        <Field label="Nombre o razón social"><input name="vName" maxLength={200} className={sel + " w-44"} /></Field>
        <Field label="Dirección del comprador"><input name="vAddress" maxLength={250} className={sel + " w-44"} /></Field>
        <Field label="Correo del comprador"><input name="vEmail" type="email" maxLength={120} className={sel + " w-40"} /></Field>
      </span>
    </details>
  );
}
