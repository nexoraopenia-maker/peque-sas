import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { hashPassword, generateTempPassword } from "@/lib/auth/password";
import { retiredEmail, isRetiredEmail } from "./pure";

/** Error de negocio con mensaje apto para mostrarse al administrador. */
export class WorkerError extends Error {}

type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
const TX = { maxWait: 10_000, timeout: 30_000 };
/** Tablas que pertenecen a la cuenta misma (no son «historial»): se borran con ella. */
const OWNED_TABLES = new Set(["User", "UserInvite", "UserPermission"]);

/**
 * Localiza al trabajador SOLO dentro del establecimiento de quien actúa y aplica las reglas comunes: no uno mismo, no el propietario,
 * no una cuenta ya dada de baja. Un id de otro establecimiento responde igual que uno inexistente.
 */
async function loadManageable(q: Pick<typeof db, "user">, tenantId: string, actorId: string, targetId: string, verb: string) {
  const target = await q.user.findFirst({ where: { id: targetId, tenantId } });
  if (!target) throw new WorkerError("Trabajador no encontrado");
  if (target.id === actorId) throw new WorkerError(`No puedes ${verb} tu propia cuenta desde aquí`);
  if (target.role === "OWNER" || target.role === "SUPERADMIN") throw new WorkerError(`La cuenta del propietario no se puede ${verb} desde aquí`);
  if (isRetiredEmail(target.email)) throw new WorkerError("Esa cuenta ya fue dada de baja");
  return target;
}

export type WorkerEditResult = { before: { name: string; email: string }; after: { name: string; email: string }; emailChanged: boolean };

/** Cambia nombre y correo. El correo es único en todo el sistema (clave de inicio de sesión). Cambiarlo cierra las sesiones abiertas del trabajador. */
export async function updateWorker(tenantId: string, actorId: string, input: { id: string; name: string; email: string }): Promise<WorkerEditResult> {
  return db.$transaction(async (tx: Tx) => {
    const t = await loadManageable(tx, tenantId, actorId, input.id, "editar");
    const clash = await tx.user.findFirst({ where: { email: input.email, NOT: { id: t.id } }, select: { id: true } });
    if (clash) throw new WorkerError("Ese correo ya está registrado");
    const emailChanged = t.email !== input.email;
    const r = await tx.user.updateMany({ where: { id: t.id, tenantId }, data: { name: input.name, email: input.email, ...(emailChanged ? { sessionVersion: { increment: 1 } } : {}) } });
    if (r.count !== 1) throw new WorkerError("Trabajador no encontrado");
    return { before: { name: t.name, email: t.email }, after: { name: input.name, email: input.email }, emailChanged };
  }, TX).catch((e: unknown) => {
    if (typeof e === "object" && e && (e as { code?: string }).code === "P2002") throw new WorkerError("Ese correo ya está registrado");   // carrera: otro lo tomó entre la revisión y el guardado
    throw e;
  });
}

/** Asigna una contraseña nueva (la indicada o una temporal generada), obliga a cambiarla al entrar, quita bloqueos y cierra TODAS las sesiones abiertas. */
export async function resetWorkerPassword(tenantId: string, actorId: string, targetId: string, chosen: string | null): Promise<{ email: string; tempPassword: string | null }> {
  const t = await loadManageable(db, tenantId, actorId, targetId, "restablecer la contraseña de");
  const plain = chosen ?? generateTempPassword();
  const r = await db.user.updateMany({
    where: { id: t.id, tenantId },
    data: { passwordHash: await hashPassword(plain), mustChangePassword: true, sessionVersion: { increment: 1 }, failedLogins: 0, lockedUntil: null },
  });
  if (r.count !== 1) throw new WorkerError("Trabajador no encontrado");
  return { email: t.email, tempPassword: chosen ? null : plain };
}

/**
 * ¿Algún registro del sistema apunta a este usuario? Revisa TODAS las tablas leyendo el catálogo de la base (no una lista escrita a mano que
 * quedaría vieja con cada módulo nuevo): los ids son únicos (cuid), así que basta buscar el valor en cualquier columna de texto.
 * Devuelve los nombres de las tablas con historial (vacío = se puede borrar sin perder trazabilidad).
 */
