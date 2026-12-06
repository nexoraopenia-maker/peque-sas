"use client";
import { useId, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { convertDemoAction } from "@/actions/superadmin";
import type { DemoPreview } from "@/lib/superadmin/convert";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

type Plan = { id: string; name: string; priceCents: number; maxUsers: number };
const soles = (c: number) => (c > 0 ? `S/ ${(c / 100).toFixed(2)}` : "gratis");

/**
 * Conversión de demo a cuenta real en dos pasos: elegir el plan y revisar QUÉ SE BORRA (con cifras) y qué se conserva; solo «Convertir» ejecuta,
 * y exige marcar que se entiende. El servidor vuelve a validar y hace todo en una transacción.
 */
export function ConvertDemoForm({ tenantId, plans, preview }: { tenantId: string; plans: Plan[]; preview: DemoPreview }) {
  const formId = useId();
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [ok, setOk] = useState(false);
  const [open, setOpen] = useState(false);
  const plan = plans.find((p) => p.id === planId);
  const rows: [string, number][] = [["Familias de ejemplo (apoderados)", preview.families], ["Menores de ejemplo", preview.children], ["Productos de ejemplo", preview.products], ["Usuarios de ejemplo (cuentas demo)", preview.staff], ["Registros de actividad ligados a esos menores (asistencias, sesiones, ventas, reservas…)", preview.activity]];
  return (
    <form id={formId} action={convertDemoAction} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="planId" value={planId} />
      <Field label="Plan de la cuenta real"><Select value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {soles(p.priceCents)}</option>)}</Select></Field>
      <Button type="button" variant="destructive" disabled={!plan} onClick={() => { setOk(false); setOpen(true); }}>Revisar conversión</Button>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(92vw,34rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
            <Dialog.Title className="text-lg font-semibold">Convertir en cuenta real</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">Plan «{plan?.name}» ({plan ? soles(plan.priceCents) : ""}). Esta acción no se puede deshacer.</Dialog.Description>
            <section aria-label="Se borrará" className="mt-4 text-sm">
              <h3 className="font-medium text-danger-fg">Se borrará (solo datos ficticios de la demo)</h3>
              <ul className="mt-1 space-y-1">{rows.map(([k, v]) => <li key={k} className="flex justify-between gap-3"><span>{k}</span><b data-testid="purge-count">{v}</b></li>)}</ul>
            </section>
            <section aria-label="Se conserva" className="mt-4 text-sm">
              <h3 className="font-medium text-success-fg">Se conserva</h3>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground"><li>El propietario y su contraseña</li><li>{preview.kept.modules} módulos activos (no cambian)</li><li>{preview.kept.rates} tarifas, {preview.kept.packages} paquetes de cuponera y {preview.kept.spaces} espacios</li><li>Ajustes, plantillas y el historial de auditoría</li><li>Todo dato que no sea de ejemplo (una familia o producto creados a mano no se tocan)</li></ul>
            </section>
            <Alert tone="warning" className="mt-3">La cuenta pasa a «Activo» con el plan elegido; si es de pago, empieza su periodo de prueba. El plan de demo se elimina.</Alert>
            <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} name="confirm" form={formId} className="mt-1 size-5" /> Entiendo que se borrarán los datos de ejemplo y que no se puede deshacer.</label>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>Volver</Dialog.Close>
              <Button type="submit" form={formId} variant="destructive" disabled={!ok}>Convertir en cuenta real</Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </form>
  );
}
