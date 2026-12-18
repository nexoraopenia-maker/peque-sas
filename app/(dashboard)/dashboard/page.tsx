import Link from "next/link";
import { AlertTriangle, Baby, Blocks, CakeSlice, CalendarClock, CalendarDays, PartyPopper, Plus, TrendingUp, Wallet, Package } from "lucide-react";
import { requirePermission } from "@/lib/rbac";
import { tenantDb } from "@/lib/db/tenant";
import { QuickCheckIn } from "@/components/playground/quick-checkin";
import { LiveAlerts } from "@/components/playground/time-alerts";
import { OccupancyPanel } from "@/components/playground/occupancy-panel";
import { getCapacityConfig } from "@/lib/playground/config";
import { hasPermission } from "@/lib/rbac/permissions";
import { getDashboard } from "@/lib/dashboard/service";
import { dashboardPlan, whenLabel } from "@/lib/dashboard/pure";
import { formatSoles } from "@/lib/billing/money";
import { SERVICE_LABEL } from "@/lib/reservations/status";
import { StatCard, Panel } from "@/components/dashboard/stat-card";
import { EmptyState } from "@/components/ui/empty-state";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
const ACCENT_BAR = { playground: "bg-mod-playground", daycare: "bg-mod-daycare", reservations: "bg-mod-reservations", cash: "bg-mod-cash", clients: "bg-mod-clients" } as const;
const longDate = (day: string) => new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
const time = (d: Date) => d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" });
const svc = (s: string) => SERVICE_LABEL[s as keyof typeof SERVICE_LABEL] ?? s;