export async function workerHistoryTables(q: Pick<Tx, "$queryRawUnsafe">, userId: string): Promise<string[]> {
  const cols = await q.$queryRawUnsafe<{ t: string; c: string }[]>(
    `SELECT m.name AS t, p.name AS c FROM sqlite_master m, pragma_table_info(m.name) p
     WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND m.name NOT LIKE '\\_prisma%' ESCAPE '\\' AND p.type LIKE 'TEXT%' AND p.name <> 'id'`);
  const byTable = new Map<string, string[]>();
  for (const { t, c } of cols) if (!OWNED_TABLES.has(t)) byTable.set(t, [...(byTable.get(t) ?? []), c]);
  // La auditoría SOBRE la cuenta (su alta, sus cambios: `entityId`) no es historial operativo: un trabajador creado por error debe poder borrarse.
  // Lo que cuenta es lo que ÉL hizo (`actorId`).
  if (byTable.has("AuditLog")) byTable.set("AuditLog", ["actorId"]);
  byTable.delete("AuditDiff");
  const q1 = (s: string) => `"${s.replace(/"/g, '""')}"`;          // los nombres vienen del catálogo, pero se escapan igual
  const parts: string[] = [], params: string[] = [];
  for (const [t, cs] of byTable) {
    parts.push(`SELECT ${`'${t.replace(/'/g, "''")}'`} AS t WHERE EXISTS (SELECT 1 FROM ${q1(t)} WHERE ${cs.map((c) => `${q1(c)} = ?`).join(" OR ")})`);
    params.push(...cs.map(() => userId));
  }
  if (parts.length === 0) return [];
  const rows = await q.$queryRawUnsafe<{ t: string }[]>(parts.join(" UNION ALL "), ...params);
  return rows.map((r) => r.t).sort();
}

export type WorkerRemoval = { mode: "DELETED" | "RETIRED"; previousEmail: string; name: string; role: string; historyTables: string[] };

async function retire(tenantId: string, targetId: string): Promise<void> {
  const unusable = await hashPassword(randomBytes(32).toString("hex"));       // nadie conoce esta contraseña
  await db.$transaction(async (tx: Tx) => {
    await tx.userInvite.deleteMany({ where: { userId: targetId, tenantId } });
    await tx.userPermission.deleteMany({ where: { userId: targetId, tenantId } });
    const r = await tx.user.updateMany({
      where: { id: targetId, tenantId },
      data: { isActive: false, email: retiredEmail(targetId), passwordHash: unusable, mustChangePassword: true, sessionVersion: { increment: 1 }, failedLogins: 0, lockedUntil: null },
    });
    if (r.count !== 1) throw new WorkerError("Trabajador no encontrado");
  }, TX);
}

/**
 * «Eliminar» cuenta de trabajador. Sin ningún historial vinculado → borrado definitivo. Con historial (auditoría, caja, tickets, ventas…) → baja:
 * la cuenta queda inactiva, sin acceso y SIN su correo (se puede volver a usar para otra persona), conservando el nombre en el historial.
 * No permite cerrar a quien tiene un turno de caja abierto (el turno quedaría sin responsable que lo cierre).
 */
export async function removeWorker(tenantId: string, actorId: string, targetId: string): Promise<WorkerRemoval> {
  const t = await loadManageable(db, tenantId, actorId, targetId, "eliminar");
  const openShift = await db.cashRegisterSession.findFirst({ where: { tenantId, openedById: t.id, status: "OPEN" }, select: { id: true } });
  if (openShift) throw new WorkerError("Tiene un turno de caja abierto: ciérralo primero (o desactívalo) antes de eliminar la cuenta");
  const base = { previousEmail: t.email, name: t.name, role: t.role };

  const deleted = await db.$transaction(async (tx: Tx) => {
    const history = await workerHistoryTables(tx, t.id);
    if (history.length > 0) return history;
    await tx.userInvite.deleteMany({ where: { userId: t.id, tenantId } });
    await tx.userPermission.deleteMany({ where: { userId: t.id, tenantId } });
    const r = await tx.user.deleteMany({ where: { id: t.id, tenantId } });
    if (r.count !== 1) throw new WorkerError("Trabajador no encontrado");
    return null;
  }, TX).catch(async (e: unknown) => {
    // Una clave foránea que el escaneo no vio (tabla creada entre medias): se trata como historial, nunca se pierde la integridad
    const msg = e instanceof Error ? e.message : "";
    if (e instanceof WorkerError || !((e as { code?: string })?.code === "P2003" || /FOREIGN KEY/i.test(msg))) throw e;
    return ["(vínculo protegido por la base de datos)"];
  });
  if (deleted === null) return { mode: "DELETED", historyTables: [], ...base };
  await retire(tenantId, t.id);
  return { mode: "RETIRED", historyTables: deleted, ...base };
}

/** Vista previa para la pantalla de confirmación: qué pasará exactamente al eliminar. */
export async function previewRemoval(tenantId: string, targetId: string): Promise<{ willDelete: boolean; hasOpenShift: boolean; historyTables: string[] } | null> {
  const t = await db.user.findFirst({ where: { id: targetId, tenantId }, select: { id: true } });
  if (!t) return null;
  const [history, shift] = await Promise.all([workerHistoryTables(db as never, t.id), db.cashRegisterSession.findFirst({ where: { tenantId, openedById: t.id, status: "OPEN" }, select: { id: true } })]);
  return { willDelete: history.length === 0, hasOpenShift: !!shift, historyTables: history };
}
