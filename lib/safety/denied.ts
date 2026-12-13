import "server-only";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { recordPickupEvent } from "./events";
import { notifyPickupDenied } from "@/lib/automations/alerts";

/**
 * Registra un retiro DENEGADO (persona no autorizada, autorización vencida o documento que no coincide): bitácora inmutable + auditoría y, si la
 * regla «Alerta de retiro denegado» está encendida, aviso al propietario fuera de la respuesta. Sin la migración 0022 queda solo en la auditoría.
 */
export async function logDenied(i: { tenantId: string; userId: string; childId: string; source: "PLAYGROUND" | "DAYCARE"; refId: string; person?: { kind: "GUARDIAN" | "AUTHORIZED"; refId: string; name: string } | null; personName?: string | null; note: string }, schedule: (f: () => Promise<unknown>) => void = after): Promise<string | null> {
  const name = i.person?.name ?? i.personName ?? null;
  const id = await recordPickupEvent({ tenantId: i.tenantId, childId: i.childId, source: i.source, refId: i.refId, outcome: "DENIED", personKind: i.person?.kind ?? "UNKNOWN", personRefId: i.person?.refId ?? null, personName: name, note: i.note, recordedById: i.userId });
  await audit({ tenantId: i.tenantId, actorId: i.userId, action: "pickup.denied", entity: "Child", entityId: i.childId, metadata: { source: i.source, logged: Boolean(id) } });
  if (id) schedule(() => notifyPickupDenied({ tenantId: i.tenantId, eventId: id, childId: i.childId, personName: name }));
  return id;
}
