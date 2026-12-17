import "server-only";
import { db } from "@/lib/db";
import { limaDate, limaMinutesOfDay } from "@/lib/utils/date";
import { getCapacityConfig } from "./config";
import { effectiveCapacity, limaMoment, occupancyView, toMinute } from "./capacity-pure";

export type OccupancyView = ReturnType<typeof occupancyView>;
export type OccupancyData = {
  general: OccupancyView & { baseCapacity: number };
  zones: { id: string; name: string; kind: string; view: OccupancyView; minAgeMonths: number | null; maxAgeMonths: number | null }[];
  /** reservas de ludoteca (pendientes y confirmadas) que empiezan en las próximas 2 horas */
  upcoming: { reservations: number; attendees: number; next: { id: string; startTime: string; contactName: string; attendees: number; status: string }[] };
  /** reservas confirmadas de ludoteca de hoy */
  confirmedToday: number;
  alerts: string[];
  mode: "STRICT" | "WARN";
};

const AHEAD_MIN = 120;

/** Ocupación en este momento: aforo general y por zona (con la capacidad vigente por horario), próximos ingresos por reserva y alertas. */
export async function getOccupancy(tenantId: string, now = new Date()): Promise<OccupancyData> {
  const at = limaMoment(now), today = limaDate(now);
  const [tenant, cfg, present, perZone, reservations] = await Promise.all([
    db.tenant.findFirstOrThrow({ where: { id: tenantId }, select: { playgroundCapacity: true } }),
    getCapacityConfig(tenantId),
    db.playgroundSession.count({ where: { tenantId, status: "OPEN" } }),
    cfgZoneCounts(tenantId),
    db.reservation.findMany({ where: { tenantId, serviceType: "LUDOTECA", date: today, status: { in: ["PENDING", "CONFIRMED"] } }, orderBy: { startTime: "asc" }, select: { id: true, startTime: true, endTime: true, contactName: true, attendees: true, status: true } }),
  ]);
  const alert = cfg.settings.alertPercent;
  const cap = effectiveCapacity(tenant.playgroundCapacity, cfg.rules, null, at);
  const general = { ...occupancyView(present, cap, alert), baseCapacity: tenant.playgroundCapacity };
  const zones = cfg.zones.map((z) => ({ id: z.id, name: z.name, kind: z.kind, minAgeMonths: z.minAgeMonths, maxAgeMonths: z.maxAgeMonths, view: occupancyView(perZone.get(z.id) ?? 0, effectiveCapacity(z.capacity, cfg.rules, z.id, at), alert) }));
  const upcoming = reservations.filter((r) => { const s = toMinute(r.startTime); return s !== null && s >= at.minute && s <= at.minute + AHEAD_MIN; });
  const alerts: string[] = [];
  if (general.level === "FULL") alerts.push(`Aforo general completo (${general.present} de ${general.capacity})`);
  else if (general.level === "HIGH") alerts.push(`Aforo general al ${general.percent} % (${general.present} de ${general.capacity})`);
  for (const z of zones) {
    if (z.view.level === "FULL") alerts.push(`Zona «${z.name}» completa (${z.view.present} de ${z.view.capacity})`);
    else if (z.view.level === "HIGH") alerts.push(`Zona «${z.name}» al ${z.view.percent} %`);
  }
  const arriving = upcoming.reduce((n, r) => n + r.attendees, 0);
  if (arriving > 0 && general.present + arriving > general.capacity) alerts.push(`Llegan ${arriving} niños por reserva en las próximas 2 h: se superaría el aforo (${general.present} + ${arriving} > ${general.capacity})`);
  void limaMinutesOfDay;
  return {
    general, zones, alerts, mode: cfg.settings.mode,
    upcoming: { reservations: upcoming.length, attendees: arriving, next: upcoming.slice(0, 3).map((r) => ({ id: r.id, startTime: r.startTime, contactName: r.contactName, attendees: r.attendees, status: r.status })) },
    confirmedToday: reservations.filter((r) => r.status === "CONFIRMED").length,
  };
}

async function cfgZoneCounts(tenantId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const rows = await db.$queryRaw<{ zoneId: string; n: number | bigint }[]>`SELECT z."zoneId" AS "zoneId", COUNT(*) AS n FROM "PlaySessionZone" z JOIN "PlaygroundSession" s ON s."id" = z."sessionId" AND s."tenantId" = z."tenantId" WHERE z."tenantId" = ${tenantId} AND s."status" = 'OPEN' GROUP BY z."zoneId"`;
    for (const r of rows) out.set(r.zoneId, Number(r.n));
  } catch { /* migración 0026 sin aplicar: no hay zonas */ }
  return out;
}

/** Nombre de la zona de cada sesión (solo las que tienen una); vacío si la migración 0026 aún no está aplicada. */
export async function sessionZoneNames(tenantId: string, sessionIds: string[]): Promise<Map<string, string>> {
  if (sessionIds.length === 0) return new Map();
  try {
    const rows = await db.playSessionZone.findMany({ where: { tenantId, sessionId: { in: sessionIds } }, select: { sessionId: true, zoneId: true } });
    const zones = await db.playZone.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.zoneId))] } }, select: { id: true, name: true } });
    const name = new Map(zones.map((z) => [z.id, z.name]));
    return new Map(rows.map((r) => [r.sessionId, name.get(r.zoneId) ?? ""]).filter(([, n]) => n) as [string, string][]);
  } catch { return new Map(); }
}
