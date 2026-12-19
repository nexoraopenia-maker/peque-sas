"use client";
import { useId, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { changePlanAction } from "@/actions/superadmin";
import { diffModules, explainSet, moduleLabel, type ModuleKey } from "@/lib/plans/modules";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

export type PlanOption = { id: string; name: string; isDemo: boolean; priceCents: number; maxUsers: number; modules: ModuleKey[] };

const soles = (c: number) => (c > 0 ? `S/ ${(c / 100).toFixed(2)}` : "gratis");

/**
 * Cambio de plan en dos pasos: «Revisar cambio» muestra QUÉ MÓDULOS SE AGREGAN Y CUÁLES SE QUITAN (el plan reemplaza los módulos del cliente),
 * el precio y si caben los usuarios activos; solo «Confirmar cambio de plan» envía. El servidor vuelve a validar todo.
 */
export function PlanChangeForm({ tenantId, currentPlan, currentModules, activeUsers, plans }: { tenantId: string; currentPlan: string; currentModules: ModuleKey[]; activeUsers: number; plans: PlanOption[] }) {
  const formId = useId();
  const [planId, setPlanId] = useState("");
  const [open, setOpen] = useState(false);
  const plan = plans.find((p) => p.id === planId);
  const diff = plan ? diffModules(currentModules, plan.modules) : null;
  const problems = plan ? [...explainSet(plan.modules), ...(activeUsers > plan.maxUsers ? [`El plan admite ${plan.maxUsers} usuarios y el establecimiento tiene ${activeUsers} activos: desactiva usuarios antes de bajar de plan.`] : [])] : [];

  if (plans.length === 0) return <p className="text-sm text-muted-foreground" data-testid="no-plans">No hay otro plan al que cambiar: crea uno en <a href="/superadmin/dashboard#nuevo-plan" className="underline">Nuevo plan</a>.</p>;
  return (
    <form id={formId} action={changePlanAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="tenantId" value={tenantId} />
      <input type="hidden" name="planId" value={planId} />
      <Field label="Cambiar de plan"><Select value={planId} onChange={(e) => setPlanId(e.target.value)}>
        <option value="">Elegir plan…</option>
        {plans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isDemo ? " (demo)" : ""} · {soles(p.priceCents)}</option>)}
      </Select></Field>
      <Button type="button" variant="outline" disabled={!plan} onClick={() => setOpen(true)}>Revisar cambio</Button>
      <span className="text-xs text-muted-foreground">El plan reemplaza los módulos del cliente. Antes de confirmar verás cuáles se agregan y cuáles se quitan.</span>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
            <Dialog.Title className="text-lg font-semibold">Confirmar cambio de plan</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">De «{currentPlan}» a «{plan?.name}» ({plan ? soles(plan.priceCents) : ""}). Los datos históricos se conservan.</Dialog.Description>
            {diff && (
              <div className="mt-4 space-y-3 text-sm">
                <section aria-label="Módulos que se agregan">
                  <h3 className="font-medium">Se agregan ({diff.enabled.length})</h3>
                  {diff.enabled.length ? <ul className="list-disc pl-5 text-success-fg">{diff.enabled.map((m) => <li key={m}>{moduleLabel(m)}</li>)}</ul> : <p className="text-muted-foreground">Ninguno</p>}
                </section>
                <section aria-label="Módulos que se quitan">
                  <h3 className="font-medium">Se quitan ({diff.disabled.length})</h3>
                  {diff.disabled.length ? <ul className="list-disc pl-5 text-warning-fg">{diff.disabled.map((m) => <li key={m}>{moduleLabel(m)}</li>)}</ul> : <p className="text-muted-foreground">Ninguno</p>}
                  {diff.disabled.length > 0 && <p className="text-xs text-muted-foreground">Al quitar un módulo se bloquea su acceso (403), pero sus datos se conservan.</p>}
                </section>
                <p className="text-muted-foreground">Usuarios: {activeUsers} activos de {plan!.maxUsers} permitidos.</p>
              </div>
            )}
            {problems.length > 0 && <Alert tone="danger" className="mt-3"><ul className="list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Alert>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>Volver</Dialog.Close>
              <Button type="submit" form={formId} disabled={problems.length > 0}>Confirmar cambio de plan</Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </form>
  );
}
