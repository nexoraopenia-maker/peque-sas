import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { retryBusy, type Tx } from "@/lib/billing/service";
import { limaDate } from "@/lib/utils/date";
import { guardianIdentity } from "@/lib/portal/identity";
import { fold } from "@/lib/search/pure";
import { MAX_IMPORT_BYTES, parseCsv } from "./csv";
import { mapHeaders, planImport, validateRow, phoneKey, type Existing, type ImportRow, type Plan } from "./families";
import { CHILD_DEPENDENTS, CHILD_OPTIONAL_DEPENDENTS, GUARDIAN_DEPENDENTS, LATE_TABLES } from "./dependents";

/**
 * Importación de familias desde CSV con VISTA PREVIA y DESHACER por lote. Todo es por establecimiento (tenantId de la sesión) y todo o nada:
 *  - La vista previa valida y planifica sin crear nada; guarda las filas válidas en el lote (se borran al aplicar) y caduca a las 24 h.
 *  - Aplicar es una sola transacción: reclama el lote (solo una vez), vuelve a buscar lo existente y crea apoderados, menores y vínculos.
 *  - Deshacer borra EXACTAMENTE lo que creó el lote, y solo si nada de eso se ha usado todavía.
 * Importar NO registra consentimiento de marketing (los apoderados quedan sin autorización de promociones).
 */
export class ImportError extends Error {}
export const importsReady = () => tableExists("ImportBatch");
export const MIGRATION_HINT = "Falta aplicar la migración 0024 en la base de datos: la importación aún no está disponible";
const PREVIEW_TTL_MS = 24 * 3600_000;
const TX = { maxWait: 10_000, timeout: 60_000 };
const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const birthDate = (s: string | null) => (s ? new Date(`${s}T00:00:00.000Z`) : null);

type Q = Tx | typeof db;
/** Apoderados y menores que ya existen y se parecen a las filas (por DNI, por teléfono; y los menores de esos apoderados). */
async function loadExisting(q: Q, tenantId: string, rows: ImportRow[]): Promise<Existing> {
  const c = q as typeof db;
  const dnis = [...new Set(rows.flatMap((r) => (r.guardianDni ? [r.guardianDni] : [])))];
  const phones = [...new Set(rows.flatMap((r) => { const k = phoneKey(r.guardianPhone); return k ? [k] : []; }))];
  const guardiansByDni = new Map<string, string>(), guardiansByPhone = new Map<string, string>();
  for (const part of chunk(dnis, 400)) for (const g of await c.guardian.findMany({ where: { tenantId, dni: { in: part } }, select: { id: true, dni: true } })) if (g.dni) guardiansByDni.set(g.dni, g.id);
  for (const part of chunk(phones, 400)) for (const g of await c.guardian.findMany({ where: { tenantId, phoneDigits: { in: part } }, select: { id: true, phoneDigits: true } })) if (g.phoneDigits) guardiansByPhone.set(g.phoneDigits, g.id);
  const ids = [...new Set([...guardiansByDni.values(), ...guardiansByPhone.values()])];
  const childrenByGuardian = new Map<string, { name: string; birth: string | null }[]>();
  for (const part of chunk(ids, 300)) {
    for (const l of await c.childGuardian.findMany({ where: { tenantId, guardianId: { in: part } }, select: { guardianId: true, child: { select: { fullName: true, birthDate: true } } } })) {
      const list = childrenByGuardian.get(l.guardianId) ?? [];
      list.push({ name: fold(l.child.fullName).replace(/\s+/g, " "), birth: l.child.birthDate ? l.child.birthDate.toISOString().slice(0, 10) : null });
      childrenByGuardian.set(l.guardianId, list);
    }
  }
  return { guardiansByDni, guardiansByPhone, childrenByGuardian };
}

export type PreviewError = { line: number; message: string };
export type Preview = { id: string; fileName: string; status: string; totalRows: number; validRows: number; errorRows: number; newGuardians: number; newChildren: number; linkedGuardians: number; skippedRows: number; errors: PreviewError[]; sample: ImportRow[]; ignoredColumns: string[]; createdAt: Date };

/** Valida el archivo y crea el lote en vista previa. No crea familias. */
export async function previewFamilies(tenantId: string, userId: string, fileName: string, text: string): Promise<string> {
  if (!(await importsReady())) throw new ImportError(MIGRATION_HINT);
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) throw new ImportError("El archivo supera 1 MB");
  const parsed = parseCsv(text);
  if (!parsed.ok) throw new ImportError(parsed.error);
  const map = mapHeaders(parsed.rows[0]!);
  if (!map.ok) throw new ImportError(map.error);
  const today = limaDate();
  const valid: ImportRow[] = [], errors: PreviewError[] = [];
  parsed.rows.slice(1).forEach((cells, i) => {
    const r = validateRow(i + 2, cells, map.index, today);
    if (r.ok) valid.push(r.row); else errors.push({ line: i + 2, message: r.errors.join("; ") });
  });
  const plan = planImport(valid, await loadExisting(db, tenantId, valid));
  await db.importBatch.deleteMany({ where: { tenantId, status: "PREVIEW", createdAt: { lt: new Date(Date.now() - PREVIEW_TTL_MS) } } });       // vistas previas caducadas
  const b = await db.importBatch.create({ data: {
    tenantId, kind: "FAMILIES", status: "PREVIEW", fileName: fileName.replace(/[^\w.\- ]/g, "_").slice(0, 100) || "familias.csv", createdById: userId,
    totalRows: parsed.rows.length - 1, validRows: valid.length, errorRows: errors.length, newGuardians: plan.newGuardians, newChildren: plan.newChildren, linkedGuardians: plan.linkedGuardians, skippedRows: plan.skipped.length,
    payload: valid as never, errors: [...errors.slice(0, 200), ...plan.skipped.slice(0, 100).map((s) => ({ line: s.line, message: `se omite: ${s.reason}` }))] as never,
  } });
  return b.id;
}

