import { denyPickupAction } from "@/actions/pickups";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** Verificación de quien retira (se muestra junto a «¿Quién retira?»). Los dígitos se comparan en el servidor y no se guardan. */
export function PickupVerifyFields() {
  return (
    <div className="space-y-1.5">
      <label className="block space-y-1 text-sm"><span className="font-medium">DNI de quien retira (últimos dígitos)</span>
        <Input name="docDigits" inputMode="numeric" maxLength={12} autoComplete="off" placeholder="p. ej. 678" /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="docConfirmed" className="size-4" /> Verifiqué su documento (solo si la persona no tiene DNI registrado)</label>
    </div>
  );
}

/** «Retiro no autorizado»: registra el intento y el menor sigue en el centro. Va FUERA del formulario de salida (no se anidan formularios). */
export function DenyPickupForm({ source, refId }: { source: "PLAYGROUND" | "DAYCARE"; refId: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-danger-fg underline">Retiro no autorizado</summary>
      <form action={denyPickupAction} className="mt-2 grid max-w-md gap-2">
        <input type="hidden" name="source" value={source} /><input type="hidden" name="refId" value={refId} />
        <label className="block space-y-1"><span className="font-medium">Quién intentó retirar (opcional)</span><Input name="personName" maxLength={120} autoComplete="off" /></label>
        <label className="block space-y-1"><span className="font-medium">Qué ocurrió</span><Input name="note" maxLength={300} autoComplete="off" placeholder="p. ej. no figura en la lista" /></label>
        <Button size="sm" variant="destructive">Registrar retiro denegado</Button>
      </form>
    </details>
  );
}
