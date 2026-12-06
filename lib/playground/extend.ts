import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { BillingError } from "@/lib/billing/errors";
import { retryBusy, type Tx } from "@/lib/billing/service";
import { audit } from "@/lib/audit";
import { tableExists } from "@/lib/db/schema";
import { applyExtension, validateExtension } from "./extend-pure";

/**
 * Amplía el tiempo de una sesión ABIERTA con una tarifa activa del establecimiento (p. ej. «+30 min» al precio de esa tarifa).
 * Una sola transacción: registra la ampliación (único tenantId+idempotencyKey: un doble clic no cobra dos veces) y suma minutos y precio a la sesión
 * con una sentencia condicionada a que siga abierta. El cobro de salida ya usa contractedMinutes/basePriceCents, así que se recalcula solo.
 */
export async function extendSession(i: { tenantId: string; userId: string; sessionId: string; rateId: string; idempotencyKey: string }): Promise<{ duplicate: boolean; contractedMinutes: number; basePriceCents: number; minutes: number; priceCents: number }> {
  if (!/^[\w-]{8,64}$/.test(i.idempotencyKey)) throw new BillingError("Solicitud inválida");
  if (!(await tableExists("PlaygroundExtension"))) throw new BillingError("Ampliar el tiempo aún no está disponible: falta aplicar la migración 0018 en la base de datos");
  const run = () => retryBusy(() => db.$transaction(async (tx: Tx) => {
    const session = await tx.playgroundSession.findFirst({ where: { id: i.sessionId, tenantId: i.tenantId, status: "OPEN" } });
    if (!session) throw new BillingError("La sesión no está abierta");
    const rate = await tx.playgroundRate.findFirst({ where: { id: i.rateId, tenantId: i.tenantId, isActive: true } });
    if (!rate) throw new BillingError("Tarifa no válida");
    const ext = { minutes: rate.minutes, priceCents: rate.priceCents };
    const err = validateExtension(session, ext);
    if (err) throw new BillingError(err);
    const prior = await tx.playgroundExtension.findFirst({ where: { tenantId: i.tenantId, idempotencyKey: i.idempotencyKey } });
    if (prior) {
      if (prior.sessionId !== session.id) throw new BillingError("Solicitud inválida");
      return { duplicate: true, ...session, ...ext };
    }
    await tx.playgroundExtension.create({ data: { id: randomUUID(), tenantId: i.tenantId, sessionId: session.id, rateId: rate.id, minutes: ext.minutes, priceCents: ext.priceCents, idempotencyKey: i.idempotencyKey, createdById: i.userId } });
    const next = applyExtension(session, ext);
    // Condicionada: solo si sigue abierta y el tiempo no cambió desde la lectura (dos ampliaciones simultáneas no se pisan)
    const r = await tx.playgroundSession.updateMany({ where: { id: session.id, tenantId: i.tenantId, status: "OPEN", contractedMinutes: session.contractedMinutes, basePriceCents: session.basePriceCents }, data: next });
    if (r.count !== 1) throw new BillingError("La sesión cambió mientras se ampliaba. Inténtalo de nuevo.");
    return { duplicate: false, ...next, ...ext };
  }, { maxWait: 10_000, timeout: 30_000 }));
  let out;
  try { out = await run(); }
  catch (e) {
    // Dos envíos simultáneos con la misma clave: el segundo choca con el índice único. Se reintenta una vez: ahora verá la ampliación y responderá «duplicada».
    if (/UNIQUE|constraint/i.test(e instanceof Error ? e.message : "")) out = await run();
    else throw e;
  }
  if (!out.duplicate) await audit({ tenantId: i.tenantId, actorId: i.userId, action: "playground.extend", entity: "PlaygroundSession", entityId: i.sessionId, metadata: { minutes: out.minutes, priceCents: out.priceCents } });
  return { duplicate: out.duplicate, contractedMinutes: out.contractedMinutes, basePriceCents: out.basePriceCents, minutes: out.minutes, priceCents: out.priceCents };
}
