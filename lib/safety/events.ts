import "server-only";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";

/**
 * Bitácora inmutable de retiros (migración 0022). Tolera que la tabla aún no exista: devuelve false y NO rompe el retiro (la entrega sigue
 * quedando en `pickedUpBy` y en la auditoría). «q» puede ser el cliente de una transacción para que el evento se guarde junto con la salida.
 */
export type PickupEventInput = {
  tenantId: string; childId: string; source: "PLAYGROUND" | "DAYCARE"; refId: string; outcome: "RELEASED" | "DENIED";
  personKind: "GUARDIAN" | "AUTHORIZED" | "UNKNOWN"; personRefId?: string | null; personName?: string | null;
  verification?: "NONE" | "DNI_PARTIAL" | "MANUAL"; note?: string | null; recordedById: string;
};
type Writer = { pickupEvent: { create: (a: { data: object }) => Promise<{ id: string }> } };

export async function recordPickupEvent(i: PickupEventInput, q?: Writer): Promise<string | null> {
  if (!(await tableExists("PickupEvent", q as never))) return null;
  const w = (q ?? (db as unknown as Writer));
  const e = await w.pickupEvent.create({ data: {
    tenantId: i.tenantId, childId: i.childId, source: i.source, refId: i.refId, outcome: i.outcome, personKind: i.personKind, personRefId: i.personRefId ?? null,
    personName: i.personName?.trim().slice(0, 120) || null, verification: i.verification ?? "NONE", note: i.note?.trim().slice(0, 300) || null, recordedById: i.recordedById,
  } });
  return e.id;
}
