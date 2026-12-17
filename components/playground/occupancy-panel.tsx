import Link from "next/link";
import type { OccupancyData, OccupancyView } from "@/lib/playground/occupancy";
import { formatAge } from "@/lib/playground/capacity-pure";

const BAR: Record<OccupancyView["level"], string> = { OK: "bg-success", HIGH: "bg-warning", FULL: "bg-danger" };
const TXT: Record<OccupancyView["level"], string> = { OK: "text-success-fg", HIGH: "text-warning-fg", FULL: "text-danger-fg" };
const LEVEL: Record<OccupancyView["level"], string> = { OK: "Con espacio", HIGH: "Casi lleno", FULL: "Lleno" };

function Meter({ label, v, small = false, testid }: { label: string; v: OccupancyView; small?: boolean; testid: string }) {
  return (
    <div className="space-y-1" data-testid={testid} data-level={v.level}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className={small ? "text-sm font-medium" : "font-semibold"}>{label}</span>
        <span className={`text-sm font-medium ${TXT[v.level]}`}>{v.present} de {v.capacity} · {v.percent} % · {LEVEL[v.level]}</span>
      </div>
      <div role="progressbar" aria-label={`Ocupación: ${label}`} aria-valuemin={0} aria-valuemax={v.capacity} aria-valuenow={Math.min(v.present, v.capacity)} className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={`h-full ${BAR[v.level]}`} style={{ width: `${Math.min(100, v.percent)}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{v.over > 0 ? `${v.over} por encima del aforo` : `${v.available} ${v.available === 1 ? "espacio disponible" : "espacios disponibles"}`}</p>
    </div>
  );
}

/** Capacidad total, niños dentro, espacios disponibles, porcentaje, zonas, próximos ingresos por reserva y alertas de capacidad. */
export function OccupancyPanel({ data }: { data: OccupancyData }) {
  const g = data.general;
  return (
    <div className="space-y-4" data-testid="occupancy-panel">
      <Meter label="Ludoteca" v={g} testid="occupancy-general" />
      {g.capacity !== g.baseCapacity && <p className="text-xs text-muted-foreground">Capacidad por horario en este momento: {g.capacity} (base {g.baseCapacity}).</p>}
      {data.zones.length > 0 && (
        <div className="space-y-3 border-t border-border pt-3">
          {data.zones.map((z) => <Meter key={z.id} small testid={`occupancy-zone`} label={`${z.name}${z.minAgeMonths !== null || z.maxAgeMonths !== null ? ` (${z.minAgeMonths !== null ? formatAge(z.minAgeMonths) : "0"}–${z.maxAgeMonths !== null ? formatAge(z.maxAgeMonths) : "sin tope"})` : ""}`} v={z.view} />)}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
        <div><dt className="text-muted-foreground">Próximos ingresos (2 h)</dt><dd className="text-lg font-semibold" data-testid="occupancy-upcoming">{data.upcoming.attendees} {data.upcoming.attendees === 1 ? "niño" : "niños"}</dd><dd className="text-xs text-muted-foreground">{data.upcoming.reservations} {data.upcoming.reservations === 1 ? "reserva" : "reservas"}</dd></div>
        <div><dt className="text-muted-foreground">Reservas confirmadas hoy</dt><dd className="text-lg font-semibold">{data.confirmedToday}</dd><dd className="text-xs"><Link href="/reservations" className="underline">Ver agenda</Link></dd></div>
      </dl>
      {data.alerts.length > 0 && (
        <ul className="space-y-1" aria-label="Alertas de capacidad" data-testid="occupancy-alerts">
          {data.alerts.map((a) => <li key={a} className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-fg">⚠ {a}</li>)}
        </ul>
      )}
    </div>
  );
}
