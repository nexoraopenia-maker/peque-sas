import Link from "next/link";
import { notFound } from "next/navigation";
import { requireModule, requirePermission } from "@/lib/rbac";
import { childHistory } from "@/lib/workshops/service";
import { ATT_LABEL, ENROLL_LABEL, PAY_LABEL } from "@/lib/workshops/pure";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
const TONE = { PRESENT: "success", ABSENT: "danger", EXCUSED: "warning" } as const;

/** Historial de participación de un niño en los talleres (solo del establecimiento; la docente ve solo sus talleres). */
export default async function ChildWorkshopsPage({ params }: { params: Promise<{ childId: string }> }) {
  const user = await requireModule("WORKSHOPS");
  const { tenantId } = await requirePermission("workshops:run");
  const { childId } = await params;
  const h = await childHistory(tenantId, { id: user.id, role: user.role }, childId);
  if (!h) notFound();
  const present = h.attendance.filter((a) => a.status === "PRESENT").length;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold" data-testid="child-title">Talleres de {h.child.fullName}</h1><Link href="/workshops" className="text-sm underline">← Talleres</Link></div>
      <p className="text-sm text-muted-foreground">{h.enrollments.length} inscripción(es) · {present} asistencia(s) de {h.attendance.length} sesión(es) registradas</p>
      <section className="space-y-1"><h2 className="font-semibold">Inscripciones</h2>
        <ul className="space-y-1 text-sm">{h.enrollments.map((e) => <li key={e.id} className="rounded-md border border-border p-2">{e.workshop} · {ENROLL_LABEL[e.status as keyof typeof ENROLL_LABEL]} · {PAY_LABEL[e.payStatus as keyof typeof PAY_LABEL]} · desde {e.enrolledAt.toLocaleDateString("es-PE", { timeZone: "America/Lima" })}</li>)}{h.enrollments.length === 0 && <li className="text-muted-foreground">Sin inscripciones.</li>}</ul></section>
      <section className="space-y-1"><h2 className="font-semibold">Asistencia y actividades</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="history-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Fecha</th><th>Taller</th><th>Asistencia</th><th>Actividades de la sesión</th></tr></thead><tbody>
          {h.attendance.map((a) => <tr key={a.id} className="border-t border-border"><td className="p-2">{a.date} {a.startTime}</td><td>{a.workshop}</td><td><Badge tone={TONE[a.status as keyof typeof TONE]}>{ATT_LABEL[a.status as keyof typeof ATT_LABEL]}</Badge></td><td>{a.activities ?? "—"}</td></tr>)}
          {h.attendance.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={4}>Sin asistencia registrada.</td></tr>}
        </tbody></table></div></section>
      <section className="space-y-1"><h2 className="font-semibold">Seguimiento del progreso</h2>
        <ul className="space-y-1 text-sm">{h.progress.map((p) => <li key={p.id} className="rounded-md border border-border p-2"><b>{p.workshop}</b> · {p.createdAt.toLocaleDateString("es-PE", { timeZone: "America/Lima" })} · {p.rating ? `★${p.rating} · ` : ""}{p.note}{p.visibleToParents ? " (visible para los padres)" : ""}</li>)}{h.progress.length === 0 && <li className="text-muted-foreground">Sin notas de progreso.</li>}</ul></section>
    </div>
  );
}
