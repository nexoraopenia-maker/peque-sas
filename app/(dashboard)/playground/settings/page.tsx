import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { getCapacityConfig, getOverageRule, getTicketSettings, ludotecaV2Ready } from "@/lib/playground/config";
import { MODE_LABEL, ROUNDING_LABEL } from "@/lib/playground/overage";
import { WEEKDAYS, formatAge } from "@/lib/playground/capacity-pure";
import {
  createCapacityRuleAction, createZoneAction, saveCapacitySettingsAction, saveOverageRuleAction, saveTicketSettingsAction, setCapacityRuleActiveAction, setZoneActiveAction, updateZoneAction,
} from "@/actions/playground-v2";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatTicketTime } from "@/lib/playground/ticket-pure";

export const dynamic = "force-dynamic";

const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const daysLabel = (mask: number) => WEEKDAYS.filter((_, i) => mask & (1 << i)).map((d) => d.slice(0, 3)).join(", ");

export default async function PlaygroundSettingsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("PLAYGROUND");
  const { tenantId } = await requirePermission("settings:limited");
  const { e, ok } = await searchParams;
  const ready = await ludotecaV2Ready();
  const [rule, ticket, cap, tenant] = await Promise.all([getOverageRule(tenantId), getTicketSettings(tenantId), getCapacityConfig(tenantId, undefined, { includeInactive: true }), db.tenant.findFirstOrThrow({ where: { id: tenantId }, select: { playgroundCapacity: true } })]);
  const exceptions = ready ? await db.playCapacityException.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 15 }) : [];
  const who = new Map((await db.user.findMany({ where: { id: { in: [...new Set(exceptions.map((x) => x.authorizedById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const zoneName = new Map(cap.zones.map((z) => [z.id, z.name]));

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Ajustes de la ludoteca</h1>
        <Link href="/playground" className="underline">← Ludoteca</Link>
      </div>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      {!ready && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg" data-testid="v2-migration-warning">Falta aplicar la migración <b>0026</b>: mientras tanto rigen los valores de siempre (cobro por minuto, aforo general único, sin ticket) y estos ajustes no se pueden guardar.</p>}
      <p className="text-sm text-muted-foreground">La ventana de aviso, el margen de gracia y el sonido se configuran en <Link href="/playground" className="underline">Ludoteca → Alertas y tolerancia de tiempo</Link>.</p>

      <section className="space-y-3" data-testid="overage-settings">
        <h2 className="text-lg font-semibold">Tiempo adicional</h2>
        <p className="text-sm text-muted-foreground">Cómo se cobra el tiempo que pasa del contratado, después del margen de gracia. Estas condiciones se imprimen en cada ticket. Si eliges «por minuto», se usa la tarifa por minuto extra de cada plan.</p>
        <form action={saveOverageRuleAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
          <Field label="Modalidad de cobro"><Select name="mode" defaultValue={rule.mode}>{(Object.keys(MODE_LABEL) as (keyof typeof MODE_LABEL)[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</Select></Field>
          <Field label="Redondeo"><Select name="rounding" defaultValue={rule.rounding}>{(Object.keys(ROUNDING_LABEL) as (keyof typeof ROUNDING_LABEL)[]).map((m) => <option key={m} value={m}>{ROUNDING_LABEL[m]}</option>)}</Select></Field>
          <Field label="Minutos por bloque (solo por bloque)"><Input name="blockMinutes" type="number" min="1" max="240" required defaultValue={rule.blockMinutes} /></Field>
          <Field label="Precio del bloque (S/, solo por bloque)" hint="Vacío = minutos del bloque × tarifa por minuto del plan."><Input name="blockPrice" inputMode="decimal" defaultValue={rule.blockPriceCents === null ? "" : (rule.blockPriceCents / 100).toFixed(2)} /></Field>
          <div className="sm:col-span-2"><Button disabled={!ready}>Guardar reglas del tiempo adicional</Button></div>
        </form>
      </section>

      <section className="space-y-3" data-testid="ticket-settings">
        <h2 className="text-lg font-semibold">Ticket de ingreso</h2>
        <form action={saveTicketSettingsAction} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
          <Field label="Ancho del papel térmico"><Select name="paperMm" defaultValue={String(ticket.paperMm)}><option value="80">80 mm</option><option value="58">58 mm</option></Select></Field>
          <Field label="Mensaje del ticket" hint="Hasta 240 caracteres. Ej.: ¡Gracias por visitarnos!"><Input name="footerMessage" maxLength={240} defaultValue={ticket.footerMessage ?? ""} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="autoOpen" defaultChecked={ticket.autoOpen} /> Abrir el ticket al registrar el ingreso</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="showTerms" defaultChecked={ticket.showTerms} /> Mostrar tolerancia y condiciones del tiempo adicional</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="showQr" defaultChecked={ticket.showQr} /> Incluir código QR</label>
          <div className="sm:col-span-2"><Button disabled={!ready}>Guardar ajustes del ticket</Button></div>
        </form>
      </section>

      <section className="space-y-3" data-testid="capacity-settings">
        <h2 className="text-lg font-semibold">Capacidad y horario de atención</h2>
        <p className="text-sm text-muted-foreground">Aforo general base: <b>{tenant.playgroundCapacity}</b> niños. Cada zona tiene su propia capacidad, además del aforo general.</p>
        <form action={saveCapacitySettingsAction} className="space-y-4 rounded-lg border border-border p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Cuando se llena el aforo"><Select name="mode" defaultValue={cap.settings.mode}><option value="STRICT">Impedir el ingreso (solo una excepción autorizada)</option><option value="WARN">Advertir y permitir</option></Select></Field>
            <Field label="Control de edad por zona"><Select name="ageMode" defaultValue={cap.settings.ageMode}><option value="WARN">Advertir</option><option value="STRICT">Impedir</option><option value="OFF">No controlar</option></Select></Field>
            <Field label="Alertar desde (% de ocupación)"><Input name="alertPercent" type="number" min="1" max="100" required defaultValue={cap.settings.alertPercent} /></Field>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Horario de atención (opcional)</legend>
            <p className="text-xs text-muted-foreground">Deja todo vacío si no quieres restringir el horario. Hasta dos tramos por día; un día sin tramos queda cerrado.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {WEEKDAYS.map((d, i) => (
                <div key={d} className="flex flex-wrap items-end gap-2 rounded-md border border-border p-2">
                  <span className="w-24 text-sm font-medium">{d}</span>
                  {[1, 2].map((n) => {
                    const t = cap.settings.hours?.[String(i)]?.[n - 1];
                    return (
                      <span key={n} className="flex items-center gap-1 text-xs">
                        <label className="flex items-center gap-1"><span>{d} tramo {n} desde</span><Input type="time" name={`open_${i}_${n}`} defaultValue={t?.[0] ?? ""} className="h-8 w-28" /></label>
                        <label className="flex items-center gap-1"><span>hasta</span><Input type="time" name={`close_${i}_${n}`} aria-label={`${d} tramo ${n} hasta`} defaultValue={t?.[1] ?? ""} className="h-8 w-28" /></label>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          </fieldset>
          <Button disabled={!ready}>Guardar capacidad y horario</Button>
        </form>
      </section>

      <section className="space-y-3" data-testid="zones">
        <h2 className="text-lg font-semibold">Zonas y actividades</h2>
        <ul className="space-y-2">
          {cap.zones.map((z) => (
            <li key={z.id} className={`rounded-lg border border-border p-3 ${z.isActive ? "" : "opacity-60"}`} data-testid="zone-row">
              <form action={updateZoneAction} className="grid gap-2 sm:grid-cols-6">
                <input type="hidden" name="id" value={z.id} />
                <Field label="Nombre"><Input name="name" required maxLength={60} defaultValue={z.name} /></Field>
                <Field label="Tipo"><Select name="kind" defaultValue={z.kind}><option value="AREA">Área de juego</option><option value="ACTIVITY">Actividad</option></Select></Field>
                <Field label="Capacidad"><Input name="capacity" type="number" min="0" max="1000" required defaultValue={z.capacity} /></Field>
                <Field label="Edad mínima (meses)"><Input name="minAgeMonths" type="number" min="0" max="240" defaultValue={z.minAgeMonths ?? ""} /></Field>
                <Field label="Edad máxima (meses)"><Input name="maxAgeMonths" type="number" min="0" max="240" defaultValue={z.maxAgeMonths ?? ""} /></Field>
                <div className="flex items-end gap-2"><Button size="sm" variant="outline">Guardar</Button></div>
              </form>
              <form action={setZoneActiveAction} className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                <input type="hidden" name="id" value={z.id} /><input type="hidden" name="active" value={z.isActive ? "0" : "1"} />
                <span>{z.isActive ? "Activa" : "Desactivada"}{z.minAgeMonths !== null || z.maxAgeMonths !== null ? ` · ${z.minAgeMonths !== null ? formatAge(z.minAgeMonths) : "0"} a ${z.maxAgeMonths !== null ? formatAge(z.maxAgeMonths) : "sin tope"}` : ""}</span>
                <Button size="sm" variant="ghost" className="h-6 px-2 text-xs">{z.isActive ? "Desactivar" : "Activar"}</Button>
              </form>
            </li>
          ))}
          {cap.zones.length === 0 && <li className="text-sm text-muted-foreground">Aún no hay zonas: el control de capacidad usa solo el aforo general.</li>}
        </ul>
        <form action={createZoneAction} className="grid gap-2 rounded-lg border border-dashed border-border p-3 sm:grid-cols-6" data-testid="zone-create">
          <Field label="Nueva zona"><Input name="name" required maxLength={60} placeholder="ej. Zona bebés" /></Field>
          <Field label="Tipo"><Select name="kind" defaultValue="AREA"><option value="AREA">Área de juego</option><option value="ACTIVITY">Actividad</option></Select></Field>
          <Field label="Capacidad"><Input name="capacity" type="number" min="0" max="1000" required defaultValue="10" /></Field>
          <Field label="Edad mínima (meses)"><Input name="minAgeMonths" type="number" min="0" max="240" /></Field>
          <Field label="Edad máxima (meses)"><Input name="maxAgeMonths" type="number" min="0" max="240" /></Field>
          <div className="flex items-end"><Button size="sm" disabled={!ready}>Crear zona</Button></div>
        </form>
      </section>

      <section className="space-y-3" data-testid="capacity-rules">
        <h2 className="text-lg font-semibold">Capacidad por horario</h2>
        <p className="text-sm text-muted-foreground">Cambia el aforo (general o de una zona) en ciertos días y horas, p. ej. «Fin de semana: 60». Si varias reglas coinciden, rige la menor.</p>
        <ul className="space-y-1">
          {cap.rules.map((r) => (
            <li key={r.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm ${r.isActive ? "" : "opacity-60"}`} data-testid="rule-row">
              <span><b>{r.label}</b> · {r.zoneId ? `Zona «${zoneName.get(r.zoneId) ?? "?"}»` : "Aforo general"} · {daysLabel(r.weekdayMask)} · {hhmm(r.startMinute)}–{r.endMinute === 1440 ? "24:00" : hhmm(r.endMinute)} · capacidad {r.capacity}</span>
              <form action={setCapacityRuleActiveAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="active" value={r.isActive ? "0" : "1"} /><Button size="sm" variant="ghost" className="h-7 px-2 text-xs">{r.isActive ? "Desactivar" : "Activar"}</Button></form>
            </li>
          ))}
          {cap.rules.length === 0 && <li className="text-sm text-muted-foreground">Sin reglas por horario.</li>}
        </ul>
        <form action={createCapacityRuleAction} className="space-y-3 rounded-lg border border-dashed border-border p-3" data-testid="rule-create">
          <div className="grid gap-2 sm:grid-cols-4">
            <Field label="Nombre de la regla"><Input name="label" required maxLength={60} placeholder="ej. Fin de semana" /></Field>
            <Field label="Aplica a"><Select name="zoneId" defaultValue=""><option value="">Aforo general</option>{cap.zones.filter((z) => z.isActive).map((z) => <option key={z.id} value={z.id}>Zona: {z.name}</option>)}</Select></Field>
            <Field label="Desde"><Input name="start" type="time" required defaultValue="10:00" /></Field>
            <Field label="Hasta"><Input name="end" type="time" required defaultValue="22:00" /></Field>
            <Field label="Capacidad en ese horario"><Input name="capacity" type="number" min="0" max="1000" required defaultValue={tenant.playgroundCapacity} /></Field>
          </div>
          <fieldset className="flex flex-wrap gap-3 text-sm"><legend className="mb-1 text-sm font-medium">Días</legend>{WEEKDAYS.map((d, i) => <label key={d} className="flex items-center gap-1"><input type="checkbox" name="days" value={String(i)} /> {d}</label>)}</fieldset>
          <Button size="sm" disabled={!ready}>Crear regla</Button>
        </form>
      </section>

      <section className="space-y-3" data-testid="exceptions">
        <h2 className="text-lg font-semibold">Excepciones de capacidad recientes</h2>
        <p className="text-sm text-muted-foreground">Cada ingreso que superó un límite queda registrado con quién lo autorizó, el motivo y la ocupación de ese momento.</p>
        <ul className="space-y-1">
          {exceptions.map((x) => (
            <li key={x.id} className="rounded-md border border-border px-3 py-2 text-sm" data-testid="exception-row">
              <b>{formatTicketTime(x.createdAt)}</b> · {x.kind === "GENERAL_FULL" ? "Aforo general" : x.kind === "ZONE_FULL" ? `Zona ${x.zoneId ? `«${zoneName.get(x.zoneId) ?? "?"}»` : ""}` : x.kind === "AGE" ? "Edad" : "Fuera de horario"}{x.capacity > 0 ? ` (${x.occupancy}/${x.capacity})` : ""} · {who.get(x.authorizedById) ?? "—"} · {x.reason}
            </li>
          ))}
          {exceptions.length === 0 && <li className="text-sm text-muted-foreground">Sin excepciones registradas.</li>}
        </ul>
      </section>
    </div>
  );
}
