import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { hasPermission } from "@/lib/rbac/permissions";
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
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export default async function PlaygroundPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("PLAYGROUND");
  const { user, tenantId } = await requirePermission("playground:use");
  const { e, ok } = await searchParams;
  const tdb = tenantDb(tenantId);
  const [timeSettings, settingsOk, capacity] = await Promise.all([getTimeSettings(tenantId), settingsReady(), getCapacityConfig(tenantId)]);
  const [rates, packages] = await Promise.all([
    tdb.playgroundRate.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }),
    tdb.prepaidPackage.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }),
  ]);
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Ludoteca</h1>
        <span className="flex gap-4">{hasPermission(user.role, "settings:limited") && <Link href="/playground/settings" className="underline" data-testid="v2-settings-link">Ajustes de capacidad, ticket y tiempo adicional</Link>}<Link href="/playground/live" className="underline">Ver en vivo →</Link></span>
      </div>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      <section className="space-y-2">
        <h2 className="font-semibold">Registrar ingreso</h2>
        <QuickCheckIn zones={capacity.zones.map((z) => ({ id: z.id, label: z.name }))} autoFocus canManageRates={hasPermission(user.role, "settings:limited")} rates={rates.map((r) => ({ id: r.id, minutes: r.minutes, priceCents: r.priceCents, label: `${r.name} · ${formatSoles(r.priceCents)}` }))} />
      </section>
      {hasPermission(user.role, "settings:limited") && <section className="space-y-2"><h2 className="font-semibold">Tarifas</h2><RateForm /></section>}
      {hasPermission(user.role, "settings:limited") && (
        <section className="space-y-2" data-testid="time-settings">
          <h2 className="font-semibold">Alertas y tolerancia de tiempo</h2>
          {!settingsOk && <p className="text-sm text-warning-fg">Falta aplicar la migración <b>0025</b>: mientras tanto rigen los valores de siempre (aviso a los 5 min, sin margen de gracia) y estos ajustes no se pueden guardar.</p>}
          <form action={saveTimeSettingsAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4">
            <Field label="Avisar cuando falten (min)"><Input name="warningMinutes" type="number" min="1" max="60" required defaultValue={timeSettings.warningMinutes} /></Field>
            <Field label="Margen de gracia (min)"><Input name="graceMinutes" type="number" min="0" max="60" required defaultValue={timeSettings.graceMinutes} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="soundEnabled" defaultChecked={timeSettings.soundEnabled} /> Sonido de alerta en recepción</label>
            <Button disabled={!settingsOk}>Guardar</Button>
            <p className="text-xs text-muted-foreground sm:col-span-4">El margen de gracia son los minutos pasados del tiempo contratado que NO se cobran como excedente; después se cobra solo lo que supere el margen (sin saltos). Con 0 se cobra cada minuto iniciado, como siempre.</p>
          </form>
        </section>
      )}
      <ul className="text-sm text-muted-foreground">
        {rates.map((r) => <li key={r.id}>{r.name}: {r.minutes} min · S/ {(r.priceCents / 100).toFixed(2)} · extra S/ {(r.extraMinuteCents / 100).toFixed(2)}/min</li>)}
      </ul>
      {hasPermission(user.role, "settings:limited") && (
        <section className="space-y-2">
          <h2 className="font-semibold">Paquetes de cuponera</h2>
          <form action={createPackageAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-4">
            <Field label="Nombre"><Input name="name" placeholder="ej. 300 min" required /></Field>
            <Field label="Minutos"><Input name="minutes" type="number" min="1" required /></Field>
            <Field label="Precio S/"><Input name="price" inputMode="decimal" required /></Field>
            <Button>Crear paquete</Button>
          </form>
          <ul className="text-sm text-muted-foreground">{packages.map((p) => <li key={p.id}>{p.name}: {p.minutes} min · {formatSoles(p.priceCents)}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
