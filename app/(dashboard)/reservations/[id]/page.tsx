import Link from "next/link";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { hasPermission } from "@/lib/rbac/permissions";
import { db } from "@/lib/db";
import { tenantDb } from "@/lib/db/tenant";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession } from "@/lib/billing/service";
import { balanceCents, isActive, needsSpace, SERVICE_LABEL, STATUS_LABEL } from "@/lib/reservations/status";
import {
  addChecklistItemAction, addCustomLineAction, addExtraLineAction, assignStaffAction, payReservationAction, refundReservationAction, removeLineAction, reservationStatusAction,
  sendReservationReminderAction, toggleChecklistItemAction, unassignStaffAction, updateReservationAction,
} from "@/actions/reservations";
import { eventDetail, listCatalog, refundable } from "@/lib/reservations/events";
import { UNIT_LABEL, type LineUnit } from "@/lib/reservations/pricing";
import { loadActive } from "@/lib/whatsapp/service";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { PaymentFields } from "@/components/dashboard/payment-fields";
import { Alert } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { tenantHasModule } from "@/lib/plans/modules";
import { ACCOUNTS_HINT, eventAccountView } from "@/lib/accounts/service";
import { chargedCents, includedCents } from "@/lib/accounts/pure";
import { addEventLineAction, closeEventAccountAction, voidAccountLineAction } from "@/actions/accounts";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");
const METHOD = { EFECTIVO: "Efectivo", YAPE_PLIN: "Yape/Plin", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia" } as const;
const soles = (c: number) => (c / 100).toFixed(2);

function StatusBtn({ id, op, label, variant = "outline" as const }: { id: string; op: string; label: string; variant?: "outline" | "destructive" }) {
  return <form action={reservationStatusAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="op" value={op} /><Button size="sm" variant={variant}>{label}</Button></form>;
}

export default async function ReservationDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { user, tenantId } = await requirePermission("reservations:read");
  const { id } = await params;
  const { e, ok } = await searchParams;
  const tdb = tenantDb(tenantId);
  const r = await tdb.reservation.findFirst({ where: { id }, include: { checklist: { orderBy: { createdAt: "asc" } } } });
  if (!r) notFound(); // un id de otro establecimiento da 404
  const waActive = !!(await loadActive(tenantId));
  const hasInventory = tenantHasModule(user.tenant?.modules, "INVENTORY");
  const [sales, space, child, openCash, ev, catalog, spaces, staffPool, acct, products] = await Promise.all([
    db.sale.findMany({ where: { tenantId, reservationId: id }, orderBy: { createdAt: "asc" } }),
    r.spaceId ? tdb.reservationSpace.findFirst({ where: { id: r.spaceId } }) : null,
    r.childId ? tdb.child.findFirst({ where: { id: r.childId }, select: { fullName: true } }) : null,
    getOpenSession(tenantId),
    eventDetail(tenantId, id),
    listCatalog(tenantId, { activeOnly: true }),
    needsSpace(r.serviceType) ? tdb.reservationSpace.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }) : [],
    db.user.findMany({ where: { tenantId, isActive: true, role: { not: "SUPERADMIN" } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true } }),
    eventAccountView(tenantId, id),
    hasInventory ? tdb.product.findMany({ where: { isActive: true, stock: { gt: 0 } }, orderBy: { name: "asc" } }) : [],
  ]);
  const balance = balanceCents(r);
  const canWrite = hasPermission(user.role, "reservations:write");
  const canCharge = hasPermission(user.role, "cash:use");
  const canRefund = hasPermission(user.role, "refunds:manage");
  const active = isActive(r.status);
  const refundInfo = ev.ready && r.status !== "COMPLETED" && r.advancePaidCents > 0 ? await refundable(db, tenantId, id, r.advancePaidCents) : null;
  const sel = "h-9 rounded-md border border-input bg-background px-2 text-sm";
  const assigned = new Set(ev.staff.map((s) => s.userId));
  const shortKits = ev.kits.filter((k) => k.short > 0 && !k.consumed);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{SERVICE_LABEL[r.serviceType]} · {r.date} {r.startTime}–{r.endTime}</h1><span className="flex gap-3 text-sm"><Link href={`/reservations/${r.id}/sheet`} className="underline">Hoja de producción</Link><Link href={`/reservations?view=day&date=${r.date}`} className="underline">← Calendario</Link></span></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ev.ready && <Alert tone="warning" data-testid="events-migration-warning">Falta aplicar la migración <b>0023</b> en la base de datos: el detalle por líneas, las devoluciones, el personal y los kits aún no están disponibles. La reserva funciona con su total manual.</Alert>}
      <section className="grid gap-2 rounded-lg border border-border p-4 text-sm sm:grid-cols-2">
        <p>Estado: <b>{STATUS_LABEL[r.status]}</b></p>
        <p>Contacto: {r.contactName}{r.contactPhone ? ` · ${r.contactPhone}` : ""}</p>
        <p>Asistentes: {r.attendees}{space ? ` · Espacio: ${space.name}` : ""}</p>
        <p>Menor: {child?.fullName ?? "Externo / sin registrar"}</p>
        {r.packageName && <p>Paquete: {r.packageName}</p>}
        {r.details && <p className="sm:col-span-2">Detalles: {r.details}</p>}
        {r.notes && <p className="sm:col-span-2">Observaciones: {r.notes}</p>}
        <p data-testid="totals">Total: {formatSoles(r.totalAmountCents)} · Adelanto requerido: {formatSoles(r.advanceRequiredCents)}</p>
        <p>Pagado: {formatSoles(r.advancePaidCents)} · <b className={balance > 0 ? "text-warning-fg" : "text-success-fg"}>Saldo: {formatSoles(balance)}</b></p>
        <p>Recordatorio: {r.reminderSentAt ? `enviado ${when(r.reminderSentAt)}` : "pendiente"}</p>
      </section>

      {canWrite && active && (
        <section className="flex flex-wrap items-center gap-2">
          {r.status === "PENDING" && <StatusBtn id={r.id} op="confirm" label="Confirmar" />}
          {r.status === "CONFIRMED" && <StatusBtn id={r.id} op="complete" label="Completar (requiere saldo 0)" />}
          {r.status === "CONFIRMED" && <StatusBtn id={r.id} op="noshow" label="No asistió" />}
          {waActive && r.contactPhone && !r.reminderSentAt && (
            <form action={sendReservationReminderAction}><input type="hidden" name="id" value={r.id} /><Button size="sm">Enviar recordatorio por WhatsApp</Button></form>
          )}
          <StatusBtn id={r.id} op="remind" label="Marcar recordatorio enviado" />
          <form action={reservationStatusAction} className="flex items-center gap-2">
            <input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="cancel" />
            {r.advancePaidCents > 0 && <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="retain" /> El adelanto no se devuelve (se retiene)</label>}
            <ConfirmSubmit size="sm" variant="destructive" message="¿Cancelar esta reserva? Si tiene un adelanto cobrado, antes decide si se devuelve o se retiene.">Cancelar reserva</ConfirmSubmit>
          </form>
        </section>
      )}

      {ev.ready && (
        <section className="space-y-2" aria-labelledby="lines-h" data-testid="lines-section">
          <h2 id="lines-h" className="font-semibold">Detalle económico</h2>
          {ev.lines.length === 0 ? <p className="text-sm text-muted-foreground">Esta reserva tiene un total manual ({formatSoles(r.totalAmountCents)}) sin detalle por líneas. Al añadir un extra se conserva como «Total acordado».</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Concepto</th><th>Cant.</th><th>Precio</th><th className="text-right">Total</th><th /></tr></thead>
              <tbody>{ev.lines.map((l) => (
                <tr key={l.id} className="border-t border-border" data-testid={`line-${l.kind}`}>
                  <td className="p-2">{l.name}{l.unit !== "FIXED" ? <span className="text-xs text-muted-foreground"> ({UNIT_LABEL[l.unit as LineUnit]}{l.baseQuantity > 1 ? ` × ${l.baseQuantity}` : ""})</span> : null}</td><td>{l.quantity}</td><td>{formatSoles(l.unitPriceCents)}</td><td className="text-right">{formatSoles(l.totalCents)}</td>
                  <td className="text-right">{canWrite && active && <form action={removeLineAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="lineId" value={l.id} /><ConfirmSubmit variant="ghost" size="sm" className="h-auto p-1 text-xs underline" message={`¿Quitar «${l.name}» de la reserva?`}>Quitar</ConfirmSubmit></form>}</td>
                </tr>))}
                <tr className="border-t border-border font-semibold"><td className="p-2" colSpan={3}>Total</td><td className="text-right">{formatSoles(ev.lines.reduce((n, l) => n + l.totalCents, 0))}</td><td /></tr></tbody></table></div>
          )}
          {canWrite && active && (
            <div className="flex flex-wrap items-end gap-4">
              {catalog.extras.length > 0 && (
                <form action={addExtraLineAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={r.id} />
                  <label className="block space-y-1 text-sm"><span className="font-medium">Añadir extra</span><Select name="extraId" className="w-56">{catalog.extras.map((x) => <option key={x.id} value={x.id}>{x.name} · {formatSoles(x.priceCents)} {UNIT_LABEL[x.unit as LineUnit]}</option>)}</Select></label>
                  <label className="block space-y-1 text-sm"><span className="font-medium">Cantidad</span><Input name="qty" type="number" min="1" max="1000" defaultValue={1} className="w-20" /></label>
                  <Button size="sm" variant="outline">Añadir</Button></form>
              )}
              <form action={addCustomLineAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={r.id} />
                <label className="block space-y-1 text-sm"><span className="font-medium">Cargo o descuento</span><Input name="name" required minLength={3} maxLength={120} placeholder="Concepto" className="w-48" /></label>
                <label className="block space-y-1 text-sm"><span className="font-medium">Importe (S/)</span><Input name="amount" inputMode="decimal" required className="w-24" /></label>
                <label className="block space-y-1 text-sm"><span className="font-medium">Tipo</span><Select name="kind" className="w-28"><option value="charge">Cargo</option><option value="discount">Descuento</option></Select></label>
                <Button size="sm" variant="outline">Aplicar</Button></form>
            </div>
          )}
        </section>
      )}

      {acct.ready && ev.ready && (acct.account || (canWrite && active)) && (
        <section className="space-y-2" aria-labelledby="acct-h" data-testid="event-account">
          <h2 id="acct-h" className="font-semibold">Cuenta de consumos del evento {acct.account?.status === "CLOSED" && <span className="text-xs font-normal text-muted-foreground">(cerrada {when(acct.account.closedAt)})</span>}</h2>
          {(() => {
            const live = acct.lines.filter((l) => !l.voidedAt);
            const incl = live.filter((l) => l.included), extra = live.filter((l) => !l.included);
            const isOpen = acct.account?.status === "OPEN";
            const pending = isOpen ? chargedCents(acct.lines) : 0;
            const estTotal = r.totalAmountCents + pending;
            return (
              <>
                <p className="text-sm text-muted-foreground">Lo que trae el paquete y los extras contratados está en el detalle económico. Aquí se cargan al momento las gaseosas, golosinas u horas extra del día; al cerrar la cuenta pasan a la reserva y se cobra el total en un solo pago.</p>
                {live.length > 0 && (
                  <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Concepto</th><th>Cant.</th><th>Tipo</th><th className="text-right">Importe</th><th /></tr></thead>
                    <tbody>{[...incl, ...extra].map((l) => (
                      <tr key={l.id} className="border-t border-border" data-testid={l.included ? "acct-included" : "acct-extra"}>
                        <td className="p-2">{l.description}</td><td>{l.quantity}</td><td>{l.included ? "Incluido en el paquete" : "Adicional"}</td><td className="text-right">{l.included ? "—" : formatSoles(l.totalCents)}</td>
                        <td className="text-right">{isOpen && canCharge && <form action={voidAccountLineAction} className="flex items-center justify-end gap-1"><input type="hidden" name="lineId" value={l.id} /><input type="hidden" name="ctx" value="event" /><input type="hidden" name="reservationId" value={r.id} />
                          <label className="flex items-center gap-1 text-xs"><span>Motivo</span><Input name="reason" required minLength={3} maxLength={120} className="h-7 w-28 text-xs" /></label><Button size="sm" variant="outline" className="h-7">Anular</Button></form>}</td>
                      </tr>))}
                      {isOpen && <tr className="border-t border-border font-semibold"><td className="p-2" colSpan={3}>Consumos adicionales por cobrar{includedCents(acct.lines) > 0 ? ` (el paquete incluye ${incl.length} ${incl.length === 1 ? "cargo" : "cargos"} sin costo)` : ""}</td><td className="text-right" data-testid="acct-pending">{formatSoles(pending)}</td><td /></tr>}
                    </tbody></table></div>
                )}
                {isOpen && live.length > 0 && <p className="text-sm" data-testid="acct-consolidated">Consolidado estimado: total {formatSoles(estTotal)} · pagado {formatSoles(r.advancePaidCents)} · <b>saldo {formatSoles(estTotal - r.advancePaidCents)}</b></p>}
                {canWrite && active && (!acct.account || isOpen) && (
                  <form action={addEventLineAction} className="flex flex-wrap items-end gap-2" data-testid="add-event-line"><input type="hidden" name="reservationId" value={r.id} /><input type="hidden" name="key" value={randomUUID()} />
                    <label className="block space-y-1 text-sm"><span className="font-medium">Tipo de cargo</span><Select name="mode" className="w-40"><option value="product">Producto del inventario</option><option value="extra">Cargo libre</option></Select></label>
                    {hasInventory && products.length > 0 && <label className="block space-y-1 text-sm"><span className="font-medium">Producto</span><Select name="productId" className="w-52">{products.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatSoles(p.priceCents)} ({p.stock})</option>)}</Select></label>}
                    <label className="block space-y-1 text-sm"><span className="font-medium">Cargo libre (concepto)</span><Input name="description" maxLength={160} placeholder="Hora extra, decoración…" className="w-44" /></label>
                    <label className="block space-y-1 text-sm"><span className="font-medium">Importe del consumo (S/)</span><Input name="amount" inputMode="decimal" className="w-24" /></label>
                    <label className="block space-y-1 text-sm"><span className="font-medium">Cant.</span><Input name="quantity" type="number" min="1" max="1000" defaultValue={1} className="w-16" /></label>
                    <label className="flex items-center gap-1 pb-2 text-sm"><input type="checkbox" name="included" /> Incluido en el paquete (sin costo)</label>
                    <Button size="sm" variant="outline">Cargar a la cuenta</Button></form>
                )}
                {isOpen && canCharge && active && (
                  <form action={closeEventAccountAction} className="space-y-2 rounded-lg border border-border p-3" data-testid="close-account-form"><input type="hidden" name="reservationId" value={r.id} /><input type="hidden" name="key" value={randomUUID()} />
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="charge" /> Cobrar ahora todo el saldo consolidado ({formatSoles(estTotal - r.advancePaidCents)})</label>
                    <PaymentFields />
                    {!openCash && <p className="text-xs text-warning-fg">Para cobrar hace falta un turno de caja abierto; puedes cerrar la cuenta sin cobrar y cobrar después.</p>}
                    <ConfirmSubmit size="sm" variant="outline" message="¿Cerrar la cuenta de consumos? Los cargos pasan a la reserva y ya no se podrán anular ni agregar más.">Cerrar cuenta y consolidar</ConfirmSubmit>
                  </form>
                )}
              </>
            );
          })()}
        </section>
      )}
      {!acct.ready && ev.ready && canWrite && active && <Alert tone="warning" data-testid="accounts-migration-warning">{ACCOUNTS_HINT}: la cuenta de consumos del evento aún no está disponible.</Alert>}

      {canCharge && active && balance > 0 && (
        <section className="space-y-2 rounded-lg border border-border p-4">
          <h2 className="font-semibold">Cobrar (adelanto / abono / saldo)</h2>
          {!openCash && <p className="text-sm text-warning-fg">No hay turno de caja abierto: <Link href="/cash-register" className="underline">abrir turno</Link> para cobrar.</p>}
          <form action={payReservationAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="id" value={r.id} /><input type="hidden" name="key" value={randomUUID()} />
            <Field label="Monto a cobrar (S/)"><input name="payAmount" inputMode="decimal" required defaultValue={(Math.max(0, Math.min(balance, r.advanceRequiredCents - r.advancePaidCents) || balance) / 100).toFixed(2)} className={sel + " w-28"} /></Field>
            <PaymentFields />
            <Button size="sm" disabled={!openCash}>Cobrar</Button>
          </form>
        </section>
      )}

      <section className="space-y-2" aria-labelledby="pay-h">
        <h2 id="pay-h" className="font-semibold">Pagos y devoluciones</h2>
        <ul className="divide-y divide-border rounded-lg border border-border text-sm" data-testid="payments">
          {sales.map((s) => <li key={s.id} className="flex justify-between p-2"><Link href={`/cash-register/sales/${s.id}`} className="underline">Pago · {when(s.createdAt)}</Link><span>{formatSoles(s.totalCents)}</span></li>)}
          {ev.refunds.map((x) => <li key={x.id} className="flex justify-between gap-2 p-2 text-danger-fg" data-testid="refund-row"><span>Devolución · {when(x.createdAt)} · {METHOD[x.method as keyof typeof METHOD]} · {x.reason}</span><span>− {formatSoles(x.amountCents)}</span></li>)}
          {sales.length === 0 && ev.refunds.length === 0 && <li className="p-2 text-muted-foreground">Sin pagos.</li>}
        </ul>
        {canRefund && refundInfo && r.status !== "COMPLETED" && (
          <form action={refundReservationAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="refund-form">
            <input type="hidden" name="id" value={r.id} /><input type="hidden" name="key" value={randomUUID()} />
            <label className="block space-y-1 text-sm"><span className="font-medium">Devolver (S/)</span><Input name="amount" inputMode="decimal" required defaultValue={soles(refundInfo.refundableCents)} className="w-28" /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">Método</span><Select name="method" className="w-36">{Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">Motivo</span><Input name="reason" required minLength={5} maxLength={200} className="w-64" /></label>
            <ConfirmSubmit size="sm" variant="destructive" message="Se devolverá dinero al cliente y se descontará de los ingresos. ¿Registrar la devolución?" disabled={!openCash || refundInfo.refundableCents <= 0}>Registrar devolución</ConfirmSubmit>
            <p className="w-full text-xs text-muted-foreground">Se puede devolver hasta {formatSoles(refundInfo.refundableCents)}{refundInfo.withVoucherCents > 0 ? `; ${formatSoles(refundInfo.withVoucherCents)} se cobraron con comprobante electrónico y se corrigen con una nota de crédito` : ""}. {!openCash ? "Abre el turno de caja para registrar la devolución." : "Una devolución en efectivo sale del cajón del turno abierto."} Los puntos de fidelización ganados con ese pago se revierten en proporción a lo devuelto (sin dejar el saldo bajo cero).</p>
          </form>
        )}
      </section>

      {ev.ready && (
        <section className="space-y-2" aria-labelledby="staff-h" data-testid="staff-section">
          <h2 id="staff-h" className="font-semibold">Personal asignado</h2>
          <ul className="text-sm">{ev.staff.map((s) => (
            <li key={s.id} className="flex items-center gap-2"><span>{s.name}{s.label ? ` — ${s.label}` : ""}</span>
              {canWrite && active && <form action={unassignStaffAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="userId" value={s.userId} /><button className="text-xs underline">Quitar</button></form>}</li>))}
            {ev.staff.length === 0 && <li className="text-muted-foreground">Sin personal asignado.</li>}</ul>
          {canWrite && active && (
            <form action={assignStaffAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={r.id} />
              <label className="block space-y-1 text-sm"><span className="font-medium">Trabajador</span><Select name="userId" className="w-56">{staffPool.filter((u) => !assigned.has(u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></label>
              <label className="block space-y-1 text-sm"><span className="font-medium">Función (opcional)</span><Input name="label" maxLength={60} placeholder="animador, cocina…" className="w-44" /></label>
              <Button size="sm" variant="outline">Asignar</Button></form>
          )}
        </section>
      )}

      {ev.kits.length > 0 && (
        <section className="space-y-2" aria-labelledby="kit-h" data-testid="kits-section">
          <h2 id="kit-h" className="font-semibold">Insumos del kit</h2>
          {shortKits.length > 0 && <Alert tone="warning">Faltan insumos en el inventario para este evento: {shortKits.map((k) => `${k.name} (faltan ${k.short})`).join("; ")}.</Alert>}
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">{ev.kits.map((k) => (
            <li key={k.productId} className="flex flex-wrap justify-between gap-2 p-2"><span>{k.name}</span>
              <span className={k.consumed ? "text-success-fg" : k.short > 0 ? "text-warning-fg" : "text-muted-foreground"}>{k.consumed ? `descontado ${k.consumed.quantity}${k.consumed.shortage ? ` · faltaron ${k.consumed.shortage}` : ""}` : `necesita ${k.need} · hay ${k.stock}`}</span></li>))}</ul>
          <p className="text-xs text-muted-foreground">Los insumos se descuentan del inventario al completar la reserva.</p>
        </section>
      )}

      {canWrite && active && (
        <details className="rounded-lg border border-border p-3" data-testid="edit-section">
          <summary className="cursor-pointer font-semibold">Editar o reprogramar</summary>
          <form action={updateReservationAction} className="mt-3 grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="id" value={r.id} />
            <label className="block space-y-1 text-sm"><span className="font-medium">Fecha</span><Input name="date" type="date" required defaultValue={r.date} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">Inicio</span><Input name="startTime" type="time" required defaultValue={r.startTime} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">Fin</span><Input name="endTime" type="time" required defaultValue={r.endTime} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">Asistentes</span><Input name="attendees" type="number" min="1" required defaultValue={r.attendees} /></label>
            {needsSpace(r.serviceType) && <label className="block space-y-1 text-sm"><span className="font-medium">Espacio</span><Select name="spaceId" defaultValue={r.spaceId ?? ""}>{spaces.map((s) => <option key={s.id} value={s.id}>{s.name} (hasta {s.capacity})</option>)}</Select></label>}
            <label className="block space-y-1 text-sm"><span className="font-medium">Contacto</span><Input name="contactName" required maxLength={120} defaultValue={r.contactName} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">Teléfono</span><Input name="contactPhone" maxLength={20} defaultValue={r.contactPhone ?? ""} /></label>
            <label className="block space-y-1 text-sm sm:col-span-3"><span className="font-medium">Detalles</span><Input name="details" maxLength={1000} defaultValue={r.details ?? ""} /></label>
            <label className="block space-y-1 text-sm sm:col-span-3"><span className="font-medium">Observaciones</span><Input name="notes" maxLength={500} defaultValue={r.notes ?? ""} /></label>
            <p className="text-xs text-muted-foreground sm:col-span-3">Se vuelve a comprobar el cupo y el espacio (sin contarse a sí misma). Si cambian los invitados o el horario, los extras por invitado o por hora se recalculan; el total no puede quedar por debajo de lo ya cobrado. Si cambia la fecha o la hora, el recordatorio vuelve a quedar pendiente.</p>
            <Button className="sm:col-span-3">Guardar cambios</Button>
          </form>
        </details>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">Checklist de preparación</h2>
        <ul className="space-y-1 text-sm">
          {r.checklist.map((c) => (
            <li key={c.id}>
              <form action={toggleChecklistItemAction} className="flex items-center gap-2">
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="itemId" value={c.id} /><input type="hidden" name="done" value={String(!c.done)} />
                <button className="size-6 rounded border border-input" aria-label={c.done ? "Desmarcar" : "Marcar"} disabled={!canWrite}>{c.done ? "✓" : ""}</button>
                <span className={c.done ? "line-through text-muted-foreground" : ""}>{c.label}</span>
              </form>
            </li>
          ))}
        </ul>
        {canWrite && active && (
          <form action={addChecklistItemAction} className="flex gap-2"><input type="hidden" name="id" value={r.id} /><Field label="Tarea"><Input name="label" placeholder="decoración, torta, sonido…" required className="max-w-xs" /></Field><Button size="sm" variant="outline">Agregar</Button></form>
        )}
      </section>
    </div>
  );
}
