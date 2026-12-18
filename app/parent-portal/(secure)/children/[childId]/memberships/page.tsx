import { notFound } from "next/navigation";
import { requireGuardian } from "@/lib/portal/auth";
import { childMemberships, requireMyChild } from "@/lib/portal/data";
import { tenantHasModule } from "@/lib/plans/modules";
import { ChildNav } from "@/components/portal/child-nav";
import { formatSoles } from "@/lib/billing/money";
import { PLAN_KIND_LABEL, type PlanKind } from "@/lib/memberships/pure";

export const dynamic = "force-dynamic";
const dt = (d: Date) => d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });
const MOVE = { PURCHASE: "Compra", RENEWAL: "Renovación", USE: "Uso", ADJUST: "Ajuste", CANCEL: "Cancelación" } as const;
const TONE = { ACTIVE: "", EXPIRING: "text-warning-fg", PENDING: "text-warning-fg", NOT_STARTED: "", EXPIRED: "text-danger-fg", USED_UP: "text-danger-fg", CANCELLED: "text-muted-foreground" } as const;

export default async function MembershipsPage({ params }: { params: Promise<{ childId: string }> }) {
  const g = await requireGuardian();
  if (!tenantHasModule(g.tenant.modules, "MEMBERSHIPS")) notFound();            // módulo no contratado: no existe para el apoderado
  const { childId } = await params;
  const mine = await requireMyChild({ id: g.id, tenantId: g.tenantId }, childId);
  const list = await childMemberships(mine);
  return (
    <div className="space-y-5">
      <ChildNav childId={childId} name={mine.fullName} active="/memberships" />
      <p className="text-xs text-muted-foreground">Las compras, renovaciones y pagos se realizan en el establecimiento. Esta vista es solo informativa.</p>
      {list.length === 0 && <p className="text-sm text-muted-foreground" data-testid="no-memberships">Este menor no tiene membresías ni paquetes.</p>}
      {list.map((m) => (
        <section key={m.id} className="space-y-2 rounded-lg border border-border p-4 text-sm" data-testid="my-membership" data-state={m.state}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">{m.planName} <span className="text-xs font-normal text-muted-foreground">· {PLAN_KIND_LABEL[m.planKind as PlanKind] ?? m.planKind}</span></h2>
            <b className={TONE[m.state]}>{m.stateLabel}</b>
          </div>
          <p>Vigencia: {m.startsOn}{m.endsOn ? ` al ${m.endsOn}` : " (sin vencimiento)"} · Días: {m.weekdaysLabel}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {m.visitsLeft !== null && <div className="rounded-md border border-border p-2"><p className="text-xs text-muted-foreground">Visitas</p><p className="text-lg font-bold">{m.visitsLeft}</p></div>}
            {m.minutesLeft !== null && <div className="rounded-md border border-border p-2"><p className="text-xs text-muted-foreground">Minutos</p><p className="text-lg font-bold">{m.minutesLeft}</p></div>}
            {m.creditLeftCents !== null && <div className="rounded-md border border-border p-2"><p className="text-xs text-muted-foreground">Crédito de consumo</p><p className="text-lg font-bold">{formatSoles(m.creditLeftCents)}</p></div>}
          </div>
          {m.discountPercent > 0 && <p>Descuento en el cobro: {m.discountPercent}%</p>}
          {m.shareable && <p className="text-muted-foreground">Membresía compartida (hasta {m.maxChildren} menores).</p>}
          {m.movements.length > 0 && (
            <details>
              <summary className="cursor-pointer underline">Movimientos recientes</summary>
              <ul className="mt-1 space-y-0.5">
                {m.movements.map((l) => <li key={l.id}>{dt(l.createdAt)} · {MOVE[l.type as keyof typeof MOVE] ?? l.type}{l.visitsDelta ? ` · ${l.visitsDelta > 0 ? "+" : ""}${l.visitsDelta} visita(s)` : ""}{l.minutesDelta ? ` · ${l.minutesDelta > 0 ? "+" : ""}${l.minutesDelta} min` : ""}{l.creditDelta ? ` · ${l.creditDelta > 0 ? "+" : ""}${formatSoles(l.creditDelta)}` : ""}</li>)}
              </ul>
            </details>
          )}
        </section>
      ))}
    </div>
  );
}
