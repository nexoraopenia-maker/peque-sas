"use client";
import { startTransition, useActionState, useId, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { previewPlanUpdateAction, updatePlanAction } from "@/actions/superadmin";
import { ModulePicker } from "@/components/superadmin/module-picker";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { moduleLabel, type ModuleKey } from "@/lib/plans/modules";

type Plan = { id: string; name: string; priceCents: number; billingPeriodDays: number; maxUsers: number; storageMb: number; botMonthlyReplies: number; modules: ModuleKey[] };

/**
 * «Editar plan» en dos pasos: «Revisar cambios» muestra qué cambia, a qué establecimientos afecta y si algo lo impide (sin escribir); solo «Guardar» aplica,
 * exige marcar la confirmación y el servidor vuelve a validarlo todo.
 */
export function PlanEditForm({ plan }: { plan: Plan }) {
  const formId = useId();
  const [state, preview, pending] = useActionState(previewPlanUpdateAction, undefined);
  const [open, setOpen] = useState(false);
  const [ok, setOk] = useState(false);
  const [seen, setSeen] = useState(state);
  if (seen !== state) { setSeen(state); if (state?.preview) { setOk(false); setOpen(true); } }
  const p = state?.preview;
  return (
    // La revisión se lanza a mano (no como acción del formulario): así React no reinicia los campos y «Guardar» envía lo que se revisó
    <form id={formId} onSubmit={(e) => {
      if ((e.nativeEvent as SubmitEvent).submitter?.hasAttribute("data-save")) return;      // «Guardar»: lo procesa su formAction
      e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => preview(fd));
    }} className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-3" data-testid="plan-edit-form">
      <input type="hidden" name="planId" value={plan.id} />
      <Field label="Nombre del plan" className="sm:col-span-3"><Input name="name" required maxLength={60} defaultValue={plan.name} /></Field>
      <Field label="Precio (S/ por periodo, 0 = gratis)"><Input name="price" inputMode="decimal" required defaultValue={(plan.priceCents / 100).toFixed(2)} /></Field>
      <Field label="Días del periodo"><Input name="billingPeriodDays" type="number" min={1} max={366} required defaultValue={plan.billingPeriodDays} /></Field>
      <Field label="Usuarios máx."><Input name="maxUsers" type="number" min={1} max={500} required defaultValue={plan.maxUsers} /></Field>
      <Field label="Almacenamiento (MB)"><Input name="storageMb" type="number" min={10} required defaultValue={plan.storageMb} /></Field>
      <Field label="Respuestas del bot / mes"><Input name="botMonthlyReplies" type="number" min={0} required defaultValue={plan.botMonthlyReplies} /></Field>
      <fieldset className="sm:col-span-3"><legend className="mb-2 text-sm font-medium">Módulos incluidos</legend><ModulePicker initial={plan.modules} /></fieldset>
      {state?.error && <Alert tone="danger" className="sm:col-span-3">{state.error}</Alert>}
      <Button className="sm:col-span-3 sm:w-fit" disabled={pending}>{pending ? "Revisando…" : "Revisar cambios"}</Button>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(92vw,36rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none" data-testid="plan-edit-review">
            <Dialog.Title className="text-lg font-semibold">Revisar cambios en «{plan.name}»</Dialog.Title>
            {p && (
              <div className="mt-3 space-y-4 text-sm">
                {p.empty ? <p className="text-muted-foreground">No hay cambios respecto del plan actual.</p> : (
                  <>
                    {p.fields.length > 0 && <section aria-label="Cambios"><h3 className="font-medium">Cambios</h3><ul className="mt-1 space-y-1">{p.fields.map((f) => <li key={f.field} className="flex flex-wrap justify-between gap-2"><span>{f.label}</span><span><span className="text-muted-foreground line-through">{f.before}</span> → <b>{f.after}</b></span></li>)}</ul></section>}
                    {(p.modulesAdded.length > 0 || p.modulesRemoved.length > 0) && (
                      <section aria-label="Módulos"><h3 className="font-medium">Módulos</h3>
                        {p.modulesAdded.length > 0 && <p className="text-success-fg">Se activan: {p.modulesAdded.map(moduleLabel).join(", ")}</p>}
                        {p.modulesRemoved.length > 0 && <p className="text-warning-fg">Se desactivan: {p.modulesRemoved.map(moduleLabel).join(", ")} (los datos se conservan; dejan de verse)</p>}
                      </section>
                    )}
                    <section aria-label="Establecimientos afectados"><h3 className="font-medium">Establecimientos afectados ({p.tenants.length})</h3>
                      {p.tenants.length ? <ul className="mt-1 list-disc pl-5">{p.tenants.map((t) => <li key={t.id}>{t.name} · {t.active} usuario(s) activo(s)</li>)}</ul> : <p className="text-muted-foreground">Ninguno usa este plan todavía.</p>}
                      {p.priceChanged && p.tenants.length > 0 && <p className="mt-1 text-warning-fg">Cambia el precio: los cobros pendientes con el importe anterior se anulan y el próximo ciclo usa el nuevo.</p>}
                    </section>
                    {p.blocked.length > 0 && <Alert tone="danger">No se puede guardar: {p.blocked.join("; ")}.</Alert>}
                  </>
                )}
              </div>
            )}
            <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" form={formId} checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-0.5 size-4" disabled={!p || p.empty || p.blocked.length > 0} /> <span>Revisé el impacto: aplicar estos cambios al plan y a sus establecimientos (queda auditado).</span></label>
            <div className="mt-4 flex justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>Volver</Dialog.Close>
              <Button type="submit" form={formId} formAction={updatePlanAction} data-save="" disabled={!ok || !p || p.empty || p.blocked.length > 0} data-testid="plan-edit-save">Guardar cambios</Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </form>
  );
}
