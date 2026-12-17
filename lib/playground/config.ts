import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { DEFAULT_OVERAGE_RULE, type OverageRule } from "./overage";
import { DEFAULT_CAPACITY_SETTINGS, parseHours, type CapacitySettings, type RuleLike, type ZoneLike } from "./capacity-pure";
import type { PaperMm } from "./ticket-pure";

/**
 * Configuración de la ludoteca de la V2-1 (migración 0026): reglas de tiempo adicional, ticket, zonas y capacidad por horario.
 * Todo vive en tablas nuevas: mientras no existan —o el establecimiento no haya configurado nada— rige el comportamiento de siempre.
 */
export const ludotecaV2Ready = (q?: unknown) => tableExists("PlayZone", q as never);

type Q = typeof db;   // la transacción comparte la forma del cliente para estos modelos

export async function getOverageRule(tenantId: string, q: Q = db): Promise<OverageRule> {
  if (!(await tableExists("PlaygroundOverageRule", q as never))) return DEFAULT_OVERAGE_RULE;
  const r = await q.playgroundOverageRule.findFirst({ where: { tenantId } });
  return r ? { mode: r.mode as OverageRule["mode"], blockMinutes: r.blockMinutes, blockPriceCents: r.blockPriceCents, rounding: r.rounding as OverageRule["rounding"] } : DEFAULT_OVERAGE_RULE;
}

export async function saveOverageRule(tenantId: string, userId: string, rule: OverageRule): Promise<void> {
  if (!(await ludotecaV2Ready())) throw new Error("MIGRATION_PENDING");
  const data = { mode: rule.mode, blockMinutes: rule.blockMinutes, blockPriceCents: rule.blockPriceCents, rounding: rule.rounding, updatedById: userId };
  await db.playgroundOverageRule.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
}

export type TicketSettings = { paperMm: PaperMm; autoOpen: boolean; showTerms: boolean; showQr: boolean; footerMessage: string | null; configured: boolean };
export const DEFAULT_TICKET_SETTINGS: TicketSettings = { paperMm: 80, autoOpen: false, showTerms: true, showQr: true, footerMessage: null, configured: false };

export async function getTicketSettings(tenantId: string, q: Q = db): Promise<TicketSettings> {
  if (!(await tableExists("PlaygroundTicketSettings", q as never))) return DEFAULT_TICKET_SETTINGS;
  const s = await q.playgroundTicketSettings.findFirst({ where: { tenantId } });
  return s ? { paperMm: s.paperMm === 58 ? 58 : 80, autoOpen: s.autoOpen, showTerms: s.showTerms, showQr: s.showQr, footerMessage: s.footerMessage, configured: true } : DEFAULT_TICKET_SETTINGS;
}

export async function saveTicketSettings(tenantId: string, userId: string, s: Omit<TicketSettings, "configured">): Promise<void> {
  if (!(await ludotecaV2Ready())) throw new Error("MIGRATION_PENDING");
  const data = { paperMm: s.paperMm, autoOpen: s.autoOpen, showTerms: s.showTerms, showQr: s.showQr, footerMessage: s.footerMessage, updatedById: userId };
  await db.playgroundTicketSettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
}

export type CapacityConfig = { ready: boolean; settings: CapacitySettings; zones: (ZoneLike & { kind: string; isActive: boolean; sortOrder: number })[]; rules: (RuleLike & { id: string; label: string })[] };

export async function getCapacityConfig(tenantId: string, q: Q = db, opts: { includeInactive?: boolean } = {}): Promise<CapacityConfig> {
  if (!(await tableExists("PlayZone", q as never))) return { ready: false, settings: DEFAULT_CAPACITY_SETTINGS, zones: [], rules: [] };
  const [s, zones, rules] = await Promise.all([
    q.playCapacitySettings.findFirst({ where: { tenantId } }),
    q.playZone.findMany({ where: { tenantId, ...(opts.includeInactive ? {} : { isActive: true }) }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    q.playCapacityRule.findMany({ where: { tenantId, ...(opts.includeInactive ? {} : { isActive: true }) }, orderBy: { createdAt: "asc" } }),
  ]);
  return {
    ready: true,
    settings: s ? { mode: s.mode as CapacitySettings["mode"], ageMode: s.ageMode as CapacitySettings["ageMode"], alertPercent: s.alertPercent, hours: parseHours(s.hours) } : DEFAULT_CAPACITY_SETTINGS,
    zones: zones.map((z) => ({ id: z.id, name: z.name, capacity: z.capacity, minAgeMonths: z.minAgeMonths, maxAgeMonths: z.maxAgeMonths, kind: z.kind, isActive: z.isActive, sortOrder: z.sortOrder })),
    rules: rules.map((r) => ({ id: r.id, label: r.label, zoneId: r.zoneId, weekdayMask: r.weekdayMask, startMinute: r.startMinute, endMinute: r.endMinute, capacity: r.capacity, isActive: r.isActive })),
  };
}

export async function saveCapacitySettings(tenantId: string, userId: string, s: Omit<CapacitySettings, "hours">, hoursJson: string | null): Promise<void> {
  if (!(await ludotecaV2Ready())) throw new Error("MIGRATION_PENDING");
  const data = { mode: s.mode, ageMode: s.ageMode, alertPercent: s.alertPercent, hours: hoursJson, updatedById: userId };
  await db.playCapacitySettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
}
