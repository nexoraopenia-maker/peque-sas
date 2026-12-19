import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { WorkerError, removeWorker, resetWorkerPassword, updateWorker, workerHistoryTables } from "@/lib/workers/service";
import { isRetiredEmail } from "@/lib/workers/pure";
import { getTimeSettings, saveTimeSettings } from "@/lib/playground/settings";

// Contra la base configurada (RUN_REMOTE_TESTS=1; tests/support/guard-db.ts solo permite bases locales o de desarrollo).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__workers_${Date.now()}`;
let planId = "", A = "", B = "", owner = "", ownerB = "", seq = 0;
const email = (n: string) => `${tag}-${n}-${++seq}@example.test`;
const mk = (tenantId: string, role: "OWNER" | "ADMIN" | "RECEPTION" | "TEACHER", n = role.toLowerCase()) => db.user.create({ data: { tenantId, role, name: `${tag}-${n}`, email: email(n), passwordHash: "x", mustChangePassword: false } });
const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof WorkerError ? e.message : `OTRO:${String(e)}`; } };

run("V2-20: gestión de trabajadores (editar, contraseña, eliminar) y ajustes de tiempo", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [], maxUsers: 20, priceCents: 0 } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: [] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: [] } })).id;
    owner = (await mk(A, "OWNER")).id; ownerB = (await mk(B, "OWNER")).id;
  });
  afterAll(async () => {
    const ids = [A, B];
    await db.auditLog.deleteMany({ where: { tenantId: { in: ids } } });
    await db.cashRegisterSession.deleteMany({ where: { tenantId: { in: ids } } });
    await db.userPermission.deleteMany({ where: { tenantId: { in: ids } } });
    await db.playgroundSettings.deleteMany({ where: { tenantId: { in: ids } } });
    await db.user.deleteMany({ where: { tenantId: { in: ids } } });
    await db.tenant.deleteMany({ where: { id: { in: ids } } });
    await db.plan.deleteMany({ where: { id: planId } });
  });

  it("editar: cambia correo (cierra sesiones), rechaza duplicados y nunca toca otro establecimiento", async () => {
    const w = await mk(A, "RECEPTION"), other = await mk(A, "TEACHER"), foreign = await mk(B, "RECEPTION");
    const ne = email("nuevo");
    const r = await updateWorker(A, owner, { id: w.id, name: "Nuevo Nombre", email: ne });
    expect(r.emailChanged).toBe(true);
    const after = await db.user.findFirstOrThrow({ where: { id: w.id } });
    expect(after.email).toBe(ne); expect(after.sessionVersion).toBe(w.sessionVersion + 1);
    expect(await err(updateWorker(A, owner, { id: w.id, name: "X Y", email: other.email }))).toBe("Ese correo ya está registrado");
    expect(await err(updateWorker(A, owner, { id: w.id, name: "X Y", email: foreign.email }))).toBe("Ese correo ya está registrado");   // único en todo el sistema
    expect(await err(updateWorker(A, owner, { id: foreign.id, name: "Hack", email: email("h") }))).toBe("Trabajador no encontrado");
    expect((await db.user.findFirstOrThrow({ where: { id: foreign.id } })).name).toBe(foreign.name);
    const same = await updateWorker(A, owner, { id: w.id, name: "Otro Nombre", email: ne });          // mismo correo: no cierra sesiones
    expect(same.emailChanged).toBe(false);
    expect((await db.user.findFirstOrThrow({ where: { id: w.id } })).sessionVersion).toBe(after.sessionVersion);
  });

  it("no se edita ni se restablece a uno mismo ni al propietario", async () => {
    const adm = await mk(A, "ADMIN");
    expect(await err(updateWorker(A, adm.id, { id: adm.id, name: "Yo Mismo", email: email("y") }))).toMatch(/propia cuenta/);
    expect(await err(resetWorkerPassword(A, adm.id, owner, null))).toMatch(/propietario/);
    expect(await err(removeWorker(A, adm.id, adm.id))).toMatch(/propia cuenta/);
    expect(await err(removeWorker(A, adm.id, owner))).toMatch(/propietario/);
  });

  it("contraseña: temporal o indicada, fuerza cambio, cierra sesiones y desbloquea", async () => {
    const w = await db.user.create({ data: { tenantId: A, role: "RECEPTION", name: `${tag}-pw`, email: email("pw"), passwordHash: "x", mustChangePassword: false, failedLogins: 7, lockedUntil: new Date(Date.now() + 3_600_000) } });
    const gen = await resetWorkerPassword(A, owner, w.id, null);
    expect(gen.tempPassword).toMatch(/^.{16}$/);
    let u = await db.user.findFirstOrThrow({ where: { id: w.id } });
    expect(await verifyPassword(gen.tempPassword!, u.passwordHash)).toBe(true);
    expect(u).toMatchObject({ mustChangePassword: true, failedLogins: 0, lockedUntil: null, sessionVersion: w.sessionVersion + 1 });
    const own = await resetWorkerPassword(A, owner, w.id, "Clave-elegida-2026");
    expect(own.tempPassword).toBeNull();
    u = await db.user.findFirstOrThrow({ where: { id: w.id } });
    expect(await verifyPassword("Clave-elegida-2026", u.passwordHash)).toBe(true);
    expect(await err(resetWorkerPassword(B, ownerB, w.id, null))).toBe("Trabajador no encontrado");      // otro establecimiento
  });

  it("eliminar sin historial = borrado definitivo (y sus permisos/invitaciones)", async () => {
    const w = await mk(A, "TEACHER");
    await db.userPermission.create({ data: { tenantId: A, userId: w.id, permission: "reports:view", effect: "GRANT", createdById: owner } });
    expect(await workerHistoryTables(db as never, w.id)).toEqual([]);
    const r = await removeWorker(A, owner, w.id);
    expect(r.mode).toBe("DELETED");
    expect(await db.user.findFirst({ where: { id: w.id } })).toBeNull();
    expect(await db.userPermission.count({ where: { userId: w.id } })).toBe(0);
  });

  it("eliminar con historial = baja: correo liberado, sin acceso, historial intacto, correo reutilizable", async () => {
    const w = await mk(A, "RECEPTION"), original = w.email;
    await db.auditLog.create({ data: { tenantId: A, actorId: w.id, action: "test.history", entity: "Test" } });
    expect(await workerHistoryTables(db as never, w.id)).toContain("AuditLog");
    const r = await removeWorker(A, owner, w.id);
    expect(r.mode).toBe("RETIRED"); expect(r.historyTables).toContain("AuditLog");
    const u = await db.user.findFirstOrThrow({ where: { id: w.id } });
    expect(u.isActive).toBe(false); expect(isRetiredEmail(u.email)).toBe(true); expect(u.sessionVersion).toBe(w.sessionVersion + 1);
    expect(await verifyPassword("x", u.passwordHash)).toBe(false);
    expect(await db.auditLog.count({ where: { actorId: w.id } })).toBe(1);
    const again = await db.user.create({ data: { tenantId: A, role: "TEACHER", name: "Reemplazo", email: original, passwordHash: "x" } });   // el correo ya se puede reutilizar
    expect(again.email).toBe(original);
    expect(await err(removeWorker(A, owner, w.id))).toMatch(/ya fue dada de baja/);
    expect(await err(updateWorker(A, owner, { id: w.id, name: "Zombi X", email: email("z") }))).toMatch(/dada de baja/);
  });

  it("no elimina a quien tiene un turno de caja abierto; otro establecimiento no puede eliminar", async () => {
    const w = await mk(A, "RECEPTION");
    const shift = await db.cashRegisterSession.create({ data: { tenantId: A, openedById: w.id, openingBalanceCents: 1000, status: "OPEN" } });
    expect(await err(removeWorker(A, owner, w.id))).toMatch(/turno de caja abierto/);
    expect(await err(removeWorker(B, ownerB, w.id))).toBe("Trabajador no encontrado");
    expect(await db.user.findFirst({ where: { id: w.id } })).not.toBeNull();
    await db.cashRegisterSession.deleteMany({ where: { id: shift.id } });
  });

  it("ajustes de tiempo: se guardan por establecimiento y se leen al instante", async () => {
    await saveTimeSettings(A, owner, { warningMinutes: 10, graceMinutes: 15 }, false);
    expect(await getTimeSettings(A)).toMatchObject({ warningMinutes: 10, graceMinutes: 15, soundEnabled: false });
    expect(await getTimeSettings(B)).toMatchObject({ configured: false });          // B no se ve afectado
    await saveTimeSettings(A, owner, { warningMinutes: 5, graceMinutes: 0 }, true);
    expect(await getTimeSettings(A)).toMatchObject({ warningMinutes: 5, graceMinutes: 0 });
  });
});
