import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";

/**
 * Lectura de las ampliaciones de tiempo (migración 0018) tolerante a que la tabla aún no exista: sin ella no hay ampliaciones y el cobro funciona
 * como siempre. Es el camino del COBRO y de la pantalla en vivo de TODOS los clientes: nunca debe romperse por una migración pendiente.
 */
type Reader = { playgroundExtension: { findMany: (a: { where: object; select: { sessionId?: true; minutes: true } }) => Promise<{ sessionId?: string; minutes: number }[]> } };

export async function extendedMinutesFor(tenantId: string, sessionId: string, q: Reader = db as unknown as Reader): Promise<number> {
  if (!(await tableExists("PlaygroundExtension", q as never))) return 0;
  return (await q.playgroundExtension.findMany({ where: { tenantId, sessionId }, select: { minutes: true } })).reduce((n, x) => n + x.minutes, 0);
}

/** Minutos ampliados por sesión de las sesiones ABIERTAS de un establecimiento (pantalla en vivo). */
export async function extendedMinutesOpenSessions(tenantId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!(await tableExists("PlaygroundExtension"))) return out;
  const rows = await db.playgroundExtension.findMany({ where: { tenantId, session: { status: "OPEN" } }, select: { sessionId: true, minutes: true } });
  for (const x of rows) out.set(x.sessionId, (out.get(x.sessionId) ?? 0) + x.minutes);
  return out;
}
