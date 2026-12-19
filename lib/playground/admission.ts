import "server-only";
import { randomUUID } from "node:crypto";
import { transact } from "@/lib/billing/service";
import { getCapacityConfig } from "./config";
import { ageMonths, effectiveCapacity, evaluateAdmission, isOpen, limaMoment, type Issue } from "./capacity-pure";
import { issueTicketTx } from "./tickets";
import { tableExists } from "@/lib/db/schema";
import { sessionAccountTx } from "@/lib/accounts/tx";

export class AdmissionStop extends Error { constructor(public issue: Issue) { super(issue.message); } }

export type AdmissionInput = {
  tenantId: string; userId: string; childId: string; braceletCode: string; zoneId: string | null;
  rate: { id: string; name: string; minutes: number; priceCents: number; extraMinuteCents: number };
  /** quien ingresa puede autorizar excepciones (permiso `capacity:override`) */
  canOverride: boolean;
  /** motivo de la excepción, si la pidió */
  overrideReason: string | null;
};
export type AdmissionResult =
  | { ok: true; sessionId: string; ticketNumber: number | null; warnings: string[]; exceptions: { kind: string; occupancy: number; capacity: number }[] }
  | { ok: false; code: "BLOCKED" | "BAD_ZONE" | "BAD_REASON"; message: string; issues: string[]; canOverride: boolean };

/**
 * Ingreso con control de capacidad (aforo general, zona, edad, horario). Todo en UNA transacción:
 *  1. se evalúa el ingreso con la configuración vigente (la capacidad puede variar por día y hora);
 *  2. los límites que SÍ se hacen cumplir se vuelven a comprobar de forma atómica en la propia sentencia SQL (ingresos simultáneos no los superan);
 *  3. si el ingreso excede un límite y el usuario puede autorizar excepciones, se registra la excepción (quién, por qué y con qué ocupación);
 *  4. se emite el ticket con las condiciones vigentes.
 */