export async function getPreview(tenantId: string, id: string): Promise<Preview | null> {
  if (!(await importsReady())) return null;
  const b = await db.importBatch.findFirst({ where: { id, tenantId } });
  if (!b) return null;
  const rows = Array.isArray(b.payload) ? (b.payload as unknown as ImportRow[]) : [];
  return { id: b.id, fileName: b.fileName, status: b.status, totalRows: b.totalRows, validRows: b.validRows, errorRows: b.errorRows, newGuardians: b.newGuardians, newChildren: b.newChildren, linkedGuardians: b.linkedGuardians, skippedRows: b.skippedRows,
    errors: (Array.isArray(b.errors) ? (b.errors as unknown as PreviewError[]) : []).slice(0, 100), sample: rows.slice(0, 15), ignoredColumns: [], createdAt: b.createdAt };
}

export async function listBatches(tenantId: string, limit = 10) {
  if (!(await importsReady())) return [];
  const rows = await db.importBatch.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: limit, select: { id: true, fileName: true, status: true, newGuardians: true, newChildren: true, linkedGuardians: true, skippedRows: true, errorRows: true, validRows: true, createdAt: true, appliedAt: true, undoneAt: true, createdById: true } });
  const users = rows.length ? await db.user.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } }) : [];
  return rows.map((r) => ({ ...r, by: users.find((u) => u.id === r.createdById)?.name ?? "—" }));
}

export async function discardPreview(tenantId: string, id: string) {
  const r = await db.importBatch.deleteMany({ where: { id, tenantId, status: "PREVIEW" } });
  if (r.count !== 1) throw new ImportError("La vista previa ya no existe");
}

/** Aplica el lote: una sola transacción, una sola vez. Vuelve a comparar con lo que existe AHORA (pudo cambiar desde la vista previa). */
export async function applyFamilies(tenantId: string, id: string): Promise<{ newGuardians: number; newChildren: number; linkedGuardians: number; skipped: number }> {
  if (!(await importsReady())) throw new ImportError(MIGRATION_HINT);
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const b = await tx.importBatch.findFirst({ where: { id, tenantId } });
    if (!b || b.status !== "PREVIEW") throw new ImportError("Esta vista previa ya no está disponible (se aplicó o se descartó)");
    if (Date.now() - b.createdAt.getTime() > PREVIEW_TTL_MS) throw new ImportError("La vista previa caducó (24 horas): sube el archivo de nuevo");
    const rows = Array.isArray(b.payload) ? (b.payload as unknown as ImportRow[]) : [];
    if (rows.length === 0) throw new ImportError("No hay filas válidas para importar");
    const now = new Date().toISOString();
    // Se reclama el lote ANTES de crear nada: una segunda solicitud simultánea no encuentra la vista previa y se rechaza
    const claim = await tx.$executeRaw`UPDATE "ImportBatch" SET "status" = 'APPLIED', "appliedAt" = ${now}, "payload" = NULL WHERE "id" = ${id} AND "tenantId" = ${tenantId} AND "status" = 'PREVIEW'`;
    if (claim !== 1) throw new ImportError("Esta vista previa ya se está aplicando");
    const plan: Plan = planImport(rows, await loadExisting(tx, tenantId, rows));
    const gid = new Map<string, string>(), cid = new Map<string, string>();
    const newG = plan.guardians.filter((g) => !g.existingId);
    for (const g of plan.guardians) gid.set(g.key, g.existingId ?? randomUUID());
    for (const c of plan.children) cid.set(c.key, randomUUID());
    for (const part of chunk(newG, 100)) await tx.guardian.createMany({ data: part.map((g) => ({ id: gid.get(g.key)!, tenantId, fullName: g.fullName, phone: g.phone, email: g.email, ...guardianIdentity({ dni: g.dni, phone: g.phone }) })) });
    for (const part of chunk(plan.children, 100)) await tx.child.createMany({ data: part.map((c) => ({ id: cid.get(c.key)!, tenantId, fullName: c.fullName, birthDate: birthDate(c.birthDate), allergies: c.allergies, medicalAlerts: c.medicalAlerts })) });
    for (const part of chunk(plan.links, 100)) await tx.childGuardian.createMany({ data: part.map((l) => ({ tenantId, childId: cid.get(l.childKey)!, guardianId: gid.get(l.guardianKey)!, relationship: l.relationship, canPickup: true, isEmergencyContact: true })) });
    const items = [
      ...newG.map((g) => ({ tenantId, batchId: id, entity: "GUARDIAN", entityId: gid.get(g.key)!, refId: null as string | null })),
      ...plan.children.map((c) => ({ tenantId, batchId: id, entity: "CHILD", entityId: cid.get(c.key)!, refId: null as string | null })),
      ...plan.links.map((l) => ({ tenantId, batchId: id, entity: "LINK", entityId: cid.get(l.childKey)!, refId: gid.get(l.guardianKey)! })),
    ];
    for (const part of chunk(items, 200)) await tx.importBatchItem.createMany({ data: part });
    await tx.importBatch.updateMany({ where: { id, tenantId }, data: { newGuardians: plan.newGuardians, newChildren: plan.newChildren, linkedGuardians: plan.linkedGuardians, skippedRows: plan.skipped.length } });
    return { newGuardians: plan.newGuardians, newChildren: plan.newChildren, linkedGuardians: plan.linkedGuardians, skipped: plan.skipped.length };
  }, TX));
}

