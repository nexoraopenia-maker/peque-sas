import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { isStillValid } from "./verify";

/** Vigencias (YYYY-MM-DD) de personas autorizadas; sin la migración 0022 no hay ninguna. */
export async function validityMap(tenantId: string, authorizedIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (authorizedIds.length === 0 || !(await tableExists("AuthorizedPickupValidity"))) return out;
  for (const v of await db.authorizedPickupValidity.findMany({ where: { tenantId, authorizedPickupId: { in: authorizedIds } }, select: { authorizedPickupId: true, validUntil: true } })) out.set(v.authorizedPickupId, v.validUntil);
  return out;
}
/** Ids cuya autorización ya venció (para no ofrecerlos en las listas de «¿Quién retira?»). */
export async function expiredIds(tenantId: string, authorizedIds: string[], today: string): Promise<Set<string>> {
  const m = await validityMap(tenantId, authorizedIds);
  return new Set([...m].filter(([, until]) => !isStillValid(until, today)).map(([id]) => id));
}
