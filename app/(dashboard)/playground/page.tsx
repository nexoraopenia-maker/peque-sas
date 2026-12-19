import Link from "next/link";
import { Baby, Settings2, Timer } from "lucide-react";
import { requireModule, requirePermission, userCan } from "@/lib/rbac";

import { tenantDb } from "@/lib/db/tenant";
import { RateForm } from "./forms";
import { getCapacityConfig } from "@/lib/playground/config";
import { QuickCheckIn } from "@/components/playground/quick-checkin";
import { createPackageAction } from "@/actions/prepaid";
import { formatSoles } from "@/lib/billing/money";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { getTimeSettings, settingsReady } from "@/lib/playground/settings";
import { saveTimeSettingsAction } from "@/actions/playground";
import { Input } from "@/components/ui/input";
import { TimeRulesFields } from "@/components/playground/time-rules-fields";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export default async function PlaygroundPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const { e, ok } = await searchParams;
  const tdb = tenantDb(tenantId);
  const [timeSettings, settingsOk, capacity] = await Promise.all([getTimeSettings(tenantId), settingsReady(), getCapacityConfig(tenantId)]);
  const [rates, packages, inside] = await Promise.all([
    tdb.playgroundRate.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }),
    tdb.prepaidPackage.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }),
    tdb.playgroundSession.count({ where: { status: "OPEN" } }),
  ]);
  const canSettings = userCan(user, "settings:limited");
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Ludoteca</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Link href="/playground/live" className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 font-medium hover:bg-muted" data-testid="inside-count"><Baby className="size-4" aria-hidden />{inside} {inside === 1 ? "niño dentro" : "niños dentro"} · Ver en vivo →</Link>
          {canSettings && <Link href="/playground/settings" className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-muted-foreground underline hover:text-foreground" data-testid="v2-settings-link">Ajustes de capacidad, ticket y tiempo adicional</Link>}
        </div>
      </div>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-labelledby="checkin-title">
        <h2 id="checkin-title" className="flex items-center gap-2 text-lg font-semibold"><Timer className="size-5" aria-hidden />Registrar ingreso</h2>
        <p className="text-sm text-muted-foreground">Busca al menor o a su apoderado; si es su primera visita, regístralo aquí mismo con «Nuevo cliente». Sus datos quedan guardados para la próxima.</p>
        <QuickCheckIn zones={capacity.zones.map((z) => ({ id: z.id, label: z.name }))} autoFocus canManageRates={canSettings} canRegister={userCan(user, "families:write")} rates={rates.map((r) => ({ id: r.id, minutes: r.minutes, priceCents: r.priceCents, label: `${r.name} · ${formatSoles(r.priceCents)}` }))} />
      </section>

      {canSettings ? (
        <details id="ajustes" className="group rounded-2xl border border-border p-4" open={rates.length === 0} data-testid="playground-settings">
          <summary className="flex cursor-pointer items-center gap-2 font-semibold"><Settings2 className="size-5" aria-hidden />Tarifas, alertas y cuponeras <span className="text-sm font-normal text-muted-foreground">({rates.length} tarifa{rates.length === 1 ? "" : "s"} · {packages.length} paquete{packages.length === 1 ? "" : "s"})</span></summary>
          <div className="mt-4 space-y-6">
            <section className="space-y-2"><h3 className="font-semibold">Tarifas</h3><RateForm />
              <ul className="text-sm text-muted-foreground">{rates.map((r) => <li key={r.id}>{r.name}: {r.minutes} min · S/ {(r.priceCents / 100).toFixed(2)} · extra S/ {(r.extraMinuteCents / 100).toFixed(2)}/min</li>)}</ul>
            </section>
            <section className="space-y-2" data-testid="time-settings">
              <h3 className="font-semibold">Alertas y tolerancia de tiempo</h3>
              {!settingsOk && <p className="text-sm text-warning-fg">Falta aplicar la migración <b>0025</b>: mientras tanto rigen los valores de siempre (aviso a los 5 min, sin margen de gracia) y estos ajustes no se pueden guardar.</p>}
              <form action={saveTimeSettingsAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4">
                <div className="grid gap-4 sm:col-span-4 lg:grid-cols-2"><TimeRulesFields warningMinutes={timeSettings.warningMinutes} graceMinutes={timeSettings.graceMinutes} /></div>
                <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" className="size-5" name="soundEnabled" defaultChecked={timeSettings.soundEnabled} /> Sonido de alerta en recepción</label>
                <Button disabled={!settingsOk} className="h-11" data-testid="time-settings-save">Guardar</Button>
                <p className="text-xs text-muted-foreground sm:col-span-4">Los cambios rigen de inmediato para el panel en vivo, el dashboard, las alertas y el cobro de todos los niños dentro. Los tickets ya emitidos conservan las condiciones con las que se entregaron; los nuevos usan estos valores.</p>
              </form>
            </section>
            <section className="space-y-2">
              <h3 className="font-semibold">Paquetes de cuponera</h3>
              <form action={createPackageAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4">
                <Field label="Nombre"><Input name="name" placeholder="ej. 300 min" required /></Field>
                <Field label="Minutos"><Input name="minutes" type="number" min="1" required /></Field>
                <Field label="Precio S/"><Input name="price" inputMode="decimal" required /></Field>
                <Button>Crear paquete</Button>
              </form>
              <ul className="text-sm text-muted-foreground">{packages.map((p) => <li key={p.id}>{p.name}: {p.minutes} min · {formatSoles(p.priceCents)}</li>)}</ul>
            </section>
          </div>
        </details>
      ) : (
        <ul className="text-sm text-muted-foreground" aria-label="Tarifas">{rates.map((r) => <li key={r.id}>{r.name}: {r.minutes} min · S/ {(r.priceCents / 100).toFixed(2)} · extra S/ {(r.extraMinuteCents / 100).toFixed(2)}/min</li>)}</ul>
      )}
    </div>
  );
}
