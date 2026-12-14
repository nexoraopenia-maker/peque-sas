import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { globalSearch } from "@/lib/search/global";

// Búsqueda global (6c). Contra la base de pruebas (RUN_REMOTE_TESTS=1).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__gs_${Date.now()}`;
let planId = "", A = "", B = "", C = "";
const user = (role: "OWNER" | "ADMIN" | "RECEPTION" | "TEACHER" | "SUPERADMIN", tenantId: string | null, modules: string[]) => ({ role, tenantId, tenant: tenantId ? { modules } : null });
const ALL = ["PLAYGROUND", "DAYCARE", "RESERVATIONS"];

run("búsqueda global (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    const mk = async (s: string, modules: string[]) => (await db.tenant.create({ data: { name: `${tag}-${s}`, businessType: "t", planId, modules } })).id;
    A = await mk("A", ALL); B = await mk("B", ALL); C = await mk("C", ["PLAYGROUND"]);
    const family = async (t: string, child: string, guardian: string, phone: string) => {
      const g = (await db.guardian.create({ data: { tenantId: t, fullName: guardian, dni: `7${Math.floor(Math.random() * 1e7)}`, phone, phoneDigits: phone } })).id;
      const c = (await db.child.create({ data: { tenantId: t, fullName: child } })).id;
      await db.childGuardian.create({ data: { tenantId: t, childId: c, guardianId: g, canPickup: true } });
    };
    await family(A, "Luis Pérez Soto", "Rosa Pérez", "987111222"); await family(A, "Lucía Gómez", "Ana Gómez", "987333444");
    await family(B, "Luis Pérez Ajeno", "Rosa Ajena", "987111222"); await family(C, "Luis Pérez de C", "Rosa C", "987111222");
    const owner = (await db.user.create({ data: { email: `${tag}@example.test`, name: "o", role: "OWNER", tenantId: A, passwordHash: "x" } })).id;
    const resv = (t: string, name: string, phone: string | null, date: string) => db.reservation.create({ data: { tenantId: t, serviceType: "CUMPLEANOS", contactName: name, contactPhone: phone, date, startTime: "10:00", endTime: "12:00", attendees: 10, totalAmountCents: 0, createdById: owner } });
    await resv(A, "María Pérez", "999888777", "2027-03-01"); await resv(A, "Otro Cliente", "955000111", "2027-03-02"); await resv(B, "María Pérez", "999888777", "2027-03-01"); await resv(C, "Pérez en C", null, "2027-03-01");
    for (let i = 0; i < 9; i++) await resv(A, `Fiesta Muchos ${i}`, null, `2027-04-0${i + 1}`);
  }, 120000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B, C] } } };
    for (const m of ["reservation", "childGuardian", "guardian", "child", "user"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.tenant.deleteMany({ where: { id: { in: [A, B, C] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("encuentra familias y reservas de SU establecimiento sin tildes ni mayúsculas, y nunca las de otro", async () => {
    const r = await globalSearch(user("OWNER", A, ALL), "perez");
    expect(r.tooShort).toBe(false);
    expect(r.families.map((f) => f.label)).toEqual(["Luis Pérez Soto"]);
    expect(r.families[0]).toMatchObject({ sub: "Rosa Pérez", href: "/families?q=Luis%20P%C3%A9rez%20Soto" });
    expect(r.reservations.map((x) => x.label)).toEqual(["María Pérez · Cumpleaños"]);
    expect(r.reservations[0]!.href).toMatch(/^\/reservations\/[\w-]+$/);
    // lo de B y C jamás aparece
    expect(JSON.stringify(r)).not.toMatch(/Ajeno|Ajena|de C|en C/);
    const b = await globalSearch(user("OWNER", B, ALL), "perez");
    expect(b.families.map((f) => f.label)).toEqual(["Luis Pérez Ajeno"]);
  });
  it("busca por teléfono del apoderado y por teléfono de la reserva (solo dígitos)", async () => {
    expect((await globalSearch(user("ADMIN", A, ALL), "987333444")).families.map((f) => f.label)).toEqual(["Lucía Gómez"]);
    expect((await globalSearch(user("ADMIN", A, ALL), "999888")).reservations.map((x) => x.label)).toEqual(["María Pérez · Cumpleaños"]);
    expect((await globalSearch(user("ADMIN", A, ALL), "Ana Gomez")).families.map((f) => f.label)).toEqual(["Lucía Gómez"]);                     // por el apoderado, sin tilde
  });
  it("sin el módulo de reservas no se buscan reservas; con rol sin permiso tampoco; SUPERADMIN y cuentas sin establecimiento no buscan", async () => {
    const c = await globalSearch(user("OWNER", C, ["PLAYGROUND"]), "perez");
    expect(c.reservations).toEqual([]); expect(c.families.map((f) => f.label)).toEqual(["Luis Pérez de C"]);
    expect((await globalSearch(user("TEACHER", A, ALL), "perez")).reservations.length).toBe(1);                        // el docente tiene lectura de reservas y de familias
    const sa = await globalSearch(user("SUPERADMIN", null, []), "perez");
    expect(sa).toEqual({ families: [], reservations: [], tooShort: false });
    expect((await globalSearch(user("OWNER", null, []), "perez")).families).toEqual([]);
  });
  it("exige al menos 2 caracteres, limita los resultados y no se rompe con comodines ni comillas", async () => {
    expect(await globalSearch(user("OWNER", A, ALL), "p")).toEqual({ families: [], reservations: [], tooShort: true });
    expect((await globalSearch(user("OWNER", A, ALL), "   ")).tooShort).toBe(true);
    expect((await globalSearch(user("OWNER", A, ALL), "fiesta muchos")).reservations).toHaveLength(6);                  // tope de 6
    for (const q of ["%%", "_", "' OR 1=1 --", "\\", "a'b\"c", "x".repeat(500)]) { const r = await globalSearch(user("OWNER", A, ALL), q); expect(r.families.length + r.reservations.length).toBeLessThanOrEqual(12); }
    expect((await globalSearch(user("OWNER", A, ALL), "%%")).reservations).toEqual([]);                                // el comodín no coincide con todo
  });
});
