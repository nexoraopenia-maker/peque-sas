import Link from "next/link";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { formatSoles } from "@/lib/billing/money";
import { WORKSHOPS_HINT, listWorkshops, workshopsReady } from "@/lib/workshops/service";
import { CATEGORY_LABEL, STATUS_LABEL, ageRangeLabel, type Category } from "@/lib/workshops/pure";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

export default async function WorkshopsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; all?: string }> }) {
  const user = await requireModule("WORKSHOPS");
  const { tenantId } = await requirePermission("workshops:run");
  const { e, ok, all } = await searchParams;
  const ready = await workshopsReady();
  const list = await listWorkshops(tenantId, { id: user.id, role: user.role }, all === "1");
  const canManage = userCan(user, "workshops:manage");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Talleres</h1>
        <p className="flex flex-wrap gap-3 text-sm underline"><Link href="/workshops/calendar">Calendario</Link>{canManage && <Link href="/workshops/new" data-testid="new-workshop">Nuevo taller</Link>}<Link href={all === "1" ? "/workshops" : "/workshops?all=1"}>{all === "1" ? "Ocultar archivados" : "Ver archivados"}</Link></p>
      </div>
      {user.role === "TEACHER" && <p className="text-sm text-muted-foreground">Ves los talleres que tienes asignados.</p>}
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning" data-testid="workshops-migration-warning">{WORKSHOPS_HINT}.</Alert>}
      {ready && list.length === 0 && <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Aún no hay talleres.{canManage ? " Crea el primero con «Nuevo taller»." : ""}</p>}
      <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {list.map((w) => (
          <li key={w.id} className="space-y-1 rounded-lg border border-border p-4 text-sm" data-testid="workshop-card">
            <div className="flex items-start justify-between gap-2"><Link href={`/workshops/${w.id}`} className="text-base font-semibold underline">{w.name}</Link><Badge tone={w.status === "ACTIVE" ? "success" : "neutral"}>{STATUS_LABEL[w.status as keyof typeof STATUS_LABEL]}</Badge></div>
            <p className="text-muted-foreground">{CATEGORY_LABEL[w.category as Category]} · {ageRangeLabel(w.minAgeMonths, w.maxAgeMonths)} · {w.durationMinutes} min</p>
            <p>Cupos: <b>{w.enrolled}/{w.capacity}</b>{w.waitlist > 0 ? ` · ${w.waitlist} en espera` : ""} · {w.priceCents === 0 ? "Sin costo" : formatSoles(w.priceCents)}</p>
            <p className="text-muted-foreground">{w.nextSession ? <>Próxima: {w.nextSession.date} {w.nextSession.startTime}</> : "Sin sesiones programadas"}{w.responsibleName ? ` · ${w.responsibleName}` : ""}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
