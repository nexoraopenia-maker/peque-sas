import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { listMethods } from "@/lib/pos/payments";
import { limaDate } from "@/lib/utils/date";
import { membershipDetail } from "@/lib/memberships/service";
import { weekdaysLabel } from "@/lib/memberships/pure";
import { addMembershipChildAction, adjustMembershipAction, cancelMembershipAction, payMembershipAction, removeMembershipChildAction, renewMembershipAction } from "@/actions/memberships";
import { StateBadge } from "@/components/memberships/state-badge";
import { PayLines } from "@/components/pos/pay-lines";
import { VoucherFields } from "@/components/dashboard/voucher-fields";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const TYPE = { PURCHASE: "Compra", RENEWAL: "Renovación", USE: "Uso", ADJUST: "Ajuste", CANCEL: "Cancelación" } as const;
const when = (d: Date) => d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });
const unl = (n: number | null, f: (n: number) => string) => (n === null ? "sin límite" : f(n));

export default async function MembershipPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const user = await requireModule("MEMBERSHIPS");
  const { tenantId } = await requirePermission("memberships:sell");
  const { id } = await params;
  const { e, ok } = await searchParams;
  const d = await membershipDetail(tenantId, id);
  if (!d) notFound();
  const m = d.membership, canManage = userCan(user, "memberships:manage");
  const [methods, cash, plan] = await Promise.all([listMethods(tenantId), getOpenSession(tenantId), db.membershipPlan.findFirst({ where: { id: m.planId, tenantId } })]);
  const mayAddKid = m.status !== "CANCELLED" && (m.shareable || m.maxChildren > 1) && d.children.length < m.maxChildren;
  const family = mayAddKid && m.guardianId ? await db.child.findMany({ where: { tenantId, guardians: { some: { guardianId: m.guardianId } }, id: { notIn: d.children.map((c) => c.id) } }, select: { id: true, fullName: true } }) : [];
  const canRenew = (d.state === "ACTIVE" || d.state === "EXPIRING" || d.state === "EXPIRED" || d.state === "USED_UP" || d.state === "NOT_STARTED") && plan?.isActive && plan.renewable && !d.renewedById;
  const methodsLite = methods.map((x) => ({ code: x.code, label: x.label, requiresReference: x.requiresReference }));
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold" data-testid="membership-title">{m.planName}</h1><Link href="/memberships" className="text-sm underline">← Membresías</Link></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      <section className="grid gap-3 rounded-lg border border-border p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <p>Estado: <StateBadge state={d.state} /></p>
        <p>Vigencia: {m.startsOn}{m.endsOn ? ` → ${m.endsOn}` : " → sin vencimiento"}</p>
        <p>Precio: {formatSoles(m.priceCents)}{m.saleId ? <> · <Link href={`/cash-register/sales/${m.saleId}`} className="underline">ver cobro</Link></> : ""}</p>
        <p>Visitas: <b data-testid="left-visits">{unl(m.visitsLeft, (n) => String(n))}</b></p>
        <p>Horas: <b data-testid="left-minutes">{unl(m.minutesLeft, (n) => `${(n / 60).toFixed(1)} h (${n} min)`)}</b></p>
        <p>Crédito productos: <b>{unl(m.creditLeftCents, formatSoles)}</b></p>
        <p>Descuento: {m.discountPercent} % · Máx. por visita: {m.minutesPerVisit ? `${m.minutesPerVisit} min` : "todo el bloque"}</p>
        <p>Días permitidos: {weekdaysLabel(m.weekdays)}</p>
        <p>Apoderado: {d.holder?.fullName ?? "—"}</p>
        {m.status === "CANCELLED" && <p className="sm:col-span-3 text-danger-fg">Cancelada: {m.cancelReason}</p>}
      </section>

      <section className="space-y-2" aria-label="Niños"><h2 className="font-semibold">Niños cubiertos ({d.children.length} de {m.maxChildren})</h2>
        <ul className="space-y-1 text-sm">{d.children.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2"><span>{c.fullName}</span>
            {canManage && m.status !== "CANCELLED" && d.children.length > 1 && <form action={removeMembershipChildAction}><input type="hidden" name="membershipId" value={m.id} /><input type="hidden" name="childId" value={c.id} /><Button size="sm" variant="outline">Quitar a {c.fullName}</Button></form>}</li>))}</ul>
        {mayAddKid && family.length > 0 && (
          <form action={addMembershipChildAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="membershipId" value={m.id} />
            <Field label="Agregar hermano o familiar"><Select name="childId" className="w-64">{family.map((k) => <option key={k.id} value={k.id}>{k.fullName}</option>)}</Select></Field><Button size="sm" variant="outline">Agregar niño</Button></form>)}
      </section>

      {m.status === "PENDING" && (
        <form action={payMembershipAction} className="space-y-3 rounded-lg border-2 border-primary/40 p-4" data-testid="pay-pending-form">
          <input type="hidden" name="membershipId" value={m.id} /><input type="hidden" name="key" value={randomUUID()} />
          <h2 className="font-semibold">Cobrar {formatSoles(m.priceCents)} y activar</h2>
          {!cash && <p className="text-sm text-warning-fg">No hay turno de caja abierto: <Link href="/cash-register" className="underline">abre el turno</Link>.</p>}
          <PayLines methods={methodsLite} totalCents={m.priceCents} /><VoucherFields /><Button disabled={!cash}>Cobrar y activar</Button>
        </form>
      )}

      {canRenew && (
        <form action={renewMembershipAction} className="space-y-3 rounded-lg border border-border p-4" data-testid="renew-form">
          <input type="hidden" name="membershipId" value={m.id} /><input type="hidden" name="key" value={randomUUID()} />
          <h2 className="font-semibold">Renovar ({plan ? formatSoles(plan.priceCents) : ""}; empieza {m.endsOn && m.endsOn >= limaDate() ? "al día siguiente del vencimiento" : "hoy"})</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pending" /> Dejar con pago pendiente</label>
          <PayLines methods={methodsLite} totalCents={plan?.priceCents ?? 0} /><Button variant="outline">Renovar membresía</Button>
        </form>
      )}
      {d.renewedById && <p className="text-sm">Ya fue renovada: <Link href={`/memberships/${d.renewedById}`} className="underline">ver la renovación</Link></p>}

      {canManage && m.status !== "CANCELLED" && (
        <section className="grid gap-3 md:grid-cols-2">
          <form action={adjustMembershipAction} className="space-y-2 rounded-lg border border-border p-3" data-testid="adjust-form"><input type="hidden" name="membershipId" value={m.id} /><h2 className="font-semibold">Ajustar saldo (con motivo)</h2>
            <div className="flex flex-wrap gap-2"><Field label="Visitas (+/−)"><Input name="visits" inputMode="numeric" defaultValue="0" className="w-24" /></Field><Field label="Horas (+/−)"><Input name="hours" inputMode="decimal" defaultValue="0" className="w-24" /></Field><Field label="Minutos (+/−)"><Input name="minutes" inputMode="numeric" defaultValue="0" className="w-24" /></Field><Field label="Crédito S/ (+/−)"><Input name="credit" inputMode="decimal" defaultValue="0" className="w-24" /></Field></div>
            <Field label="Motivo del ajuste"><Input name="reason" required minLength={3} maxLength={120} /></Field><Button size="sm" variant="outline">Aplicar ajuste</Button></form>
          <form action={cancelMembershipAction} className="space-y-2 rounded-lg border border-border p-3" data-testid="cancel-form"><input type="hidden" name="membershipId" value={m.id} /><h2 className="font-semibold">Cancelar membresía</h2>
            <Field label="Motivo de la cancelación"><Input name="reason" required minLength={3} maxLength={120} /></Field>
            <ConfirmSubmit message="¿Cancelar esta membresía? No se puede deshacer. Si hay dinero que devolver, hazlo desde la venta en Caja." size="sm" variant="destructive">Cancelar membresía</ConfirmSubmit></form>
        </section>
      )}

      <section className="space-y-1" aria-label="Historial"><h2 className="font-semibold">Historial de utilización</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="ledger"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Fecha</th><th>Movimiento</th><th>Visitas</th><th>Minutos</th><th>Crédito</th><th>Detalle</th><th>Responsable</th></tr></thead><tbody>
          {d.entries.map((x) => <tr key={x.id} className="border-t border-border" data-testid="ledger-row"><td className="p-2">{when(x.createdAt)}</td><td>{TYPE[x.type as keyof typeof TYPE] ?? x.type}</td><td>{x.visitsDelta || "—"}</td><td>{x.minutesDelta || "—"}</td><td>{x.creditDelta ? formatSoles(x.creditDelta) : "—"}</td><td>{x.note ?? ""}</td><td>{x.by}</td></tr>)}
        </tbody></table></div></section>
    </div>
  );
}
