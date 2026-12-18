import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { listMethods } from "@/lib/pos/payments";
import { findChildren, workshopDetail } from "@/lib/workshops/service";
import { CATEGORY_LABEL, ENROLL_LABEL, PAY_LABEL, STATUS_LABEL, WEEKDAYS, ageFit, ageRangeLabel, type Category } from "@/lib/workshops/pure";
import { addSessionAction, addSlotAction, cancelEnrollmentAction, enrollAction, generateSessionsAction, payEnrollmentAction, removeSlotAction, saveWorkshopAction, setWorkshopStatusAction } from "@/actions/workshops";
import { WorkshopFields } from "@/components/workshops/workshop-form";
import { PayLines } from "@/components/pos/pay-lines";
import { VoucherFields } from "@/components/dashboard/voucher-fields";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { limaDate } from "@/lib/utils/date";

export const dynamic = "force-dynamic";
const SESSION_TONE = { SCHEDULED: "info", COMPLETED: "success", CANCELLED: "danger" } as const;
const SESSION_LABEL = { SCHEDULED: "Programada", COMPLETED: "Terminada", CANCELLED: "Cancelada" } as const;

export default async function WorkshopPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string; q?: string }> }) {
  const user = await requireModule("WORKSHOPS");
  const { tenantId } = await requirePermission("workshops:run");
  const { id } = await params;
  const { e, ok, q } = await searchParams;
  const d = await workshopDetail(tenantId, { id: user.id, role: user.role }, id);
  if (!d) notFound();
  const w = d.workshop;
  const canManage = userCan(user, "workshops:manage"), canEnroll = userCan(user, "workshops:enroll");
  const [staff, found, methods, cash] = await Promise.all([
    canManage ? db.user.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : [],
    canEnroll && q ? findChildren(tenantId, q) : [],
    listMethods(tenantId), getOpenSession(tenantId),
  ]);
  const active = d.enrollments.filter((x) => x.status === "ACTIVE"), waiting = d.enrollments.filter((x) => x.status === "WAITLIST");
  const methodsLite = methods.map((m) => ({ code: m.code, label: m.label, requiresReference: m.requiresReference }));
  const today = limaDate();
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold" data-testid="workshop-title">{w.name}</h1><Link href="/workshops" className="text-sm underline">← Talleres</Link></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      <section className="grid gap-2 rounded-lg border border-border p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <p>Categoría: <b>{CATEGORY_LABEL[w.category as Category]}</b></p><p>Estado: <Badge tone={w.status === "ACTIVE" ? "success" : "neutral"}>{STATUS_LABEL[w.status as keyof typeof STATUS_LABEL]}</Badge></p>
        <p>Edad recomendada: {ageRangeLabel(w.minAgeMonths, w.maxAgeMonths)}</p><p>Duración: {w.durationMinutes} min</p>
        <p>Cupos: <b data-testid="seats">{active.length}/{w.capacity}</b>{waiting.length ? ` · ${waiting.length} en espera` : ""}</p><p>Inscripción: {w.priceCents === 0 ? "sin costo" : formatSoles(w.priceCents)}</p>
        <p>Visita suelta: {w.dropInPriceCents === null ? "no admite" : formatSoles(w.dropInPriceCents)}</p><p>Responsable: {w.responsibleName ?? "—"}</p>
        {w.description && <p className="sm:col-span-2 lg:col-span-4">{w.description}</p>}
        {w.objectives && <p className="sm:col-span-2 lg:col-span-4"><b>Objetivos:</b> {w.objectives}</p>}
        {w.materials && <p className="sm:col-span-2 lg:col-span-4"><b>Materiales:</b> {w.materials}</p>}
      </section>

      {canManage && (
        <details className="rounded-lg border border-border p-3"><summary className="cursor-pointer font-semibold">Editar taller y estado</summary>
          <form action={saveWorkshopAction} className="mt-2 space-y-2"><input type="hidden" name="workshopId" value={w.id} /><WorkshopFields w={w} staff={staff} /><Button size="sm" variant="outline">Guardar cambios</Button></form>
          <div className="mt-2 flex flex-wrap gap-2">{(["ACTIVE", "PAUSED", "ARCHIVED"] as const).filter((s) => s !== w.status).map((s) => <form key={s} action={setWorkshopStatusAction}><input type="hidden" name="workshopId" value={w.id} /><input type="hidden" name="status" value={s} /><Button size="sm" variant="outline">{s === "ACTIVE" ? "Activar taller" : s === "PAUSED" ? "Poner en pausa" : "Archivar taller"}</Button></form>)}</div>
        </details>
      )}

      <section className="space-y-2" aria-label="Horario"><h2 className="font-semibold">Horario semanal y calendario</h2>
        <ul className="flex flex-wrap gap-2 text-sm">{d.slots.map((s) => <li key={s.id} className="flex items-center gap-2 rounded-md border border-border px-2 py-1" data-testid="slot">{WEEKDAYS[s.weekday]} {s.startTime}{canManage && <form action={removeSlotAction}><input type="hidden" name="workshopId" value={w.id} /><input type="hidden" name="slotId" value={s.id} /><Button size="xs" variant="outline" aria-label={`Quitar horario ${WEEKDAYS[s.weekday]} ${s.startTime}`}>Quitar</Button></form>}</li>)}{d.slots.length === 0 && <li className="text-muted-foreground">Sin horario semanal.</li>}</ul>
        {canManage && (
          <div className="flex flex-wrap items-end gap-3">
            <form action={addSlotAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="workshopId" value={w.id} />
              <Field label="Día"><Select name="weekday" className="w-40">{WEEKDAYS.map((n, i) => <option key={n} value={i}>{n}</option>)}</Select></Field><Field label="Hora de inicio"><Input name="startTime" type="time" required defaultValue="16:00" className="w-32" /></Field><Button size="sm" variant="outline">Agregar horario</Button></form>
            <form action={generateSessionsAction} className="flex flex-wrap items-end gap-2" data-testid="generate-form"><input type="hidden" name="workshopId" value={w.id} />
              <Field label="Generar sesiones de las próximas (semanas)"><Input name="weeks" type="number" min={1} max={26} defaultValue={4} className="w-24" /></Field><Button size="sm">Generar sesiones</Button></form>
            <form action={addSessionAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="workshopId" value={w.id} />
              <Field label="Sesión extra: fecha"><Input name="date" type="date" required defaultValue={today} className="w-40" /></Field><Field label="Sesión extra: hora"><Input name="startTime" type="time" required defaultValue="16:00" className="w-32" /></Field><Button size="sm" variant="outline">Agregar sesión</Button></form>
          </div>
        )}
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="sessions-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Fecha</th><th>Hora</th><th>Estado</th><th>Asistieron</th><th>Faltaron</th></tr></thead><tbody>
          {d.sessions.map((s) => <tr key={s.id} className="border-t border-border" data-testid="session-row"><td className="p-2"><Link href={`/workshops/sessions/${s.id}`} className="underline">{s.date}</Link></td><td>{s.startTime}–{s.endTime}</td><td><Badge tone={SESSION_TONE[s.status as keyof typeof SESSION_TONE]}>{SESSION_LABEL[s.status as keyof typeof SESSION_LABEL]}</Badge></td><td>{s.present}</td><td>{s.absent}</td></tr>)}
          {d.sessions.length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={5}>Sin sesiones programadas.</td></tr>}
        </tbody></table></div>
      </section>

      <section className="space-y-2" aria-label="Inscripciones"><h2 className="font-semibold">Inscripciones</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="enrollments-table"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Niño</th><th>Estado</th><th>Pago</th><th>Acciones</th></tr></thead><tbody>
          {d.enrollments.filter((x) => x.status !== "CANCELLED").map((x) => (
            <tr key={x.id} className="border-t border-border" data-testid="enrollment-row"><td className="p-2"><Link href={`/workshops/child/${x.childId}`} className="underline">{x.childName}</Link></td>
              <td>{ENROLL_LABEL[x.status as keyof typeof ENROLL_LABEL]}{x.ageM !== null && ageFit(x.ageM, w.minAgeMonths, w.maxAgeMonths) !== "OK" ? " ⚠ edad fuera de lo recomendado" : ""}</td>
              <td>{PAY_LABEL[x.payStatus as keyof typeof PAY_LABEL]}{x.saleId ? <> · <Link href={`/cash-register/sales/${x.saleId}`} className="underline">ver cobro</Link></> : ""}</td>
              <td className="space-y-1">
                {canEnroll && x.status === "ACTIVE" && x.payStatus === "PENDING" && (
                  <form action={payEnrollmentAction} className="space-y-1"><input type="hidden" name="workshopId" value={w.id} /><input type="hidden" name="enrollmentId" value={x.id} /><input type="hidden" name="key" value={randomUUID()} />
                    <PayLines methods={methodsLite} totalCents={x.priceCents} /><Button size="sm" disabled={!cash}>Cobrar {formatSoles(x.priceCents)} a {x.childName}</Button></form>)}
                {canEnroll && (x.status === "ACTIVE" || x.status === "WAITLIST") && (
                  <form action={cancelEnrollmentAction} className="flex flex-wrap items-center gap-1"><input type="hidden" name="workshopId" value={w.id} /><input type="hidden" name="enrollmentId" value={x.id} />
                    <label className="flex items-center gap-1 text-xs"><span>Motivo</span><Input name="reason" required minLength={3} maxLength={120} className="h-7 w-36 text-xs" /></label><ConfirmSubmit message="¿Cancelar esta inscripción?" size="sm" variant="outline" className="h-7">Cancelar inscripción de {x.childName}</ConfirmSubmit></form>)}
              </td></tr>
          ))}
          {d.enrollments.filter((x) => x.status !== "CANCELLED").length === 0 && <tr><td className="p-2 text-muted-foreground" colSpan={4}>Aún no hay inscritos.</td></tr>}
        </tbody></table></div>
        {canEnroll && w.status === "ACTIVE" && (
          <div className="space-y-2 rounded-lg border border-border p-3" data-testid="enroll-panel"><h3 className="font-medium">Inscribir a un niño</h3>
            <form method="GET" className="flex flex-wrap items-end gap-2"><Field label="Buscar niño, o DNI, teléfono o nombre del apoderado"><Input name="q" defaultValue={q ?? ""} className="w-72" autoComplete="off" /></Field><Button size="sm" variant="outline">Buscar niño</Button></form>
            {q && found.length === 0 && <p className="text-sm text-muted-foreground">Sin resultados.</p>}
            {found.length > 0 && (
              <form action={enrollAction} className="space-y-2"><input type="hidden" name="workshopId" value={w.id} /><input type="hidden" name="key" value={randomUUID()} />
                <fieldset className="space-y-1"><legend className="text-sm font-medium">Niño</legend>{found.map((k, i) => <label key={k.id} className="flex items-center gap-2 text-sm"><input type="radio" name="childId" value={k.id} defaultChecked={i === 0} required /> {k.name}{k.guardian ? ` (apoderado: ${k.guardian})` : ""}{k.ageM !== null ? ` · ${(k.ageM / 12).toFixed(1)} años` : ""}</label>)}</fieldset>
                {found.map((k) => k.guardianId && <input key={k.id} type="hidden" name={`g-${k.id}`} value={k.guardianId} />)}
                {w.priceCents > 0 ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="pending" /> Dejar el pago pendiente</label> : <input type="hidden" name="pending" value="on" />}
                {w.priceCents > 0 && <PayLines methods={methodsLite} totalCents={w.priceCents} />}
                {w.priceCents > 0 && !cash && <p className="text-sm text-warning-fg">No hay turno de caja abierto: <Link href="/cash-register" className="underline">abre el turno</Link> o deja el pago pendiente.</p>}
                <VoucherFields /><Button data-testid="enroll-submit">Inscribir</Button></form>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
