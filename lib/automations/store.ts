import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { paramsOf, type Params, type RuleKey } from "./rules";

/**
 * Acceso a datos de las automatizaciones, tolerante a que la migración 0021 aún no esté aplicada: sin las tablas no hay reglas encendidas,
 * así que nada se ejecuta y nada se rompe (las pantallas muestran un aviso). Todas las consultas llevan el tenantId.
 */
export const automationsReady = async () => (await tableExists("AutomationRule")) && (await tableExists("AutomationRun"));

/** ¿Existe en la base lo que la regla necesita? (las reglas de la Fase 6a requieren la migración 0022, que también reconstruye AutomationRule con sus claves) */
export async function ruleSchemaReady(def: { needsMigration?: string }): Promise<boolean> {
  if (!(await automationsReady())) return false;
  return def.needsMigration ? tableExists("PickupEvent") : true;
}

export type RuleRow = { key: RuleKey; enabled: boolean; templateName: string | null; params: Params; lastRunAt: Date | null; lastSummary: string | null };

export async function loadRules(tenantId: string): Promise<Map<RuleKey, RuleRow>> {
  const out = new Map<RuleKey, RuleRow>();
  if (!(await automationsReady())) return out;
  const rows = await db.automationRule.findMany({ where: { tenantId } });
  for (const r of rows) out.set(r.ruleKey as RuleKey, { key: r.ruleKey as RuleKey, enabled: r.enabled, templateName: r.templateName, params: paramsOf(r.ruleKey as RuleKey, r.params), lastRunAt: r.lastRunAt, lastSummary: r.lastSummary });
  return out;
}

export async function loadRule(tenantId: string, key: RuleKey): Promise<RuleRow | null> {
  if (!(await automationsReady())) return null;
  const r = await db.automationRule.findFirst({ where: { tenantId, ruleKey: key } });
  return r ? { key, enabled: r.enabled, templateName: r.templateName, params: paramsOf(key, r.params), lastRunAt: r.lastRunAt, lastSummary: r.lastSummary } : null;
}

export async function saveRule(tenantId: string, userId: string, key: RuleKey, v: { enabled: boolean; templateName: string | null; params: Params }) {
  await db.automationRule.upsert({
    where: { tenantId_ruleKey: { tenantId, ruleKey: key } },
    create: { tenantId, ruleKey: key, enabled: v.enabled, templateName: v.templateName, params: v.params, updatedById: userId },
    update: { enabled: v.enabled, templateName: v.templateName, params: v.params, updatedById: userId },
  });
}

export async function recordRun(tenantId: string, key: RuleKey, summary: string) {
  await db.automationRule.updateMany({ where: { tenantId, ruleKey: key }, data: { lastRunAt: new Date(), lastSummary: summary.slice(0, 300) } });
}

const isUnique = (e: unknown) => /UNIQUE|constraint/i.test(e instanceof Error ? e.message : "");
/** Un reclamo que quedó a medias (la función murió entre reclamar y enviar) se puede retomar pasado este tiempo. */
export const STALE_CLAIM_MS = 30 * 60_000;

/** Reclama un aviso ANTES de enviarlo. false = ya se envió o lo está enviando otra ejecución (no duplicar). */
export async function claim(tenantId: string, ruleKey: RuleKey, targetKey: string, now = new Date()): Promise<boolean> {
  try {
    await db.automationRun.create({ data: { tenantId, ruleKey, targetKey } });
    return true;
  } catch (e) {
    if (!isUnique(e)) throw e;
    const r = await db.automationRun.updateMany({ where: { tenantId, ruleKey, targetKey, status: "CLAIMED", createdAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } }, data: { createdAt: now } });
    return r.count === 1;
  }
}
export const markSent = (tenantId: string, ruleKey: RuleKey, targetKey: string) => db.automationRun.updateMany({ where: { tenantId, ruleKey, targetKey }, data: { status: "SENT" } });
/** Si el envío falló se libera el reclamo para poder reintentar (como los recordatorios de reservas). */
export const release = (tenantId: string, ruleKey: RuleKey, targetKey: string) => db.automationRun.deleteMany({ where: { tenantId, ruleKey, targetKey, status: "CLAIMED" } });

/** Depuración: la idempotencia solo hace falta dentro de la ventana de cada regla; se conservan 60 días. */
export async function purgeOldRuns(now = new Date()) {
  return db.automationRun.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 60 * 86_400_000) } } });
}

/** Avisos enviados por regla en los últimos 7 días (para la pantalla de configuración). */
export async function sentLast7Days(tenantId: string, now = new Date()): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!(await automationsReady())) return out;
  const rows = await db.automationRun.groupBy({ by: ["ruleKey"], where: { tenantId, status: "SENT", createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, _count: { _all: true } });
  for (const r of rows) out.set(r.ruleKey, r._count._all);
  return out;
}
