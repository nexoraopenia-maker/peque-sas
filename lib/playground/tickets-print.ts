import "server-only";
import { audit } from "@/lib/audit";
import { recordPrint } from "./tickets";

/** Cuenta una impresión o descarga y audita las reimpresiones (la primera salida es el original). Devuelve el número de reimpresión (0 = original). */
export async function registerPrintCount(tenantId: string, userId: string, sessionId: string): Promise<number> {
  const before = await recordPrint(tenantId, userId, sessionId);
  if (before > 0) await audit({ tenantId, actorId: userId, action: "playground.ticket.reprint", entity: "PlaygroundSession", entityId: sessionId, metadata: { reprint: before } });
  return before;
}
