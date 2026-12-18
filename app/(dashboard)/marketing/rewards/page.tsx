import Link from "next/link";
import { randomUUID } from "node:crypto";
import { requirePermission, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { loyaltyBalance } from "@/lib/marketing/loyalty";
import { MEMBERSHIPS_HINT, frequentCustomers, listRedemptions, listRewards, listRules, membershipsReady } from "@/lib/memberships/service";
import { REWARD_KINDS, REWARD_KIND_LABEL } from "@/lib/memberships/pure";
import { redeemRewardAction, saveRewardAction, saveRuleAction, toggleRewardAction, toggleRuleAction } from "@/actions/memberships";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
type R = Awaited<ReturnType<typeof listRewards>>[number];
const val = (r: R) => (r.kind === "MINUTES" ? `${r.value} min` : r.kind === "COUPON_PERCENT" ? `${r.value} %` : formatSoles(r.value));

function RewardFields({ r }: { r?: R }) {
  return (
    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Field label="Nombre"><Input name="name" required maxLength={60} defaultValue={r?.name ?? ""} /></Field>
      <Field label="Tipo"><Select name="kind" defaultValue={r?.kind ?? "MINUTES"}>{REWARD_KINDS.map((k) => <option key={k} value={k}>{REWARD_KIND_LABEL[k]}</option>)}</Select></Field>
      <Field label="Puntos que cuesta"><Input name="pointsCost" inputMode="numeric" required defaultValue={r?.pointsCost ?? ""} /></Field>
      <Field label="Valor (min, % o S/ según el tipo)"><Input name="value" inputMode="decimal" required defaultValue={r ? (r.kind === "COUPON_FIXED" ? (r.value / 100).toFixed(2) : r.value) : ""} /></Field>
      <Field label="Vigencia del cupón (días)"><Input name="validDays" inputMode="numeric" defaultValue={r?.validDays ?? 30} /></Field>
      <Field label="Descripción"><Input name="description" maxLength={200} defaultValue={r?.description ?? ""} /></Field>
    </div>
  );
}

export default async function RewardsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; q?: string }> }) {
  const { user, tenantId } = await requirePermission("coupons:view");
  const { e, ok, q } = await searchParams;
  const canManage = userCan(user, "marketing:manage");
  const ready = await membershipsReady();
  const term = (q ?? "").trim().slice(0, 40), digits = term.replace(/\D/g, "");
  const found = term ? await db.guardian.findMany({ where: { tenantId, OR: [{ dni: term }, ...(digits ? [{ phoneDigits: digits }] : []), { fullName: { contains: term } }] }, take: 5, select: { id: true, fullName: true, dni: true } }) : [];
  const g = found.length === 1 ? found[0]! : null;
  const [rewards, rules, redemptions, frequent, bal, kids] = await Promise.all([
    listRewards(tenantId, canManage), listRules(tenantId), listRedemptions(tenantId), ready ? frequentCustomers(tenantId, 90, 20) : [],
    g ? loyaltyBalance(tenantId, g.id) : null, g ? db.child.findMany({ where: { tenantId, guardians: { some: { guardianId: g.id } } }, select: { id: true, fullName: true } }) : [],
  ]);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Recompensas, frecuencia y clientes frecuentes</h1><p className="flex gap-3 text-sm underline"><Link href="/marketing/loyalty">Puntos</Link><Link href="/marketing">← Marketing</Link></p></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">{MEMBERSHIPS_HINT}.</Alert>}
      {ready && (
        <>
          <section className="space-y-2" aria-label="Canjear"><h2 className="font-semibold">Canjear una recompensa</h2>
            <form method="GET" className="flex flex-wrap items-end gap-2"><Field label="Apoderado: DNI, teléfono o nombre"><Input name="q" defaultValue={term} className="w-64" autoComplete="off" /></Field><Button variant="outline">Buscar</Button></form>
            {term && found.length === 0 && <p className="text-sm text-muted-foreground">Sin resultados.</p>}
            {found.length > 1 && <ul className="text-sm">{found.map((x) => <li key={x.id}><Link className="underline" href={`/marketing/rewards?q=${x.dni ?? x.fullName}`}>{x.fullName}</Link></li>)}</ul>}
            {g && bal && (
              <div className="space-y-2 rounded-lg border border-border p-3 text-sm" data-testid="redeem-panel">
                <p><span className="font-medium">{g.fullName}</span> · puntos disponibles: <b data-testid="points-available">{bal.available}</b></p>
                <ul className="space-y-2">{rewards.filter((r) => r.isActive).map((r) => (
                  <li key={r.id}><form action={redeemRewardAction} className="flex flex-wrap items-end gap-2" data-testid="reward-redeem">
                    <input type="hidden" name="rewardId" value={r.id} /><input type="hidden" name="guardianId" value={g.id} /><input type="hidden" name="q" value={term} /><input type="hidden" name="key" value={randomUUID()} />
                    <span className="w-64">{r.name} — {val(r)} · {r.pointsCost} puntos</span>
                    {r.kind === "MINUTES" && <Field label={`Menor que recibe (${r.name})`}><Select name="childId" className="w-52">{kids.map((k) => <option key={k.id} value={k.id}>{k.fullName}</option>)}</Select></Field>}
                    <Button size="sm" variant="outline" disabled={bal.available < r.pointsCost}>Canjear {r.name}</Button></form></li>
                ))}{rewards.filter((r) => r.isActive).length === 0 && <li className="text-muted-foreground">No hay recompensas activas.</li>}</ul>
              </div>
            )}
          </section>

          {canManage && (
            <section className="space-y-2" aria-label="Recompensas"><h2 className="font-semibold">Catálogo de recompensas</h2>
              <form action={saveRewardAction} className="space-y-2 rounded-lg border border-border p-3" data-testid="new-reward-form"><RewardFields /><Button size="sm">Crear recompensa</Button></form>
              <ul className="space-y-2">{rewards.map((r) => (
                <li key={r.id} className="space-y-1 rounded-lg border border-border p-3 text-sm" data-testid="reward-row"><details><summary className="cursor-pointer">{r.name} · {val(r)} · {r.pointsCost} puntos {r.isActive ? "" : "(desactivada)"}</summary>
                  <form action={saveRewardAction} className="mt-2 space-y-2"><input type="hidden" name="rewardId" value={r.id} /><RewardFields r={r} /><Button size="sm" variant="outline">Guardar {r.name}</Button></form></details>
                  <form action={toggleRewardAction}><input type="hidden" name="rewardId" value={r.id} /><input type="hidden" name="active" value={r.isActive ? "0" : "1"} /><Button size="sm" variant="outline">{r.isActive ? `Desactivar ${r.name}` : `Activar ${r.name}`}</Button></form></li>
              ))}</ul>
            </section>
          )}

          <section className="space-y-2" aria-label="Beneficios por frecuencia"><h2 className="font-semibold">Beneficios por frecuencia</h2>
            <p className="text-sm text-muted-foreground">Con X visitas cerradas en los últimos N días, el niño recibe automáticamente un descuento en su cobro de ludoteca (se aplica el mayor entre este beneficio y el de su membresía; no se suman).</p>
            {canManage && <form action={saveRuleAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="new-rule-form">
              <Field label="Nombre"><Input name="name" required maxLength={60} className="w-48" /></Field><Field label="Visitas requeridas"><Input name="visitsRequired" inputMode="numeric" required className="w-28" /></Field>
              <Field label="En los últimos (días)"><Input name="windowDays" inputMode="numeric" required className="w-28" /></Field><Field label="Descuento (%)"><Input name="discountPercent" inputMode="numeric" required className="w-24" /></Field><Button size="sm">Crear beneficio</Button></form>}
            <ul className="space-y-1 text-sm">{rules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2" data-testid="rule-row"><span>{r.name}: {r.visitsRequired} visitas en {r.windowDays} días → {r.discountPercent} % {r.isActive ? "" : "(desactivado)"}</span>
                {canManage && <form action={toggleRuleAction}><input type="hidden" name="ruleId" value={r.id} /><input type="hidden" name="active" value={r.isActive ? "0" : "1"} /><Button size="sm" variant="outline">{r.isActive ? `Desactivar ${r.name}` : `Activar ${r.name}`}</Button></form>}</li>
            ))}{rules.length === 0 && <li className="text-muted-foreground">Sin beneficios por frecuencia.</li>}</ul>
          </section>

          <section className="space-y-1" aria-label="Clientes frecuentes"><h2 className="font-semibold">Clientes frecuentes (últimos 90 días)</h2>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="frequent-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Niño</th><th>Apoderado</th><th>Visitas</th><th>Cobrado</th><th>Puntos</th></tr></thead><tbody>
              {frequent.map((c) => <tr key={c.childId} className="border-t border-border"><td className="p-2">{c.child}</td><td>{c.guardian ?? "—"}</td><td>{c.visits}</td><td>{formatSoles(c.spentCents)}</td><td>{c.points}</td></tr>)}
              {frequent.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>Aún no hay visitas cerradas en el periodo.</td></tr>}
            </tbody></table></div></section>

          <section className="space-y-1" aria-label="Canjes recientes"><h2 className="font-semibold">Canjes recientes</h2>
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">{redemptions.map((x) => <li key={x.id} className="flex justify-between gap-2 p-2"><span>{x.rewardName} · {x.resultKind === "COUPON" ? `cupón ${x.resultRef}` : x.resultRef}</span><span>−{x.pointsSpent} puntos · {x.createdAt.toLocaleDateString("es-PE", { timeZone: "America/Lima" })}</span></li>)}{redemptions.length === 0 && <li className="p-2 text-muted-foreground">Sin canjes.</li>}</ul></section>
        </>
      )}
    </div>
  );
}
