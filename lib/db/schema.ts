import "server-only";
import { db } from "@/lib/db";
import { EXPECTED_MIGRATIONS } from "./expected-migrations";
import { setLegacyModulesMode } from "@/lib/plans/modules";

/**
 * Compatibilidad con una base de datos que va POR DETRÁS del código (p. ej. se desplegó antes de aplicar las migraciones). Regla: el código nuevo
 * nunca debe romper la aplicación por una tabla o dato que aún no existe; degrada con un aviso visible y se activa solo al migrar (sin redeploy).
 *  - Lo que existe se recuerda para siempre; lo que NO existe se vuelve a comprobar cada 30 s (así, al migrar, el cambio se nota enseguida).
 *  - Si falla la propia comprobación (red), se asume que SÍ existe: la consulta real dará su error normal, no se oculta un fallo de conexión.
 */
const RECHECK_MS = 30_000;
const applied = { at: 0, names: new Set<string>() };
const present = new Set<string>();
const missingAt = new Map<string, number>();
/** Solo para pruebas: olvida lo recordado (en producción la comprobación se renueva sola cada 30 s). */
export function __resetSchemaCache() { present.clear(); missingAt.clear(); applied.at = 0; applied.names = new Set(); }

/** Cliente mínimo para consultar: el global o el de una transacción. DENTRO de una transacción hay que pasar el `tx`: una consulta por el cliente
 *  global espera la conexión que la propia transacción tiene ocupada y se queda bloqueada hasta el límite de tiempo. */
export type RawReader = { $queryRaw: <T>(q: TemplateStringsArray, ...v: unknown[]) => Promise<T> };

export async function tableExists(name: string, q: RawReader = db as unknown as RawReader): Promise<boolean> {
  if (present.has(name)) return true;
  const t = missingAt.get(name);
  if (t && Date.now() - t < RECHECK_MS) return false;
  try {
    const r = await q.$queryRaw<{ n: number | bigint }[]>`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${name}`;
    if (Number(r[0]?.n ?? 0) > 0) { present.add(name); missingAt.delete(name); return true; }
    missingAt.set(name, Date.now());
    return false;
  } catch { return true; }
}

export async function appliedMigrations(): Promise<Set<string>> {
  if (Date.now() - applied.at < RECHECK_MS && applied.names.size > 0) return applied.names;
  try {
    const rows = await db.$queryRaw<{ name: string }[]>`SELECT "name" FROM "_app_migrations"`;
    applied.names = new Set(rows.map((r) => r.name)); applied.at = Date.now();
  } catch { /* sin tabla de migraciones o sin conexión: se conserva lo último conocido */ }
  return applied.names;
}

export async function migrationApplied(name: string): Promise<boolean> {
  const names = await appliedMigrations();
  return names.size === 0 ? true : names.has(name);       // sin información no se asume atraso
}

export type SchemaStatus = { ok: boolean; pending: string[]; applied: number; expected: number };
/** ¿La base tiene todas las migraciones que el código espera? Nunca lanza. */
export async function schemaStatus(): Promise<SchemaStatus> {
  const names = await appliedMigrations();
  const pending = names.size === 0 ? [] : EXPECTED_MIGRATIONS.filter((m) => !names.has(m));
  return { ok: pending.length === 0, pending, applied: names.size, expected: EXPECTED_MIGRATIONS.length };
}

/**
 * Antes de la migración 0019 los módulos nuevos no existen en la base: el panel entero (reservas, inventario, gastos…) estaría bloqueado para los
 * clientes actuales. Mientras la 0019 no esté aplicada se les concede lo equivalente a lo que ya usaban (el mismo criterio de la migración).
 * Se refresca aquí y lo lee `moduleSet`, que es síncrono.
 */
export async function ensureSchemaFlags(): Promise<void> {
  setLegacyModulesMode(!(await migrationApplied("0019_modules")));
}
