import "server-only";
import { tenantDb } from "@/lib/db/tenant";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { limaDate } from "@/lib/utils/date";
import { isStillValid } from "./verify";

export type PickupChoice = { kind: "GUARDIAN" | "AUTHORIZED"; id: string };

/** Formato del valor del <select>: "G:<id>" (apoderado) o "A:<id>" (persona autorizada). */
export function parsePickup(value: string): PickupChoice | null {
  const m = /^([GA]):([\w-]{1,64})$/.exec(value);
  return m ? { kind: m[1] === "G" ? "GUARDIAN" : "AUTHORIZED", id: m[2]! } : null;
}

/**
 * Valida contra la lista blanca del menor: apoderado vinculado con canPickup o persona
 * autorizada activa, siempre dentro del tenant. Devuelve el nombre o null si no es válido.
 */
export async function resolvePickupName(tenantId: string, childId: string, c: PickupChoice): Promise<string | null> {
  const tdb = tenantDb(tenantId);
  if (c.kind === "GUARDIAN") {
    const link = await tdb.childGuardian.findFirst({ where: { childId, guardianId: c.id, canPickup: true }, include: { guardian: true } });
    return link?.guardian.fullName ?? null;
  }
  const a = await tdb.authorizedPickup.findFirst({ where: { id: c.id, childId, isActive: true } });
  return a?.fullName ?? null;
}

export type ResolvedPickup = { kind: "GUARDIAN" | "AUTHORIZED"; refId: string; name: string; dni: string | null };

/**
 * Como `resolvePickupName`, pero devuelve además el DNI registrado (para verificarlo) y respeta la vigencia de las personas autorizadas.
 * Null = no es una persona válida para retirar a este menor hoy.
 */
export async function resolvePickup(tenantId: string, childId: string, c: PickupChoice, today = limaDate()): Promise<ResolvedPickup | null> {
  const tdb = tenantDb(tenantId);
  if (c.kind === "GUARDIAN") {
    const link = await tdb.childGuardian.findFirst({ where: { childId, guardianId: c.id, canPickup: true }, include: { guardian: true } });
    return link ? { kind: "GUARDIAN", refId: c.id, name: link.guardian.fullName, dni: link.guardian.dni } : null;
  }
  const a = await tdb.authorizedPickup.findFirst({ where: { id: c.id, childId, isActive: true } });
  if (!a) return null;
  // vigencia (tabla de la migración 0022; sin ella nadie pudo fijar una vigencia, así que no hay nada que comprobar)
  if (await tableExists("AuthorizedPickupValidity")) {
    const v = await db.authorizedPickupValidity.findFirst({ where: { tenantId, authorizedPickupId: a.id }, select: { validUntil: true } });
    if (!isStillValid(v?.validUntil, today)) return null;
  }
  return { kind: "AUTHORIZED", refId: a.id, name: a.fullName, dni: a.dni };
}
