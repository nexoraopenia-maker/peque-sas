import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { getOpenSession } from "@/lib/billing/service";
import { formatSoles } from "@/lib/billing/money";
import { listMethods } from "@/lib/pos/payments";
import { findChildren, sessionRoster } from "@/lib/workshops/service";
import { ATT_LABEL, PAY_LABEL } from "@/lib/workshops/pure";
import { addProgressAction, cancelSessionAction, completeSessionAction, dropInAction, markAttendanceAction, updateSessionNotesAction } from "@/actions/workshops";
import { PayLines } from "@/components/pos/pay-lines";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { limaDate } from "@/lib/utils/date";

export const dynamic = "force-dynamic";
const TONE = { PRESENT: "success", ABSENT: "danger", EXCUSED: "warning" } as const;

export default async function SessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string; q?: string }> }) {
  const user = await requireModule("WORKSHOPS");
  const { tenantId } = await requirePermission("workshops:run");
  const { id } = await params;
  const { e, ok, q } = await searchParams;
  const viewer = { id: user.id, role: user.role };
  const r = await sessionRoster(tenantId, viewer, id);
  if (!r) notFound();
  const { session: s, workshop: w } = r;
  const canManage = userCan(user, "workshops:manage"), canEnroll = userCan(user, "workshops:enroll");
  const today = limaDate();
  const [found, methods, cash] = await Promise.all([canEnroll && q ? findChildren(tenantId, q) : [], listMethods(tenantId), getOpenSession(tenantId)]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold" data-testid="session-title">{w.name} · {s.date} {s.startTime}–{s.endTime}</h1><Link href={`/workshops/${w.id}`} className="text-sm underline">← {w.name}</Link></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={s.status === "COMPLETED" ? "success" : s.status === "CANCELLED" ? "danger" : "info"} data-testid="session-status">{s.status === "COMPLETED" ? "Terminada" : s.status === "CANCELLED" ? "Cancelada" : "Programada"}</Badge>Cupos libres: <b data-testid="seats-left">{Math.max(0, r.seats)}</b> de {s.capacity}{s.cancelReason ? ` · Motivo: ${s.cancelReason}` : ""}</p>

      <section className="space-y-2" aria-label="Asistencia"><h2 className="font-semibold">Asistencia</h2>
        {s.date > today && <p className="text-sm text-muted-foreground">La asistencia se registra desde el día de la sesión.</p>}
        <ul className="space-y-2">
          {r.rows.map((x) => (
            <li key={x.childId} className="space-y-1 rounded-lg border border-border p-3 text-sm" data-testid="roster-row">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium"><Link href={`/workshops/child/${x.childId}`} className="underline">{x.name}</Link> {x.dropIn ? <Badge tone="info">Visita suelta</Badge> : null} {x.payStatus === "PENDING" ? <Badge tone="warning">{PAY_LABEL.PENDING}</Badge> : null} {x.status ? <Badge tone={TONE[x.status as keyof typeof TONE]} data-testid="att-status">{ATT_LABEL[x.status as keyof typeof ATT_LABEL]}</Badge> : <span className="text-muted-foreground">sin registrar</span>}</p>
                {x.alert && <p className="text-xs text-warning-fg">⚠ {x.alert}</p>}
              </div>
              {s.status !== "CANCELLED" && s.date <= today && (
                <form action={markAttendanceAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="childId" value={x.childId} />
                  <Field label={`Nota de ${x.name}`}><Input name="note" maxLength={300} defaultValue={x.note ?? ""} className="w-56" /></Field>
                  {(["PRESENT", "ABSENT", "EXCUSED"] as const).map((st) => <Button key={st} name="status" value={st} size="sm" variant={x.status === st ? "default" : "outline"}>{ATT_LABEL[st]}<span className="sr-only"> {x.name}</span></Button>)}</form>
              )}
            </li>
          ))}
          {r.rows.length === 0 && <li className="text-sm text-muted-foreground">Aún no hay inscritos ni visitas sueltas.</li>}
        </ul>
      </section>

      {s.status === "SCHEDULED" && canEnroll && w.dropInPriceCents !== null && (
        <section className="space-y-2 rounded-lg border border-border p-3" aria-label="Visita suelta" data-testid="dropin-panel"><h2 className="font-semibold">Agregar visita suelta ({formatSoles(w.dropInPriceCents)})</h2>
          <form method="GET" className="flex flex-wrap items-end gap-2"><Field label="Buscar niño, o DNI, teléfono o nombre del apoderado"><Input name="q" defaultValue={q ?? ""} className="w-72" autoComplete="off" /></Field><Button size="sm" variant="outline">Buscar niño</Button></form>
          {found.length > 0 && (
            <form action={dropInAction} className="space-y-2"><input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="key" value={randomUUID()} />
              <Field label="Niño"><Select name="childId">{found.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</Select></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="free" /> Sin cobro (cortesía)</label>
              {w.dropInPriceCents > 0 && <PayLines methods={methods.map((m) => ({ code: m.code, label: m.label, requiresReference: m.requiresReference }))} totalCents={w.dropInPriceCents} />}
              {w.dropInPriceCents > 0 && !cash && <p className="text-sm text-warning-fg">No hay turno de caja abierto: <Link href="/cash-register" className="underline">abre el turno</Link> o marca «Sin cobro».</p>}
              <Button>Agregar visita suelta</Button></form>
          )}
        </section>
      )}

      <section className="space-y-2" aria-label="Actividades y observaciones"><h2 className="font-semibold">Actividades realizadas y observaciones</h2>
        {s.status === "SCHEDULED" && s.date <= today && (
          <form action={completeSessionAction} className="space-y-2" data-testid="complete-form"><input type="hidden" name="sessionId" value={s.id} />
            <Field label="Actividades realizadas"><textarea name="activities" required maxLength={2000} rows={3} className="w-full rounded-md border border-input bg-card p-2 text-sm" /></Field>
            <Field label="Observaciones"><textarea name="notes" maxLength={2000} rows={2} className="w-full rounded-md border border-input bg-card p-2 text-sm" /></Field>
            <Button>Terminar la sesión</Button></form>
        )}
        {s.status === "COMPLETED" && (
          <form action={updateSessionNotesAction} className="space-y-2"><input type="hidden" name="sessionId" value={s.id} />
            <Field label="Actividades realizadas"><textarea name="activities" maxLength={2000} rows={3} defaultValue={s.activities ?? ""} className="w-full rounded-md border border-input bg-card p-2 text-sm" /></Field>
            <Field label="Observaciones"><textarea name="notes" maxLength={2000} rows={2} defaultValue={s.notes ?? ""} className="w-full rounded-md border border-input bg-card p-2 text-sm" /></Field>
            <Button size="sm" variant="outline">Guardar correcciones</Button></form>
        )}
        {s.status === "SCHEDULED" && s.date > today && <p className="text-sm text-muted-foreground">Podrás terminar la sesión desde el día en que se realiza.</p>}
        {s.status !== "COMPLETED" && s.status !== "SCHEDULED" && <p className="text-sm text-muted-foreground">Sesión cancelada.</p>}
        {s.status === "COMPLETED" && <p className="text-xs text-muted-foreground">Terminada el {s.completedAt?.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" })}</p>}
      </section>

      {r.rows.length > 0 && s.status !== "CANCELLED" && (
        <section className="space-y-2" aria-label="Seguimiento del progreso"><h2 className="font-semibold">Seguimiento del progreso</h2>
          <form action={addProgressAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="progress-form"><input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="workshopId" value={w.id} />
            <Field label="Niño"><Select name="childId" className="w-56">{r.rows.map((x) => <option key={x.childId} value={x.childId}>{x.name}</option>)}</Select></Field>
            <Field label="Calificación (1 a 5, opcional)"><Input name="rating" inputMode="numeric" className="w-24" /></Field>
            <Field label="Nota de progreso"><Input name="note" required minLength={3} maxLength={1000} className="w-80" /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="visible" /> Visible para los padres</label><Button size="sm">Guardar nota</Button></form>
          <ul className="space-y-1 text-sm" data-testid="progress-list">{r.progress.map((p) => <li key={p.id} className="rounded-md border border-border p-2">{p.rating ? `★${p.rating} · ` : ""}{p.note}{p.visibleToParents ? " (visible para los padres)" : ""}</li>)}</ul>
        </section>
      )}

      {canManage && s.status === "SCHEDULED" && (
        <form action={cancelSessionAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="cancel-session-form"><input type="hidden" name="sessionId" value={s.id} />
          <Field label="Motivo de la cancelación"><Input name="reason" required minLength={3} maxLength={120} className="w-72" /></Field><ConfirmSubmit message="¿Cancelar esta sesión? No se puede deshacer." size="sm" variant="destructive">Cancelar sesión</ConfirmSubmit></form>
      )}
    </div>
  );
}