const countWhere = (q: Tx, delegate: string, where: object) => (q as unknown as Record<string, { count: (a: { where: object }) => Promise<number> }>)[delegate]!.count({ where });

/** Deshace un lote aplicado: borra solo lo que creó, y solo si nada de eso se ha usado (todo o nada). */
export async function undoFamilies(tenantId: string, userId: string, id: string): Promise<{ guardians: number; children: number }> {
  if (!(await importsReady())) throw new ImportError(MIGRATION_HINT);
  return retryBusy(() => db.$transaction(async (tx: Tx) => {
    const b = await tx.importBatch.findFirst({ where: { id, tenantId } });
    if (!b || b.status !== "APPLIED") throw new ImportError("Solo se puede deshacer una importación aplicada y no deshecha");
    const items = await tx.importBatchItem.findMany({ where: { tenantId, batchId: id } });
    const guardianIds = items.filter((i) => i.entity === "GUARDIAN").map((i) => i.entityId), childIds = items.filter((i) => i.entity === "CHILD").map((i) => i.entityId);
    const blockers: string[] = [];
    const hasPickupTable = await tableExists("PickupEvent", tx as never);
    const present = new Set<string>();
    for (const [delegate, table] of Object.entries(LATE_TABLES)) if (await tableExists(table, tx as never)) present.add(delegate);
    const live = (d: { delegate: string }) => !(d.delegate in LATE_TABLES) || present.has(d.delegate);
    for (const part of chunk(childIds, 400)) {
      for (const d of [...CHILD_DEPENDENTS, ...(hasPickupTable ? CHILD_OPTIONAL_DEPENDENTS : [])].filter(live)) { const n = await countWhere(tx, d.delegate, { tenantId, [d.column]: { in: part } }); if (n > 0) blockers.push(`${d.label} (${n})`); }
    }
    for (const part of chunk(guardianIds, 400)) {
      for (const d of GUARDIAN_DEPENDENTS.filter(live)) { const n = await countWhere(tx, d.delegate, { tenantId, [d.column]: { in: part } }); if (n > 0) blockers.push(`${d.label} (${n})`); }
      // apoderados creados que ahora también cuidan a menores que NO son de este lote
      const other = await tx.childGuardian.count({ where: { tenantId, guardianId: { in: part }, childId: { notIn: childIds } } });
      if (other > 0) blockers.push(`apoderados vinculados a otros menores (${other})`);
    }
    // vínculos añadidos después a menores del lote (los del propio lote son los registrados como LINK)
    const links = items.filter((i) => i.entity === "LINK");
    const nowLinks = childIds.length ? await tx.childGuardian.count({ where: { tenantId, childId: { in: childIds } } }) : 0;
    if (nowLinks > links.length) blockers.push(`vínculos agregados después (${nowLinks - links.length})`);
    if (blockers.length) throw new ImportError(`No se puede deshacer: ya se usó lo importado → ${[...new Set(blockers)].join(", ")}. Corrige o elimina esos registros primero.`);
    const now = new Date().toISOString();
    const claim = await tx.$executeRaw`UPDATE "ImportBatch" SET "status" = 'UNDONE', "undoneAt" = ${now}, "undoneById" = ${userId} WHERE "id" = ${id} AND "tenantId" = ${tenantId} AND "status" = 'APPLIED'`;
    if (claim !== 1) throw new ImportError("Esta importación ya se deshizo");
    for (const part of chunk(childIds, 400)) await tx.childGuardian.deleteMany({ where: { tenantId, childId: { in: part } } });
    for (const part of chunk(childIds, 400)) await tx.child.deleteMany({ where: { tenantId, id: { in: part } } });
    for (const part of chunk(guardianIds, 400)) await tx.guardian.deleteMany({ where: { tenantId, id: { in: part } } });
    return { guardians: guardianIds.length, children: childIds.length };
  }, TX));
}
