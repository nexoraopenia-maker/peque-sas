import Link from "next/link";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { listMethods } from "@/lib/pos/payments";
import { listPlans, membershipsReady } from "@/lib/memberships/service";
import { limaDate } from "@/lib/utils/date";
import { sellMembershipAction } from "@/actions/memberships";
import { PayLines } from "@/components/pos/pay-lines";
import { VoucherFields } from "@/components/dashboard/voucher-fields";
import { ErrorBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export const dynamic = "force-dynamic";

export default async function SellMembershipPage({ searchParams }: { searchParams: Promise<{ e?: string; plan?: string; q?: string }> }) {
  await requireModule("MEMBERSHIPS");
  const { tenantId } = await requirePermission("memberships:sell");
  const { e, plan: planId, q } = await searchParams;
  const ready = await membershipsReady();
  const plans = await listPlans(tenantId);
  const plan = plans.find((p) => p.id === planId) ?? null;
  const term = (q ?? "").trim().slice(0, 40), digits = term.replace(/\D/g, "");
  const guardians = plan && term ? await db.guardian.findMany({ where: { tenantId, OR: [{ dni: term }, ...(digits ? [{ phoneDigits: digits }] : []), { fullName: { contains: term } }] }, take: 5, select: { id: true, fullName: true, dni: true, phone: true } }) : [];
  const g = guardians.length === 1 ? guardians[0]! : null;
  const kids = g ? await db.child.findMany({ where: { tenantId, guardians: { some: { guardianId: g.id } } }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } }) : [];
  const [methods, cash] = await Promise.all([listMethods(tenantId), getOpenSession(tenantId)]);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Vender membresía o paquete</h1><Link href="/memberships" className="text-sm underline">← Membresías</Link></div>
      <ErrorBanner message={e} />
      {!ready && <p className="text-sm text-muted-foreground">Falta aplicar la migración 0029.</p>}
      {ready && !plan && (
        <ul className="space-y-1 text-sm">{plans.map((p) => <li key={p.id}><Link href={`/memberships/new?plan=${p.id}`} className="underline">{p.name} · {formatSoles(p.priceCents)}</Link></li>)}{plans.length === 0 && <li className="text-muted-foreground">No hay planes activos.</li>}</ul>
      )}
      {plan && (
        <>
          <p className="rounded-lg border border-border p-3 text-sm"><span className="font-medium">{plan.name}</span> · {formatSoles(plan.priceCents)} · hasta {plan.maxChildren} niño(s){plan.benefits ? ` · ${plan.benefits}` : ""}{plan.restrictions ? ` · Restricciones: ${plan.restrictions}` : ""}</p>
          <form method="GET" className="flex flex-wrap items-end gap-2"><input type="hidden" name="plan" value={plan.id} />
            <Field label="Apoderado: DNI, teléfono o nombre"><Input name="q" defaultValue={term} className="w-64" autoComplete="off" /></Field><Button variant="outline">Buscar apoderado</Button></form>
          {term && guardians.length === 0 && <p className="text-sm text-muted-foreground">Sin resultados: registra a la familia primero en Familias.</p>}
          {guardians.length > 1 && <ul className="text-sm">{guardians.map((x) => <li key={x.id}><Link className="underline" href={`/memberships/new?plan=${plan.id}&q=${x.dni ?? x.fullName}`}>{x.fullName}{x.dni ? ` · DNI ${x.dni}` : ""}</Link></li>)}</ul>}
          {g && (
            <form action={sellMembershipAction} className="space-y-3 rounded-lg border-2 border-primary/40 p-4" data-testid="sell-form">
              <input type="hidden" name="planId" value={plan.id} /><input type="hidden" name="guardianId" value={g.id} /><input type="hidden" name="q" value={term} /><input type="hidden" name="key" value={randomUUID()} />
              <p className="text-sm">Apoderado: <span className="font-medium">{g.fullName}</span></p>
              <fieldset className="space-y-1"><legend className="text-sm font-medium">Niños cubiertos (hasta {plan.maxChildren})</legend>
                {kids.map((k, i) => <label key={k.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="childId" value={k.id} defaultChecked={i < plan.maxChildren} /> {k.fullName}</label>)}
                {kids.length === 0 && <p className="text-sm text-muted-foreground">Ese apoderado no tiene niños vinculados.</p>}</fieldset>
              <Field label="Fecha de inicio"><Input name="startsOn" type="date" defaultValue={limaDate()} className="w-44" /></Field>
              {plan.renewable && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="autoRenew" /> Marcar para renovar (avisa al vencer; la renovación se cobra al confirmarla)</label>}
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pending" /> Dejar con pago pendiente (no se podrá usar hasta cobrarla)</label>
              {!cash && <p className="text-sm text-warning-fg">No hay turno de caja abierto: <Link href="/cash-register" className="underline">abre el turno</Link> o deja el pago pendiente.</p>}
              <PayLines methods={methods.map((m) => ({ code: m.code, label: m.label, requiresReference: m.requiresReference }))} totalCents={plan.priceCents} />
              <VoucherFields />
              <Button size="lg" disabled={kids.length === 0} data-testid="sell-submit">Vender {plan.name} · {formatSoles(plan.priceCents)}</Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
