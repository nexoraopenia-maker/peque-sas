import Link from "next/link";
import { posProducts } from "@/lib/inventory/catalog";
import { Badge } from "@/components/ui/badge";
import { ticketNumbers } from "@/lib/playground/tickets";
import { sessionZoneNames } from "@/lib/playground/occupancy";
import { ticketCode } from "@/lib/playground/ticket-pure";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";

import { tenantHasModule } from "@/lib/plans/modules";
import { tenantDb } from "@/lib/db/tenant";
import { stateTimeline } from "@/lib/playground/time";
import { formatSoles } from "@/lib/billing/money";
import { getOpenSession, quotePlayground, type PlaygroundQuote } from "@/lib/billing/service";
import { PromoFields } from "@/components/dashboard/promo-fields";
import { addConsumptionAction, checkOutAction, extendSessionAction } from "@/actions/playground";
import { addSessionExtraAction, voidAccountLineAction } from "@/actions/accounts";
import { accountsReady, sessionAccounts } from "@/lib/accounts/service";
import { chargedCents } from "@/lib/accounts/pure";
import { getTimeSettings } from "@/lib/playground/settings";
import { LiveAlerts, SessionClock } from "@/components/playground/time-alerts";
import { Input } from "@/components/ui/input";
import { randomUUID } from "node:crypto";
import { Modal } from "@/components/ui/modal";
import { extendedMinutesOpenSessions } from "@/lib/playground/extension-read";
import { IncidentForm } from "../forms";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { PaymentFields } from "@/components/dashboard/payment-fields";
import { DenyPickupForm, PickupVerifyFields } from "@/components/dashboard/pickup-fields";
import { expiredIds } from "@/lib/safety/validity";
import { limaDate } from "@/lib/utils/date";
import { activeMembershipsFor } from "@/lib/memberships/service";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export const dynamic = "force-dynamic";

/** Búsqueda sin tildes ni mayúsculas: pulsera/ticket, menor, apoderado o persona autorizada. */
const norm = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const sel = "h-8 rounded-md border border-input bg-background px-2 text-sm";