export default async function DashboardPage() {
  const { user, tenantId } = await requirePermission("dashboard:view");
  const plan = dashboardPlan(user.role, user.tenant?.modules);
  const d = await getDashboard(tenantId, plan.widgets);
  const canBook = hasPermission(user.role, "reservations:write");
  const zones = plan.widgets.has("playgroundPresent") ? (await getCapacityConfig(tenantId)).zones : [];
  const rates = plan.widgets.has("playgroundPresent") ? await tenantDb(tenantId).playgroundRate.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }) : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Resumen de hoy</h1>
        <p className="text-muted-foreground first-letter:uppercase">{longDate(d.today)} · {user.tenant?.name}</p>
      </header>

      {plan.actions.length > 0 && (
        <nav aria-label="Acciones rápidas" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {plan.actions.map((a) => (
            <Link key={a.href} href={a.href} className="group relative flex min-h-16 flex-col justify-center overflow-hidden rounded-xl border border-border bg-card px-4 py-3 pl-5 transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring">
              <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1.5", ACCENT_BAR[a.accent])} />
              <span className="flex items-start gap-1.5 font-semibold"><Plus aria-hidden className="mt-1 size-4 shrink-0" />{a.label}</span>
              <span className="text-xs text-muted-foreground">{a.hint}</span>
            </Link>
          ))}
        </nav>
      )}

      {rates && (
        <Panel title="Registrar ingreso a la ludoteca">
          <QuickCheckIn zones={zones.map((z) => ({ id: z.id, label: z.name }))} canManageRates={hasPermission(user.role, "settings:limited")} rates={rates.map((r) => ({ id: r.id, minutes: r.minutes, priceCents: r.priceCents, label: `${r.name} · ${formatSoles(r.priceCents)}` }))} />
        </Panel>
      )}

      {d.ending && (
        <Panel title="NIÑOS PRÓXIMOS A TERMINAR" action={<Link href="/playground/live" className="text-sm font-medium underline">Ver en vivo</Link>}>
          <LiveAlerts items={d.ending.items} serverNow={d.ending.serverNow} soundDefault={d.ending.soundDefault} seconds />
        </Panel>
      )}

      <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {d.playgroundPresent && <StatCard label="Niños en ludoteca" accent="playground" icon={<Blocks />} href="/playground/live" value={d.playgroundPresent.present} hint={`Aforo ${d.playgroundPresent.present}/${d.playgroundPresent.capacity}`} tone={d.playgroundPresent.capacity > 0 && d.playgroundPresent.present >= d.playgroundPresent.capacity ? "warning" : undefined} />}
        {d.daycarePresent && <StatCard label="Niños en guardería" accent="daycare" icon={<Baby />} href="/daycare" value={d.daycarePresent.present} hint={`Capacidad ${d.daycarePresent.capacity}`} />}
        {d.revenue && <StatCard label="Ventas de hoy" accent="cash" icon={<TrendingUp />} value={formatSoles(d.revenue.totalCents)} hint={`${d.revenue.sales} ${d.revenue.sales === 1 ? "venta cobrada" : "ventas cobradas"}`} />}
        {d.cash && (
          <StatCard label="Caja" accent="cash" icon={<Wallet />} href="/cash-register" tone={d.cash.open ? undefined : "warning"}
            value={d.cash.open ? "Abierta" : "Cerrada"}
            hint={d.cash.open ? `Desde las ${time(d.cash.openedAt!)} · ${formatSoles(d.cash.shiftSalesCents)} en el turno` : "Abre un turno para poder cobrar"} />
        )}
        {d.reservations && <StatCard label="Reservas de hoy" accent="reservations" icon={<CalendarDays />} href="/reservations" value={d.reservations.total} hint={d.reservations.total === 0 ? "Sin reservas hoy" : "Pendientes y confirmadas"} />}
        {d.overdue && <StatCard label="Mensualidades vencidas" accent="daycare" icon={<CalendarClock />} href="/subscriptions" value={d.overdue.count} hint={d.overdue.count > 0 ? `${formatSoles(d.overdue.totalCents)} por cobrar` : "Todo al día"} tone={d.overdue.count > 0 ? "danger" : undefined} />}
        {d.workshops && <StatCard label="Talleres de hoy" accent="daycare" icon={<Package />} href="/workshops/calendar" value={d.workshops.today} hint={d.workshops.today > 0 ? `${d.workshops.seats} alumnos inscritos` : "Sin sesiones hoy"} />}
        {d.memberships && <StatCard label="Membresías por vencer" accent="clients" icon={<Package />} href="/memberships?f=EXPIRING" value={d.memberships.expiring} hint={`${d.memberships.active} activas · ${d.memberships.pending} con pago pendiente`} tone={d.memberships.expiring > 0 ? "warning" : undefined} />}
        {d.stock && <StatCard label="Stock bajo" accent="clients" icon={<Package />} href="/products" value={d.stock.low} hint={d.stock.low > 0 ? "Productos por reponer" : "Inventario en orden"} tone={d.stock.low > 0 ? "warning" : undefined} />}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {d.stock && d.stock.low > 0 && (
          <Panel title="Stock bajo" action={<Link href="/products" className="text-sm font-medium underline">Ver inventario</Link>}>
            <ul className="divide-y divide-border text-sm" data-testid="dashboard-low-stock">
              {d.stock.items.map((i) => <li key={i.id} className="flex justify-between gap-3 py-2"><span className="truncate">{i.name}</span><b className="shrink-0 text-warning-fg">{i.stock} {i.unit} <span className="font-normal text-muted-foreground">(mín. {i.minStock})</span></b></li>)}
            </ul>
            {d.stock.low > d.stock.items.length && <p className="pt-2 text-xs text-muted-foreground">y {d.stock.low - d.stock.items.length} más.</p>}
          </Panel>
        )}

        {d.occupancy && <Panel title="Ocupación de la ludoteca" action={<Link href="/playground/settings" className="text-sm font-medium underline">Configurar</Link>}><OccupancyPanel data={d.occupancy} /></Panel>}

        {d.reservations && (
          <Panel title="Reservas de hoy" action={<Link href="/reservations" className="text-sm font-medium underline">Ver calendario</Link>}>
            {d.reservations.items.length === 0 ? (
              <EmptyState icon={<CalendarDays />} title="No hay reservas para hoy" description="Cuando registres una reserva para hoy aparecerá aquí." action={canBook ? <Link href="/reservations/new" className={buttonVariants()}>Crear reserva</Link> : undefined} className="border-0 p-4" />
            ) : (
              <ul className="divide-y divide-border">
                {d.reservations.items.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/reservations/${r.id}`} className="font-medium underline-offset-2 hover:underline">{r.startTime}–{r.endTime} · {svc(r.serviceType)}</Link>
                      <p className="truncate text-sm text-muted-foreground">{r.contactName} · {r.attendees} {r.attendees === 1 ? "asistente" : "asistentes"}</p>
                    </div>
                    <Badge tone={r.status === "CONFIRMED" ? "success" : "warning"}>{r.status === "CONFIRMED" ? "Confirmada" : "Pendiente"}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {d.events && (
          <Panel title="Eventos de los próximos 7 días" action={<Link href="/reservations" className="text-sm font-medium underline">Ver agenda</Link>}>
            {d.events.length === 0 ? (
              <EmptyState icon={<PartyPopper />} title="Sin eventos próximos" description="Los cumpleaños y eventos de la semana se mostrarán aquí." action={canBook ? <Link href="/reservations/new" className={buttonVariants({ variant: "outline" })}>Programar un evento</Link> : undefined} className="border-0 p-4" />
            ) : (
              <ul className="divide-y divide-border">
                {d.events.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <Link href={`/reservations/${e.id}`} className="font-medium underline-offset-2 hover:underline">{svc(e.serviceType)} · {e.contactName}</Link>
                      <p className="text-sm text-muted-foreground first-letter:uppercase">{longDate(e.date)} · {e.startTime} · {e.attendees} {e.attendees === 1 ? "asistente" : "asistentes"}</p>
                    </div>
                    <Badge tone={e.status === "CONFIRMED" ? "success" : "warning"}>{e.status === "CONFIRMED" ? "Confirmado" : "Pendiente"}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {d.birthdays && (
          <Panel title="Cumpleaños próximos (14 días)" action={<Link href="/families" className="text-sm font-medium underline">Ver familias</Link>}>
            {d.birthdays.length === 0 ? (
              <EmptyState icon={<CakeSlice />} title="Ningún cumpleaños cercano" description="Registra la fecha de nacimiento de los menores para ver aquí sus cumpleaños." action={hasPermission(user.role, "families:write") ? <Link href="/families" className={buttonVariants({ variant: "outline" })}>Ir a familias</Link> : undefined} className="border-0 p-4" />
            ) : (
              <ul className="divide-y divide-border">
                {d.birthdays.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0 truncate font-medium">{b.name}</span>
                    <span className="shrink-0 text-sm text-muted-foreground">cumple {b.turns} {b.turns === 1 ? "año" : "años"} {whenLabel(b.inDays)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}

        {(d.overdue && d.overdue.count > 0) || (d.cash && !d.cash.open) || (d.stock && d.stock.low > 0) ? (
          <Panel title="Requiere atención">
            <ul className="space-y-2 text-sm">
              {d.cash && !d.cash.open && <li className="flex items-start gap-2"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-fg" /><span>No hay turno de caja abierto: no se puede cobrar. <Link href="/cash-register" className="font-medium underline">Abrir turno</Link></span></li>}
              {d.overdue && d.overdue.count > 0 && <li className="flex items-start gap-2"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-danger-fg" /><span>{d.overdue.count} {d.overdue.count === 1 ? "mensualidad vencida" : "mensualidades vencidas"} ({formatSoles(d.overdue.totalCents)}). <Link href="/subscriptions" className="font-medium underline">Ver mensualidades</Link></span></li>}
              {d.stock && d.stock.low > 0 && <li className="flex items-start gap-2"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-fg" /><span>{d.stock.low} {d.stock.low === 1 ? "producto con stock bajo" : "productos con stock bajo"}. <Link href="/products" className="font-medium underline">Ir a inventario</Link></span></li>}
            </ul>
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
