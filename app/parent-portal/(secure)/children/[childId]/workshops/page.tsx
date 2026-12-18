import { notFound } from "next/navigation";
import { requireGuardian } from "@/lib/portal/auth";
import { childWorkshops, requireMyChild } from "@/lib/portal/data";
import { tenantHasModule } from "@/lib/plans/modules";
import { ChildNav } from "@/components/portal/child-nav";
import { formatSoles } from "@/lib/billing/money";
import { ATT_LABEL, CATEGORY_LABEL, ENROLL_LABEL, PAY_LABEL, type Category } from "@/lib/workshops/pure";

export const dynamic = "force-dynamic";
const dt = (d: Date) => d.toLocaleDateString("es-PE", { dateStyle: "short", timeZone: "America/Lima" });

export default async function WorkshopsPage({ params }: { params: Promise<{ childId: string }> }) {
  const g = await requireGuardian();
  if (!tenantHasModule(g.tenant.modules, "WORKSHOPS")) notFound();
  const { childId } = await params;
  const mine = await requireMyChild({ id: g.id, tenantId: g.tenantId }, childId);
  const w = await childWorkshops(mine);
  return (
    <div className="space-y-5">
      <ChildNav childId={childId} name={mine.fullName} active="/workshops" />
      <p className="text-xs text-muted-foreground">Las inscripciones y los pagos se realizan en el establecimiento. Esta vista es solo informativa.</p>
      {w.enrollments.length === 0 && <p className="text-sm text-muted-foreground" data-testid="no-workshops">Este menor no está inscrito en talleres.</p>}
      {w.enrollments.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-4 text-sm" data-testid="my-workshops">
          <h2 className="font-semibold">Inscripciones</h2>
          <ul className="space-y-1">
            {w.enrollments.map((e) => (
              <li key={e.id} data-testid="my-enrollment">
                <b>{e.workshop?.name ?? "Taller"}</b> <span className="text-muted-foreground">· {CATEGORY_LABEL[(e.workshop?.category ?? "OTRO") as Category] ?? "Otro"}</span>
                {" · "}{ENROLL_LABEL[e.status as keyof typeof ENROLL_LABEL] ?? e.status}
                {e.priceCents > 0 && <> · {PAY_LABEL[e.payStatus as keyof typeof PAY_LABEL] ?? e.payStatus} ({formatSoles(e.priceCents)})</>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {w.upcoming.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-4 text-sm" data-testid="my-upcoming">
          <h2 className="font-semibold">Próximas sesiones</h2>
          <ul className="space-y-0.5">{w.upcoming.map((x) => <li key={x.id}>{x.date} · {x.startTime}–{x.endTime} · {x.workshopName}</li>)}</ul>
        </section>
      )}
      {w.attendance.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-4 text-sm">
          <h2 className="font-semibold">Asistencia reciente</h2>
          <ul className="space-y-0.5">{w.attendance.map((a) => <li key={a.id}>{a.date} · {a.workshopName} · {ATT_LABEL[a.status as keyof typeof ATT_LABEL] ?? a.status}</li>)}</ul>
        </section>
      )}
      {w.progress.length > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-4 text-sm" data-testid="my-progress">
          <h2 className="font-semibold">Progreso y observaciones</h2>
          <ul className="space-y-1">{w.progress.map((p) => <li key={p.id}><span className="text-muted-foreground">{dt(p.createdAt)} · {p.workshopName}{p.rating ? ` · ${"★".repeat(p.rating)}${"☆".repeat(5 - p.rating)}` : ""}</span><br />{p.note}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