export default async function LivePage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; q?: string }> }) {
  const mu = await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const { e, ok, q: rawQ } = await searchParams;
  const q = (rawQ ?? "").slice(0, 60);
  const canCharge = userCan(user, "cash:use");
  const hasInventory = tenantHasModule(mu.tenant?.modules, "INVENTORY");
  const canExtend = userCan(user, "playground:extend"); // recepción, administrador y dueño; las docentes no
  const tdb = tenantDb(tenantId);
  const [rates, extended, timeSettings, acctReady] = await Promise.all([
    tdb.playgroundRate.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }),
    extendedMinutesOpenSessions(tenantId),     // tolera que la migración 0018 aún no esté aplicada
    getTimeSettings(tenantId),                 // ventana de aviso, gracia y sonido (valores de siempre si falta la 0025)
    accountsReady(),
  ]);
  const [allSessions, products, openCash] = await Promise.all([
    tdb.playgroundSession.findMany({
      where: { status: "OPEN" },
      orderBy: { checkInAt: "asc" },
      include: {
        child: {
          select: {
            fullName: true, allergies: true, medicalAlerts: true, prepaidMinutes: true,
            guardians: { include: { guardian: { select: { fullName: true } } } },
            authorizedPickups: { where: { isActive: true }, select: { id: true, fullName: true, relationship: true } },
          },
        },
      },
    }),
    posProducts(tenantId),
    getOpenSession(tenantId),
  ]);
  const now = new Date();
  // Los que vencen primero, arriba: lo urgente nunca queda al fondo de la lista
  const dueAt = (x: { checkInAt: Date; contractedMinutes: number }) => stateTimeline(x).dueAt;
  const ordered = [...allSessions].sort((a, b) => dueAt(a) - dueAt(b));
  const [tickets, zoneNames] = await Promise.all([ticketNumbers(tenantId, ordered.map((x) => x.id)), sessionZoneNames(tenantId, ordered.map((x) => x.id))]);
  const nq = norm(q);
  const sessions = nq ? ordered.filter((x) => [x.braceletCode, tickets.has(x.id) ? ticketCode(tickets.get(x.id)!) : "", zoneNames.get(x.id) ?? "", x.child.fullName, ...x.child.guardians.map((g) => g.guardian.fullName), ...x.child.authorizedPickups.map((a) => a.fullName)].some((t) => norm(t).includes(nq))) : ordered;
  const accounts = await sessionAccounts(tenantId, sessions.map((x) => x.id));
  const memberships = tenantHasModule(mu.tenant?.modules, "MEMBERSHIPS") ? await activeMembershipsFor(tenantId, sessions.map((x) => x.childId)) : new Map();
  // personas autorizadas con la vigencia vencida no se ofrecen (el servidor también las rechaza)
  const expired = await expiredIds(tenantId, sessions.flatMap((x) => x.child.authorizedPickups.map((a) => a.id)), limaDate());
  const quotes = new Map<string, PlaygroundQuote>(
    await Promise.all(sessions.map(async (s) => [s.id, await quotePlayground(tenantId, s.id, now)] as const)),
  );

  return (
    <div className="space-y-4">
      <AutoRefresh />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Ludoteca en vivo</h1>
        <p className="text-sm text-muted-foreground">
          Aforo {sessions.length}/{mu.tenant?.playgroundCapacity} · <Link href="/playground" className="underline">Registrar ingreso</Link> · <Link href="/playground/history" className="underline">Historial</Link>
        </p>
      </div>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      <LiveAlerts items={allSessions.map((x) => ({ id: x.id, name: x.child.fullName, bracelet: x.braceletCode, ...stateTimeline(x, timeSettings) }))} serverNow={now.getTime()} soundDefault={timeSettings.soundEnabled} />
      <form method="get" className="flex flex-wrap items-end gap-2" role="search">
        <Field label="Buscar por pulsera, ticket, menor o apoderado"><Input name="q" defaultValue={q} maxLength={60} placeholder="12, Luis, Pérez…" className="w-64" autoComplete="off" /></Field>
        <Button size="sm" variant="outline">Buscar</Button>
        {q && <Link href="/playground/live" className="text-sm underline">Quitar filtro</Link>}
        <Link href="/playground/accounts" className="ml-auto text-sm underline">Cuentas de apoderados y grupos</Link>
      </form>
      {canCharge && !openCash && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">No hay turno de caja abierto: no se puede cobrar la salida. <Link href="/cash-register" className="underline">Abrir turno</Link></p>}
      {sessions.length === 0 && <p className="text-sm text-muted-foreground">{q ? "Ningún menor presente coincide con la búsqueda." : "No hay menores presentes."}</p>}
      <ul className="grid gap-3 md:grid-cols-2">
        {sessions.map((s) => {
          const qt = quotes.get(s.id)!;
          const acct = accounts.get(s.id);
          const options = [
            ...s.child.guardians.filter((g) => g.canPickup).map((g) => ({ value: `G:${g.guardianId}`, label: `${g.guardian.fullName} (apoderado)` })),
            ...s.child.authorizedPickups.filter((a) => !expired.has(a.id)).map((a) => ({ value: `A:${a.id}`, label: `${a.fullName} (autorizado${a.relationship ? `, ${a.relationship}` : ""})` })),
          ];
          return (
            <li key={s.id} id={`sesion-${s.id}`} className="scroll-mt-20 space-y-2 rounded-lg border border-border p-4 target:ring-2 target:ring-primary">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{s.child.fullName} <span className="text-xs text-muted-foreground">#{s.braceletCode}</span>
                  {tickets.has(s.id) && <> <Link href={`/playground/tickets/${s.id}`} className="text-xs underline" data-testid="ticket-code">{ticketCode(tickets.get(s.id)!)}</Link></>}
                  {zoneNames.get(s.id) && <> <Badge tone="info">{zoneNames.get(s.id)}</Badge></>}
                  {memberships.get(s.childId) && <> <Link href={`/memberships/${memberships.get(s.childId)!.id}`} data-testid="membership-chip"><Badge tone="success">Membresía: {memberships.get(s.childId)!.name}</Badge></Link></>}</p>
                <SessionClock item={stateTimeline(s, timeSettings)} checkInAt={s.checkInAt.getTime()} serverNow={now.getTime()} />
              </div>
              <p className="text-sm text-muted-foreground">
                Entrada {s.checkInAt.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" })} ·
                Contratado {s.contractedMinutes}m{extended.get(s.id) ? ` (+${extended.get(s.id)} ampliados)` : ""}{timeSettings.graceMinutes > 0 ? ` · gracia ${timeSettings.graceMinutes}m` : ""}
              </p>
              {(s.child.allergies || s.child.medicalAlerts) && <p className="text-sm text-warning-fg">⚠ {[s.child.allergies, s.child.medicalAlerts].filter(Boolean).join(" · ")}</p>}
              {canExtend && (
              <Modal trigger="Extender tiempo" title={`Extender el tiempo de ${s.child.fullName}`} description="Elige cuánto tiempo agregar. Se suma al cobro de salida (los minutos y su precio pasan a formar parte de lo contratado).">
                <ul className="space-y-2">
                  {rates.map((r) => (
                    <li key={r.id}>
                      <form action={extendSessionAction} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                        <input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="rateId" value={r.id} /><input type="hidden" name="key" value={randomUUID()} />
                        <span><span className="font-medium">+{r.minutes} min</span> <span className="text-sm text-muted-foreground">· {r.name} · {formatSoles(r.priceCents)}</span></span>
                        <Button size="sm">Extender</Button>
                      </form>
                    </li>
                  ))}
                  {rates.length === 0 && <li className="text-sm text-muted-foreground">No hay tarifas activas para ampliar.</li>}
                </ul>
              </Modal>
              )}
              <IncidentForm childId={s.childId} sessionId={s.id} />

              {acctReady && (
                <details className="rounded-md border border-border p-2 text-sm" data-testid="account-panel">
                  <summary className="cursor-pointer font-medium">Cuenta de consumos · {acct ? `${acct.lines.filter((l) => !l.voidedAt).length} cargos · ${formatSoles(chargedCents(acct.lines))}` : "sin cargos"}</summary>
                  <ul className="mt-2 space-y-1">
                    {(acct?.lines ?? []).filter((l) => !l.voidedAt).map((l) => (
                      <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
                        <span>{l.description} × {l.quantity} · {formatSoles(l.totalCents)}</span>
                        {canCharge && (
                          <form action={voidAccountLineAction} className="flex items-center gap-1">
                            <input type="hidden" name="lineId" value={l.id} /><input type="hidden" name="ctx" value="live" />
                            <label className="flex items-center gap-1 text-xs"><span>Motivo</span><Input name="reason" required minLength={3} maxLength={120} className="h-7 w-32 text-xs" /></label>
                            <Button size="sm" variant="outline" className="h-7">Anular</Button>
                          </form>
                        )}
                      </li>
                    ))}
                    {(acct?.lines ?? []).filter((l) => !l.voidedAt).length === 0 && <li className="text-muted-foreground">Aún no hay cargos. Se cobran todos juntos al dar la salida.</li>}
                  </ul>
                  <form action={addSessionExtraAction} className="mt-2 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="key" value={randomUUID()} />
                    <Field label="Cargo libre"><Input name="description" required minLength={3} maxLength={160} placeholder="Foto, decoración…" className="w-40" /></Field>
                    <Field label="Importe (S/)"><Input name="amount" inputMode="decimal" required className="w-24" /></Field>
                    <Field label="Cant."><Input name="quantity" type="number" min="1" max="1000" defaultValue={1} className="w-16" /></Field>
                    <Button size="sm" variant="outline">Cargar</Button>
                  </form>
                </details>
              )}
              {canCharge && hasInventory && (
                <form action={addConsumptionAction} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="sessionId" value={s.id} /><input type="hidden" name="key" value={randomUUID()} />
                  <Field label="Producto"><select name="productId" required className={sel}>{products.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatSoles(p.priceCents)} ({p.stock})</option>)}</select></Field>
                  <Field label="Cantidad"><input name="quantity" type="number" min="1" defaultValue={1} className={sel + " w-16"} /></Field>
                  <Button size="sm" variant="outline" disabled={products.length === 0}>Agregar consumo</Button>
                </form>
              )}

              <div className="rounded-md bg-muted/40 p-2 text-sm">
                {qt.items.map((i, idx) => (
                  <p key={idx} className="flex justify-between"><span>{i.description}{i.quantity > 1 && i.kind !== "PREPAID_CREDIT" ? ` × ${i.quantity}` : ""}</span><span>{formatSoles(i.totalCents)}</span></p>
                ))}
                <p className="mt-1 flex justify-between border-t border-border pt-1 font-semibold"><span>Total a cobrar (hoy {now.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" })})</span><span>{formatSoles(qt.totalCents)}</span></p>
                <p className="text-xs text-muted-foreground">
                  Cuponera: saldo {qt.prepaidBalance} min{qt.prepaidMinutesUsed > 0 ? ` · se descontarán ${qt.prepaidMinutesUsed} min` : ""}. El importe final se recalcula al cobrar.
                </p>
              </div>

              {canCharge && (
                <form action={checkOutAction} className="space-y-2">
                  <input type="hidden" name="sessionId" value={s.id} />
                  <Field label="¿Quién retira?"><select name="pickup" required defaultValue="" className={sel}>
                    <option value="" disabled>¿Quién retira?</option>
                    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select></Field>
                  <PickupVerifyFields />
                  <PromoFields withGuardian={false} />
                  <PaymentFields />
                  <Button size="sm" disabled={options.length === 0 || !openCash}>Cobrar y dar salida</Button>
                  {options.length === 0 && <p className="text-xs text-warning-fg">Sin apoderado ni persona autorizada a recoger</p>}
                </form>
              )}
              <DenyPickupForm source="PLAYGROUND" refId={s.id} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
