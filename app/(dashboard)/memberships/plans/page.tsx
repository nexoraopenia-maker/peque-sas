import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { MEMBERSHIPS_HINT, listPlans, membershipsReady } from "@/lib/memberships/service";
import { PLAN_KINDS, PLAN_KIND_LABEL, WEEKDAY_LABEL } from "@/lib/memberships/pure";
import { savePlanAction, togglePlanAction } from "@/actions/memberships";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
type P = Awaited<ReturnType<typeof listPlans>>[number];
const wd = (p?: P) => new Set((p?.weekdays ?? "").split(",").filter(Boolean));

function PlanFields({ p }: { p?: P }) {
  const days = wd(p);
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Nombre"><Input name="name" required maxLength={60} defaultValue={p?.name ?? ""} /></Field>
      <Field label="Tipo"><Select name="kind" defaultValue={p?.kind ?? "CUSTOM"}>{PLAN_KINDS.map((k) => <option key={k} value={k}>{PLAN_KIND_LABEL[k]}</option>)}</Select></Field>
      <Field label="Precio (S/)"><Input name="price" inputMode="decimal" required defaultValue={p ? (p.priceCents / 100).toFixed(2) : ""} /></Field>
      <Field label="Duración (días, vacío = sin vencimiento)"><Input name="durationDays" inputMode="numeric" defaultValue={p?.durationDays ?? ""} /></Field>
      <Field label="Visitas incluidas (vacío = ilimitadas)"><Input name="visitsIncluded" inputMode="numeric" defaultValue={p?.visitsIncluded ?? ""} /></Field>
      <Field label="Horas incluidas (vacío = sin bolsa)"><Input name="hoursIncluded" inputMode="decimal" defaultValue={p?.minutesIncluded ? String(p.minutesIncluded / 60) : ""} /></Field>
      <Field label="Minutos máximos por visita (vacío = todo el bloque)"><Input name="minutesPerVisit" inputMode="numeric" defaultValue={p?.minutesPerVisit ?? ""} /></Field>
      <Field label="Crédito para productos (S/, opcional)"><Input name="productCredit" inputMode="decimal" defaultValue={p?.productCreditCents ? (p.productCreditCents / 100).toFixed(2) : ""} /></Field>
      <Field label="Descuento en tiempo extra y productos (%)"><Input name="discountPercent" inputMode="numeric" defaultValue={p?.discountPercent ?? 0} /></Field>
      <Field label="Niños incluidos"><Input name="maxChildren" inputMode="numeric" defaultValue={p?.maxChildren ?? 1} /></Field>
      <Field label="Beneficios (texto para el cliente)" className="sm:col-span-2"><Input name="benefits" maxLength={500} defaultValue={p?.benefits ?? ""} /></Field>
      <Field label="Restricciones" className="sm:col-span-2"><Input name="restrictions" maxLength={500} defaultValue={p?.restrictions ?? ""} /></Field>
      <fieldset className="sm:col-span-2 lg:col-span-4"><legend className="text-sm font-medium">Días en que se puede usar (ninguno marcado = todos)</legend>
        <div className="flex flex-wrap gap-3 text-sm">{WEEKDAY_LABEL.map((d, i) => <label key={d} className="flex items-center gap-1"><input type="checkbox" name="weekday" value={i} defaultChecked={days.has(String(i))} /> {d}</label>)}</div></fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="shareable" defaultChecked={p?.shareable ?? false} /> Compartible entre hermanos o familiares</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="renewable" defaultChecked={p?.renewable ?? true} /> Se puede renovar</label>
    </div>
  );
}

export default async function PlansPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("MEMBERSHIPS");
  const { tenantId } = await requirePermission("memberships:manage");
  const { e, ok } = await searchParams;
  const ready = await membershipsReady();
  const plans = await listPlans(tenantId, true);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Planes de membresía y paquetes</h1><Link href="/memberships" className="text-sm underline">← Membresías</Link></div>
      <p className="text-sm text-muted-foreground">Un plan define precio, duración, visitas u horas incluidas, descuento, niños incluidos, días permitidos y beneficios. Un paquete («5 horas», «10 visitas», «familiar», «ludoteca + cafetería») es un plan con saldo. Cambiar un plan no modifica lo ya vendido: cada membresía conserva las condiciones con que se vendió.</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{MEMBERSHIPS_HINT}.</Alert>}
      {ready && (
        <>
          <form action={savePlanAction} className="space-y-2 rounded-lg border border-border p-4" data-testid="new-plan-form"><h2 className="font-semibold">Nuevo plan</h2><PlanFields /><Button>Crear plan</Button></form>
          <ul className="space-y-2">
            {plans.map((p) => (
              <li key={p.id} className="space-y-2 rounded-lg border border-border p-3" data-testid="plan-row">
                <details><summary className="cursor-pointer font-medium">{p.name} {p.isActive ? "" : <span className="text-xs text-muted-foreground">(desactivado)</span>}</summary>
                  <form action={savePlanAction} className="mt-2 space-y-2"><input type="hidden" name="planId" value={p.id} /><PlanFields p={p} /><Button size="sm" variant="outline">Guardar {p.name}</Button></form></details>
                <form action={togglePlanAction}><input type="hidden" name="planId" value={p.id} /><input type="hidden" name="active" value={p.isActive ? "0" : "1"} /><Button size="sm" variant="outline">{p.isActive ? `Desactivar ${p.name}` : `Activar ${p.name}`}</Button></form>
              </li>
            ))}
            {plans.length === 0 && <li className="text-sm text-muted-foreground">Aún no hay planes.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