export async function admitWithCapacity(i: AdmissionInput): Promise<AdmissionResult> {
  try {
    return await transact(async (tx) => {
      const now = new Date(), at = limaMoment(now);
      const [cfg, tenant, child] = await Promise.all([
        getCapacityConfig(i.tenantId, tx as never),
        tx.tenant.findFirstOrThrow({ where: { id: i.tenantId }, select: { playgroundCapacity: true } }),
        tx.child.findFirst({ where: { id: i.childId, tenantId: i.tenantId }, select: { birthDate: true } }),
      ]);
      const zone = i.zoneId ? cfg.zones.find((z) => z.id === i.zoneId) ?? null : null;
      if (i.zoneId && !zone) return { ok: false, code: "BAD_ZONE", message: "La zona elegida no existe o está desactivada", issues: [], canOverride: false } as const;
      const generalCap = effectiveCapacity(tenant.playgroundCapacity, cfg.rules, null, at);
      const occ = Number((await tx.$queryRaw<{ n: number | bigint }[]>`SELECT COUNT(*) AS n FROM "PlaygroundSession" WHERE "tenantId" = ${i.tenantId} AND "status" = 'OPEN'`)[0]!.n);
      const zoneCap = zone ? effectiveCapacity(zone.capacity, cfg.rules, zone.id, at) : 0;
      const zoneOcc = zone ? Number((await tx.$queryRaw<{ n: number | bigint }[]>`SELECT COUNT(*) AS n FROM "PlaySessionZone" z JOIN "PlaygroundSession" s ON s."id" = z."sessionId" AND s."tenantId" = z."tenantId" WHERE z."tenantId" = ${i.tenantId} AND z."zoneId" = ${zone.id} AND s."status" = 'OPEN'`)[0]!.n) : 0;
      const adm = evaluateAdmission({
        settings: cfg.settings, general: { occupancy: occ, capacity: generalCap },
        zone: zone ? { zone, occupancy: zoneOcc, capacity: zoneCap } : null, ageMonths: ageMonths(child?.birthDate, now), open: isOpen(cfg.settings.hours, at),
      });
      const reason = (i.overrideReason ?? "").trim();
      if (adm.blocking.length > 0) {
        if (!i.canOverride) return { ok: false, code: "BLOCKED", message: adm.blocking.map((x) => x.message).join(" · "), issues: adm.blocking.map((x) => x.message), canOverride: false } as const;
        if (reason.length < 5) return { ok: false, code: reason ? "BAD_REASON" : "BLOCKED", message: reason ? "Explica el motivo de la excepción (mínimo 5 caracteres)" : adm.blocking.map((x) => x.message).join(" · "), issues: adm.blocking.map((x) => x.message), canOverride: true } as const;
      }
      // Solo se hace cumplir de forma atómica lo que NO se va a exceder a propósito (excepción autorizada o modo de aviso)
      const exceeded = new Set([...adm.blocking, ...adm.warnings].map((x) => x.kind));
      const generalLimit = exceeded.has("GENERAL_FULL") ? null : generalCap;
      const zoneLimit = zone && !exceeded.has("ZONE_FULL") ? zoneCap : null;

      const id = randomUUID();
      const affected = await tx.$executeRaw`
        INSERT INTO "PlaygroundSession"
          ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById")
        SELECT ${id}, ${i.tenantId}, ${i.childId}, ${i.rate.id}, ${i.braceletCode}, 'OPEN', ${now.toISOString()}, ${i.rate.minutes}, ${i.rate.priceCents}, ${i.rate.extraMinuteCents}, ${i.userId}
        WHERE (${generalLimit} IS NULL OR (SELECT COUNT(*) FROM "PlaygroundSession" WHERE "tenantId" = ${i.tenantId} AND "status" = 'OPEN') < ${generalLimit})`;
      if (affected !== 1) throw new AdmissionStop({ kind: "GENERAL_FULL", message: `Aforo general completo (${occ} de ${generalCap})`, occupancy: occ, capacity: generalCap, zoneId: null });
      if (zone) {
        const z = await tx.$executeRaw`
          INSERT INTO "PlaySessionZone" ("id","tenantId","sessionId","zoneId","assignedById","assignedAt")
          SELECT ${randomUUID()}, ${i.tenantId}, ${id}, ${zone.id}, ${i.userId}, ${now.toISOString()}
          WHERE (${zoneLimit} IS NULL OR (SELECT COUNT(*) FROM "PlaySessionZone" pz JOIN "PlaygroundSession" ps ON ps."id" = pz."sessionId" AND ps."tenantId" = pz."tenantId" WHERE pz."tenantId" = ${i.tenantId} AND pz."zoneId" = ${zone.id} AND ps."status" = 'OPEN') < ${zoneLimit})`;
        if (z !== 1) throw new AdmissionStop({ kind: "ZONE_FULL", message: `Zona «${zone.name}» completa (${zoneOcc} de ${zoneCap})`, occupancy: zoneOcc, capacity: zoneCap, zoneId: zone.id });
      }
      const ticketNumber = await issueTicketTx(tx, { tenantId: i.tenantId, userId: i.userId, sessionId: id, rateName: i.rate.name, contractedMinutes: i.rate.minutes, basePriceCents: i.rate.priceCents, extraMinuteCents: i.rate.extraMinuteCents });
      // V2-16: la cuenta de consumo del niño se abre sola al ingresar (a lo sumo una por sesión: índice único); así recepción y cafetería cargan de inmediato y Caja la ve
      if (await tableExists("Account", tx as never)) await sessionAccountTx(tx, i.tenantId, i.userId, id);
      const exceptions = [...adm.blocking.map((x) => ({ x, why: reason })), ...adm.warnings.map((x) => ({ x, why: "Ingreso permitido con advertencia (el límite está en modo de aviso)" }))];
      for (const { x, why } of exceptions) {
        await tx.playCapacityException.create({ data: { tenantId: i.tenantId, childId: i.childId, sessionId: id, zoneId: x.zoneId, kind: x.kind, reason: why, occupancy: x.occupancy, capacity: x.capacity, authorizedById: i.userId } });
      }
      return { ok: true, sessionId: id, ticketNumber, warnings: adm.warnings.map((x) => x.message), exceptions: exceptions.map(({ x }) => ({ kind: x.kind, occupancy: x.occupancy, capacity: x.capacity })) } as const;
    });
  } catch (e) {
    if (e instanceof AdmissionStop) return { ok: false, code: "BLOCKED", message: e.message, issues: [e.message], canOverride: i.canOverride };
    throw e;
  }
}
