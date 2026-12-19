import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { DEFAULT_TIME_RULES, type TimeRules } from "./time";

/**
 * Ajustes de tiempo de la ludoteca por establecimiento (ventana de aviso, margen de gracia, sonido). Viven en una tabla nueva (migración 0025):
 * mientras no exista —o el establecimiento no haya configurado nada— se usan los valores de siempre (aviso 5 min, sin gracia, con sonido).
 */
export type TimeSettings = TimeRules & { soundEnabled: boolean; configured: boolean };
/** Tolerancia por defecto de la ludoteca: 5 min sin costo después del tiempo contratado (decisión del propietario, V2-16). Cada establecimiento la cambia en Ludoteca → Alertas y tolerancia; 0 = sin tolerancia. */
export const DEFAULT_GRACE_MINUTES = 5;
export const DEFAULT_TIME_SETTINGS: TimeSettings = { ...DEFAULT_TIME_RULES, graceMinutes: DEFAULT_GRACE_MINUTES, soundEnabled: true, configured: false };
export const settingsReady = () => tableExists("PlaygroundSettings");

type Reader = Pick<typeof db, "playgroundSettings" | "$queryRaw">;

/** `q` = cliente de la transacción en curso (dentro de una transacción hay que usarlo: el global esperaría la conexión ocupada). */
export async function getTimeSettings(tenantId: string, q: Reader = db): Promise<TimeSettings> {
  if (!(await tableExists("PlaygroundSettings", q as never))) return DEFAULT_TIME_SETTINGS;
  const s = await q.playgroundSettings.findFirst({ where: { tenantId } });
  return s ? { warningMinutes: s.warningMinutes, graceMinutes: s.graceMinutes, soundEnabled: s.soundEnabled, configured: true } : DEFAULT_TIME_SETTINGS;
}

export async function saveTimeSettings(tenantId: string, userId: string, rules: TimeRules, soundEnabled: boolean): Promise<void> {
  if (!(await settingsReady())) throw new Error("MIGRATION_PENDING");
  await db.playgroundSettings.upsert({
    where: { tenantId },
    create: { tenantId, warningMinutes: rules.warningMinutes, graceMinutes: rules.graceMinutes, soundEnabled, updatedById: userId },
    update: { warningMinutes: rules.warningMinutes, graceMinutes: rules.graceMinutes, soundEnabled, updatedById: userId },
  });
}
