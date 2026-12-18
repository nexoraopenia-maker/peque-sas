import Link from "next/link";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { MEMBERSHIPS_HINT, listMemberships, listPlans } from "@/lib/memberships/service";
import { weekdaysLabel } from "@/lib/memberships/pure";
import { StateBadge } from "@/components/memberships/state-badge";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export const dynamic = "force-dynamic";
const FILTERS = [["ALL", "Todas"], ["ACTIVE", "Activas"], ["EXPIRING", "Por vencer"], ["EXPIRED", "Vencidas o agotadas"], ["PENDING", "Pago pendiente"]] as const;
const left = (n: number | null, unit: string) => (n === null ? "sin límite" : `${n} ${unit}`);

export default async function MembershipsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; f?: string; q?: string }> }) {
  const user = await requireModule("MEMBERSHIPS");
  const { tenantId } = await requirePermission("memberships:sell");
  const { e, ok, f, q } = await searchParams;
  const filter = FILTERS.find(([k]) => k === f)?.[0] ?? "ALL";
  const [list, plans] = await Promise.all([listMemberships(tenantId, { filter, q }), listPlans(tenantId)]);
  const canManage = userCan(user, "memberships:manage");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Membresías y paquetes</h1>
        <p className="flex gap-3 text-sm underline">{canManage && <Link href="/memberships/plans">Planes y precios</Link>}<Link href="/marketing/rewards">Recompensas y frecuencia</Link></p>
      </div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!list.ready && <Alert tone="warning" data-testid="memberships-migration-warning">{MEMBERSHIPS_HINT}.</Alert>}
      {list.ready && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" aria-label="Resumen">
            {([["Activas", list.summary.active], ["Por vencer (7 días)", list.summary.expiring], ["Vencidas o agotadas", list.summary.expired], ["Pago pendiente", list.summary.pending], ["Visitas disponibles", list.summary.visits], ["Horas disponibles", (list.summary.minutes / 60).toFixed(1)]] as const).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-bold" data-testid={`kpi-${k}`}>{v}</p></div>
            ))}
          </section>

          <section className="space-y-2" aria-label="Vender">
            <h2 className="font-semibold">Vender una membresía o paquete</h2>
            {plans.length === 0 ? <p className="text-sm text-muted-foreground">Aún no hay planes. {canManage ? <Link href="/memberships/plans" className="underline">Crea el primero</Link> : "Pide al administrador que cree los planes."}</p> : (
              <ul className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
                {plans.map((p) => (
                  <li key={p.id} className="flex flex-col justify-between gap-2 rounded-lg border border-border p-3 text-sm" data-testid="plan-card">
                    <div><p className="font-medium">{p.name} · {formatSoles(p.priceCents)}</p>
                      <p className="text-xs text-muted-foreground">{[p.durationDays ? `${p.durationDays} días` : "sin vencimiento", p.visitsIncluded ? `${p.visitsIncluded} visitas` : null, p.minutesIncluded ? `${(p.minutesIncluded / 60).toFixed(1)} h` : null, p.discountPercent ? `${p.discountPercent} % dto.` : null, p.productCreditCents ? `crédito ${formatSoles(p.productCreditCents)}` : null, `${p.maxChildren} niño(s)`, weekdaysLabel(p.weekdays)].filter(Boolean).join(" · ")}</p></div>
                    <Link href={`/memberships/new?plan=${p.id}`} className="underline" data-testid="sell-plan">Vender «{p.name}»</Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-2" aria-label="Membresías">
            <nav className="flex flex-wrap items-end gap-2 text-sm" aria-label="Filtros">
              {FILTERS.map(([k, label]) => <Link key={k} href={`/memberships?f=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`rounded-md border px-3 py-2 ${k === filter ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>{label}</Link>)}
              <form className="flex items-end gap-2"><input type="hidden" name="f" value={filter} /><Field label="Buscar (niño, apoderado o plan)"><Input name="q" defaultValue={q ?? ""} className="w-60" /></Field><Button size="sm" variant="outline">Buscar</Button></form>
            </nav>
            <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="memberships-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Plan</th><th>Niños</th><th>Apoderado</th><th>Estado</th><th>Vigencia</th><th>Saldo</th></tr></thead><tbody>
              {list.rows.map((m) => (
                <tr key={m.id} className="border-t border-border" data-testid="membership-row">
                  <td className="p-2"><Link href={`/memberships/${m.id}`} className="font-medium underline">{m.planName}</Link></td>
                  <td>{m.childNames.join(", ") || "—"}</td><td>{m.holderName ?? "—"}</td><td><StateBadge state={m.state} /></td>
                  <td>{m.startsOn}{m.endsOn ? ` → ${m.endsOn}` : " → sin vencimiento"}</td>
                  <td>{left(m.visitsLeft, "visitas")}{m.minutesLeft !== null ? ` · ${(m.minutesLeft / 60).toFixed(1)} h` : ""}{m.creditLeftCents !== null ? ` · ${formatSoles(m.creditLeftCents)}` : ""}</td>
                </tr>
              ))}
              {list.rows.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={6}>No hay membresías con ese filtro.</td></tr>}
            </tbody></table></div>
          </section>
        </>
      )}
    </div>
  );
}
