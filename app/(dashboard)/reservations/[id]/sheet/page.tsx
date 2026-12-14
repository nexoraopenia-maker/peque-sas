import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { hasPermission } from "@/lib/rbac/permissions";
import { tenantDb } from "@/lib/db/tenant";
import { formatSoles } from "@/lib/billing/money";
import { balanceCents, SERVICE_LABEL, STATUS_LABEL } from "@/lib/reservations/status";
import { eventDetail } from "@/lib/reservations/events";
import { UNIT_LABEL, type LineUnit } from "@/lib/reservations/pricing";
import { PrintButton } from "@/components/ui/print-button";

export const dynamic = "force-dynamic";

/**
 * Hoja de producción del evento (para imprimir): qué se contrató, cuántos vienen, quién trabaja, qué insumos hacen falta y la lista de preparación.
 * Los importes solo los ve quien puede cobrar (el personal operativo no necesita precios). Un id de otro establecimiento da 404.
 */
export default async function SheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, tenantId } = await requirePermission("reservations:read");
  const { id } = await params;
  const tdb = tenantDb(tenantId);
  const r = await tdb.reservation.findFirst({ where: { id }, include: { checklist: { orderBy: { createdAt: "asc" } } } });
  if (!r) notFound();
  const [space, ev] = await Promise.all([r.spaceId ? tdb.reservationSpace.findFirst({ where: { id: r.spaceId } }) : null, eventDetail(tenantId, id)]);
  const money = hasPermission(user.role, "cash:use");
  return (
    <div className="mx-auto max-w-3xl space-y-4 text-sm print:max-w-none" data-testid="production-sheet">
      <div className="flex items-center justify-between gap-2 print:hidden"><Link href={`/reservations/${r.id}`} className="underline">← Volver a la reserva</Link><PrintButton label="Imprimir hoja" /></div>
      <header className="border-b border-border pb-2">
        <h1 className="text-2xl font-bold">Hoja de producción · {SERVICE_LABEL[r.serviceType]}</h1>
        <p className="text-base">{r.date} · {r.startTime}–{r.endTime}{space ? ` · ${space.name}` : ""} · <b>{r.attendees} asistentes</b> · {STATUS_LABEL[r.status]}</p>
      </header>
      <section><h2 className="font-semibold">Contacto</h2><p>{r.contactName}{r.contactPhone ? ` · ${r.contactPhone}` : ""}</p></section>
      {(r.details || r.notes) && <section><h2 className="font-semibold">Indicaciones</h2>{r.details && <p>{r.details}</p>}{r.notes && <p>{r.notes}</p>}</section>}
      <section>
        <h2 className="font-semibold">Qué se contrató</h2>
        {ev.lines.length === 0 ? <p>{r.packageName ?? "Reserva sin detalle por líneas"}</p> : (
          <ul className="list-disc pl-5">{ev.lines.filter((l) => l.kind !== "CUSTOM" || l.totalCents >= 0).map((l) => <li key={l.id}>{l.name} — {l.quantity}{l.unit !== "FIXED" ? ` (${UNIT_LABEL[l.unit as LineUnit]})` : ""}{money ? ` · ${formatSoles(l.totalCents)}` : ""}</li>)}</ul>
        )}
      </section>
      <section><h2 className="font-semibold">Personal</h2>{ev.staff.length === 0 ? <p>Sin personal asignado.</p> : <ul className="list-disc pl-5">{ev.staff.map((s) => <li key={s.id}>{s.name}{s.label ? ` — ${s.label}` : ""}</li>)}</ul>}</section>
      {ev.kits.length > 0 && (
        <section><h2 className="font-semibold">Insumos del kit</h2>
          <ul className="list-disc pl-5">{ev.kits.map((k) => <li key={k.productId}>{k.name}: {k.need}{k.consumed ? ` (descontado ${k.consumed.quantity})` : ` · en inventario ${k.stock}${k.short > 0 ? ` — FALTAN ${k.short}` : ""}`}</li>)}</ul></section>
      )}
      <section><h2 className="font-semibold">Lista de preparación</h2>
        {r.checklist.length === 0 ? <p>Sin tareas.</p> : <ul className="space-y-1">{r.checklist.map((c) => <li key={c.id} className="flex items-center gap-2"><span className="inline-flex size-4 items-center justify-center border border-foreground">{c.done ? "✓" : ""}</span>{c.label}</li>)}</ul>}</section>
      {money && <section><h2 className="font-semibold">Cobro</h2><p>Total {formatSoles(r.totalAmountCents)} · Pagado {formatSoles(r.advancePaidCents)} · <b>Saldo {formatSoles(balanceCents(r))}</b></p></section>}
    </div>
  );
}
