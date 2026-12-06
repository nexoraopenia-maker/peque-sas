import "server-only";
import { db } from "@/lib/db";
import { assertSuperAdmin } from "./service";
import { tableExists } from "@/lib/db/schema";

/** Sesiones de soporte (impersonación) de un cliente con su línea de tiempo: quién, cuándo, por qué y qué hizo. Solo SuperAdmin. */
export type SupportEvent = { at: Date; kind: "VIEW" | "ACTION" | "BLOCKED" | "AUDIT"; label: string };
export type SupportSession = {
  id: string; superAdmin: string; target: string; targetRole: string; mode: "READONLY" | "WRITE"; reason: string; startedAt: Date; expiresAt: Date; endedAt: Date | null; endedReason: string | null;
  counts: { views: number; actions: number; blocked: number; audited: number }; timeline: SupportEvent[];
};

export async function listSupportSessions(actorId: string, tenantId: string, limit = 10): Promise<SupportSession[]> {
  await assertSuperAdmin(actorId);
  if (!(await tableExists("Impersonation")) || !(await tableExists("ImpersonationEvent"))) return [];   // migración 0020 sin aplicar
  const rows = await db.impersonation.findMany({ where: { tenantId }, orderBy: { startedAt: "desc" }, take: limit, include: { superAdmin: { select: { name: true, email: true } }, targetUser: { select: { name: true, email: true, role: true } } } });
  const out: SupportSession[] = [];
  for (const r of rows) {
    const [events, audits] = await Promise.all([
      db.impersonationEvent.findMany({ where: { impersonationId: r.id }, orderBy: [{ at: "asc" }, { id: "asc" }], take: 400, select: { at: true, kind: true, path: true } }),
      // Lo que quedó en la auditoría del cliente mientras duró la sesión (operaciones concretas: abrir caja, registrar un ingreso…)
      db.$queryRaw<{ at: Date | string; action: string; entity: string | null }[]>`SELECT "createdAt" AS at, "action", "entity" FROM "AuditLog" WHERE "tenantId" = ${tenantId} AND json_extract("metadata", '$.impersonationId') = ${r.id} AND "action" NOT LIKE 'superadmin.impersonation.%' ORDER BY "createdAt" ASC LIMIT 400`,
    ]);
    const kind = (k: string) => events.filter((e) => e.kind === k).length;
    const timeline: SupportEvent[] = [
      ...events.map((e) => ({ at: e.at, kind: e.kind as SupportEvent["kind"], label: e.path })),
      ...audits.map((a) => ({ at: new Date(a.at), kind: "AUDIT" as const, label: `${a.action}${a.entity ? ` (${a.entity})` : ""}` })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
    out.push({ id: r.id, superAdmin: `${r.superAdmin.name} (${r.superAdmin.email})`, target: `${r.targetUser.name} (${r.targetUser.email})`, targetRole: r.targetUser.role, mode: r.mode === "WRITE" ? "WRITE" : "READONLY", reason: r.reason, startedAt: r.startedAt, expiresAt: r.expiresAt, endedAt: r.endedAt, endedReason: r.endedReason, counts: { views: kind("VIEW"), actions: kind("ACTION"), blocked: kind("BLOCKED"), audited: audits.length }, timeline });
  }
  return out;
}
