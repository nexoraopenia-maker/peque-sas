import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { auditChange } from "@/lib/audit";
import { loadOverrides, loadOverridesMany } from "@/lib/rbac/overrides";
import { setUserPermissions, userPermissionState } from "@/lib/rbac/user-permissions";
import { effectivePermissions, hasPermission, tenantCan } from "@/lib/rbac/permissions";

// V2-8: permisos por usuario y auditoría con valores anteriores y nuevos, contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__sec_${Date.now()}`;
let planId = "", A = "", B = "", owner = "", admin = "", recep = "", teacher = "", ownerB = "", recepB = "";
const asOwner = () => ({ id: owner, role: "OWNER" as const });
const mkUser = (tenantId: string, name: string, role: string) => db.user.create({ data: { email: `${tag}-${name}@example.test`, name, role: role as never, tenantId, passwordHash: "x" } }).then((u) => u.id);
const diffsOf = (auditLogId: string) => db.auditDiff.findMany({ where: { auditLogId }, orderBy: { field: "asc" } });

run("V2-8: permisos por usuario y auditoría (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "REPORTS", "POS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND"] } })).id;
    owner = await mkUser(A, "owner", "OWNER"); admin = await mkUser(A, "admin", "ADMIN"); recep = await mkUser(A, "recep", "RECEPTION"); teacher = await mkUser(A, "teacher", "TEACHER");
    ownerB = await mkUser(B, "ownerb", "OWNER"); recepB = await mkUser(B, "recepb", "RECEPTION");
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    await db.auditDiff.deleteMany(w); await db.userPermission.deleteMany(w); await db.auditLog.deleteMany(w);
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("sin excepciones el usuario tiene exactamente los permisos de su rol", async () => {
    expect(await loadOverrides(A, recep)).toEqual([]);
    expect(hasPermission("RECEPTION", "cash:use", await loadOverrides(A, recep))).toBe(true);
    expect(tenantCan("RECEPTION", ["PLAYGROUND", "REPORTS"], "reports:view", await loadOverrides(A, recep))).toBe(false);
  });

  it("el propietario quita y concede permisos a un trabajador: rige de inmediato y queda auditado con valor anterior y nuevo", async () => {
    const r = await setUserPermissions({ tenantId: A, actor: asOwner(), userId: recep, desired: { "cash:use": "DENY", "reports:view": "GRANT" } });
    expect(r.changes).toBe(2);
    const ov = await loadOverrides(A, recep);
    expect(hasPermission("RECEPTION", "cash:use", ov)).toBe(false);
    expect(tenantCan("RECEPTION", ["PLAYGROUND", "REPORTS"], "reports:view", ov)).toBe(true);
    expect(tenantCan("RECEPTION", ["PLAYGROUND"], "reports:view", ov)).toBe(false);                      // sin el módulo, la concesión no abre nada
    const log = await db.auditLog.findFirstOrThrow({ where: { tenantId: A, action: "user.permissions", entityId: recep }, orderBy: { createdAt: "desc" } });
    expect(log.actorId).toBe(owner);
    expect((await diffsOf(log.id)).map((d) => [d.field, d.beforeValue, d.afterValue])).toEqual([["cash:use", null, "Quitar"], ["reports:view", null, "Permitir"]]);
    // guardar lo mismo no repite el registro
    const again = await setUserPermissions({ tenantId: A, actor: asOwner(), userId: recep, desired: { "cash:use": "DENY", "reports:view": "GRANT" } });
    expect(again.changes).toBe(0);
    expect(await db.auditLog.count({ where: { tenantId: A, action: "user.permissions", entityId: recep } })).toBe(1);
    // cambiar una y volver a «según su rol» la otra
    const third = await setUserPermissions({ tenantId: A, actor: asOwner(), userId: recep, desired: { "cash:use": "DENY", "reports:view": "DEFAULT" } });
    expect(third.changes).toBe(1);
    expect((await loadOverrides(A, recep)).map((o) => o.permission)).toEqual(["cash:use"]);
    const log3 = await db.auditLog.findFirstOrThrow({ where: { tenantId: A, action: "user.permissions", entityId: recep }, orderBy: { createdAt: "desc" } });
    expect((await diffsOf(log3.id)).map((d) => [d.field, d.beforeValue, d.afterValue])).toEqual([["reports:view", "Permitir", null]]);
    await setUserPermissions({ tenantId: A, actor: asOwner(), userId: recep, desired: {} });             // todo vuelve al rol
    expect(await loadOverrides(A, recep)).toEqual([]);
    expect(effectivePermissions("RECEPTION", await loadOverrides(A, recep))).toEqual(effectivePermissions("RECEPTION"));
  });

  it("validaciones en servidor: uno mismo, el propietario, otro establecimiento, permisos de administración, redundantes y desconocidos", async () => {
    const set = (userId: string, desired: Record<string, "GRANT" | "DENY" | "DEFAULT">, actor: { id: string; role: "OWNER" | "ADMIN" } = asOwner()) => setUserPermissions({ tenantId: A, actor, userId, desired });
    await expect(set(owner, { "cash:use": "DENY" })).rejects.toThrow(/tus propios permisos/);
    await expect(set(admin, { "cash:use": "DENY" }, { id: admin, role: "ADMIN" })).rejects.toThrow(/tus propios permisos/);
    await expect(set("no-existe", {})).rejects.toThrow(/no encontrado/);
    await expect(set(recepB, { "cash:use": "DENY" })).rejects.toThrow(/no encontrado/);                  // trabajador de otro establecimiento: mismo mensaje
    await expect(set(recep, { "users:manage": "GRANT" })).rejects.toThrow(/solo lo tiene el propietario/);
    await expect(set(recep, { "settings:manage": "GRANT" })).rejects.toThrow(/no se puede conceder/);
    await expect(set(recep, { "cash:use": "GRANT" })).rejects.toThrow(/ya incluye/);
    await expect(set(recep, { "reports:view": "DENY" })).rejects.toThrow(/no incluye/);
    await expect(set(recep, { "inventada:cosa": "GRANT" })).rejects.toThrow(/desconocido/);
    await expect(set(recep, { "cash:use": "TAL" as never })).rejects.toThrow(/inválido/);
    // nada de lo rechazado dejó filas ni auditoría
    expect(await db.userPermission.count({ where: { tenantId: { in: [A, B] } } })).toBe(0);
    // un administrador no puede conceder lo que no tiene (aunque llegara a ejecutar la función)
    await expect(set(teacher, { "reports:view": "GRANT" }, { id: admin, role: "ADMIN" })).resolves.toBeTruthy();      // el administrador SÍ tiene reports:view
    await expect(set(teacher, { "memberships:manage": "GRANT" }, { id: recep, role: "ADMIN" })).resolves.toBeTruthy();
    await setUserPermissions({ tenantId: A, actor: asOwner(), userId: teacher, desired: {} });
    const lowActor = { id: recep, role: "RECEPTION" as never };
    await expect(setUserPermissions({ tenantId: A, actor: lowActor, userId: teacher, desired: { "reports:view": "GRANT" } })).rejects.toThrow(/tú no lo tienes/);
    const st = await userPermissionState(A, teacher);
    expect(st?.user.role).toBe("TEACHER"); expect(await userPermissionState(A, recepB)).toBeNull();
  });

  it("la base protege las tablas aunque el código falle: efecto, unicidad, mismo establecimiento, longitudes e inmutabilidad", async () => {
    const mk = (o: Record<string, unknown>) => db.userPermission.create({ data: { tenantId: A, userId: recep, permission: "cash:use", effect: "DENY", createdById: owner, ...o } as never });
    await expectDbRejection(mk({ effect: "ALLOW" }), /CHECK/i);
    await expectDbRejection(mk({ permission: "MAL" }), /CHECK/i);
    await mk({});
    await expectDbRejection(mk({}), /UNIQUE/i);
    await expectDbRejection(mk({ userId: recepB, permission: "pos:use" }), /no pertenece al establecimiento/i);       // usuario de otro establecimiento
    await db.userPermission.deleteMany({ where: { tenantId: A } });
    const log = await db.auditLog.create({ data: { tenantId: A, actorId: owner, action: "test.diff" } });
    const d = await db.auditDiff.create({ data: { tenantId: A, auditLogId: log.id, entity: "X", field: "f", beforeValue: "a", afterValue: "b" } });
    await expectDbRejection(db.auditDiff.update({ where: { id: d.id }, data: { afterValue: "c" } }), /no se edita/i);
    await expectDbRejection(db.auditDiff.create({ data: { tenantId: A, auditLogId: log.id, entity: "X", field: "f", afterValue: "x".repeat(501) } }), /CHECK/i);
    await expectDbRejection(db.auditDiff.create({ data: { tenantId: A, auditLogId: "no-existe", entity: "X", field: "f" } }), /FOREIGN/i);
  });

  it("auditChange: guarda solo lo que cambió, enmascara secretos y datos de salud, y no registra si no hay cambios", async () => {
    const none = await auditChange({ tenantId: A, actorId: owner, action: "test.none", entity: "Thing", entityId: "t1", before: { a: 1 }, after: { a: 1 } });
    expect(none.id).toBeNull(); expect(await db.auditLog.count({ where: { tenantId: A, action: "test.none" } })).toBe(0);
    const r = await auditChange({ tenantId: A, actorId: owner, action: "test.change", entity: "Thing", entityId: "t1", before: { name: "A", sunatToken: "TOKEN-VIEJO", allergies: "maní", priceCents: 100 }, after: { name: "B", sunatToken: "TOKEN-NUEVO", allergies: "lácteos", priceCents: 100 } });
    expect(r.id).not.toBeNull();
    const rows = await diffsOf(r.id!);
    expect(rows.map((x) => x.field)).toEqual(["allergies", "name", "sunatToken"]);                       // priceCents no cambió
    const raw = JSON.stringify(rows) + JSON.stringify(await db.auditLog.findFirstOrThrow({ where: { id: r.id! } }));
    for (const leaked of ["TOKEN-VIEJO", "TOKEN-NUEVO", "maní", "lácteos"]) expect(raw).not.toContain(leaked);
    expect(rows.find((x) => x.field === "name")).toMatchObject({ beforeValue: "A", afterValue: "B", entityId: "t1", entity: "Thing" });
    const forced = await auditChange({ tenantId: A, actorId: owner, action: "test.forced", entity: "Thing", before: { a: 1 }, after: { a: 1 }, always: true });
    expect(forced.id).not.toBeNull(); expect(await diffsOf(forced.id!)).toEqual([]);
  });

  it("aislamiento: las excepciones y los detalles de auditoría de un establecimiento no se ven desde otro", async () => {
    await setUserPermissions({ tenantId: B, actor: { id: ownerB, role: "OWNER" }, userId: recepB, desired: { "cash:use": "DENY" } });
    expect((await loadOverridesMany(A, [recep, recepB])).size).toBe(0);                                  // pedir un usuario ajeno con el tenant propio no devuelve nada
    expect((await loadOverridesMany(B, [recepB])).get(recepB)).toEqual([{ permission: "cash:use", effect: "DENY" }]);
    expect(await loadOverrides(A, recepB)).toEqual([]);
    expect(await db.auditDiff.count({ where: { tenantId: A, entityId: recepB } })).toBe(0);
  });
});
