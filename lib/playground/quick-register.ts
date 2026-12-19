import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { transact } from "@/lib/billing/service";
import { guardianIdentity } from "@/lib/portal/identity";

/**
 * Alta rápida desde el ingreso a la ludoteca (V2-12): menor + apoderado (+ persona autorizada para recoger) en un paso, sin salir de recepción.
 * El apoderado se REUTILIZA si ya existe en el establecimiento (por su id, su DNI o su teléfono): nunca se duplica la familia. Si ese apoderado ya tiene
 * un menor con el mismo nombre, se devuelve ese menor en lugar de crear otro. Exige el consentimiento del apoderado (Ley 29733).
 */
const opt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
export const quickRegisterSchema = z.object({
  childName: z.string().trim().min(2, "Escribe el nombre del menor").max(120),
  childBirthDate: z.union([z.literal(""), z.iso.date()]).optional().transform((v) => (v ? new Date(v) : undefined)),
  allergies: opt(500),
  guardianId: opt(64),
  guardianName: opt(120),
  guardianDni: opt(12),
  guardianPhone: opt(20),
  relationship: opt(40),
  pickupName: opt(120),
  pickupDni: opt(12),
  pickupPhone: opt(20),
  consent: z.literal("on", { error: "Falta el consentimiento del apoderado para registrar los datos" }),
}).refine((d) => d.guardianId || (d.guardianName && d.guardianName.length >= 2), { message: "Escribe el nombre del apoderado", path: ["guardianName"] })
  .refine((d) => d.guardianId || d.guardianDni || d.guardianPhone, { message: "Indica el DNI o el teléfono del apoderado (sirve para encontrarlo en la próxima visita)", path: ["guardianPhone"] });
export type QuickRegisterInput = z.infer<typeof quickRegisterSchema>;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Busca un apoderado del establecimiento por DNI o teléfono (para avisar «ya está registrado» y reutilizarlo). */
export async function findGuardian(tenantId: string, i: { dni?: string | null; phone?: string | null }) {
  const id = guardianIdentity(i);
  const or = [...(id.dni && /^\d{8}$/.test(id.dni) ? [{ dni: id.dni }] : []), ...(id.phoneDigits ? [{ phoneDigits: id.phoneDigits }] : [])];
  if (!or.length) return null;
  const g = await db.guardian.findFirst({ where: { tenantId, OR: or }, select: { id: true, fullName: true, children: { select: { child: { select: { fullName: true } } }, take: 6 } } });
  return g ? { id: g.id, fullName: g.fullName, children: g.children.map((c) => c.child.fullName) } : null;
}

export type QuickRegisterResult = { childId: string; childName: string; guardianName: string; reusedGuardian: boolean; reusedChild: boolean; alerts: string | null };

export async function quickRegister(tenantId: string, userId: string, d: QuickRegisterInput): Promise<QuickRegisterResult> {
  const ident = guardianIdentity({ dni: d.guardianDni, phone: d.guardianPhone });
  const r = await transact(async (tx) => {
    // 1) apoderado: el elegido, o uno existente con el mismo DNI/teléfono, o uno nuevo
    let guardian = d.guardianId ? await tx.guardian.findFirst({ where: { id: d.guardianId, tenantId }, select: { id: true, fullName: true, dni: true, phoneDigits: true } }) : null;
    if (d.guardianId && !guardian) throw new QuickRegisterError("Apoderado no encontrado");
    if (!guardian) {
      const or = [...(ident.dni && /^\d{8}$/.test(ident.dni) ? [{ dni: ident.dni }] : []), ...(ident.phoneDigits ? [{ phoneDigits: ident.phoneDigits }] : [])];
      if (or.length) guardian = await tx.guardian.findFirst({ where: { tenantId, OR: or }, select: { id: true, fullName: true, dni: true, phoneDigits: true } });
    }
    const reusedGuardian = !!guardian;
    if (!guardian) {
      guardian = await tx.guardian.create({ data: { tenantId, fullName: d.guardianName!, dni: ident.dni, phoneDigits: ident.phoneDigits, phone: d.guardianPhone ?? null }, select: { id: true, fullName: true, dni: true, phoneDigits: true } });
    } else if ((!guardian.dni && ident.dni) || (!guardian.phoneDigits && ident.phoneDigits)) {
      // completa lo que faltaba (nunca sobrescribe lo que ya tenía)
      await tx.guardian.updateMany({ where: { id: guardian.id, tenantId }, data: { ...(!guardian.dni && ident.dni ? { dni: ident.dni } : {}), ...(!guardian.phoneDigits && ident.phoneDigits ? { phoneDigits: ident.phoneDigits, phone: d.guardianPhone ?? null } : {}) } });
    }

    // 2) menor: si este apoderado ya tiene uno con el mismo nombre, es ese (evita duplicados al registrar dos veces)
    const siblings = await tx.childGuardian.findMany({ where: { tenantId, guardianId: guardian.id }, select: { child: { select: { id: true, fullName: true, allergies: true, medicalAlerts: true } } } });
    const same = siblings.map((s) => s.child).find((c) => norm(c.fullName) === norm(d.childName));
    let child = same ?? null;
    if (!child) {
      child = await tx.child.create({ data: { tenantId, fullName: d.childName, birthDate: d.childBirthDate ?? null, allergies: d.allergies ?? null }, select: { id: true, fullName: true, allergies: true, medicalAlerts: true } });
      await tx.childGuardian.create({ data: { tenantId, childId: child.id, guardianId: guardian.id, relationship: d.relationship ?? null, canPickup: true, isEmergencyContact: true } });
    }

    // 3) persona autorizada para recoger (opcional; distinta del apoderado)
    if (d.pickupName && norm(d.pickupName) !== norm(guardian.fullName)) {
      const exists = await tx.authorizedPickup.findFirst({ where: { tenantId, childId: child.id, fullName: d.pickupName, isActive: true }, select: { id: true } });
      if (!exists) await tx.authorizedPickup.create({ data: { tenantId, childId: child.id, fullName: d.pickupName, dni: d.pickupDni ?? null, phone: d.pickupPhone ?? null, createdById: userId } });
    }
    return { childId: child.id, childName: child.fullName, guardianName: guardian.fullName, reusedGuardian, reusedChild: !!same, alerts: [child.allergies, child.medicalAlerts].filter(Boolean).join(" · ") || null };
  });
  // la auditoría va FUERA de la transacción (escribe por otra conexión; dentro, SQLite la haría esperar al propio lote)
  await audit({ tenantId, actorId: userId, action: "family.quick_create", entity: "Child", entityId: r.childId, metadata: { reusedGuardian: r.reusedGuardian, reusedChild: r.reusedChild, pickup: !!d.pickupName } });
  return r;
}

export class QuickRegisterError extends Error {}
