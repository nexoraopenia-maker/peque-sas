import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { saveTimeSettings } from "@/lib/playground/settings";
import { db } from "@/lib/db";
import { insertSessionIfCapacity } from "@/lib/playground/checkin";
import { BillingError, checkoutPlayground, openCashSession, quotePlayground } from "@/lib/billing/service";
import { searchChildIds } from "@/lib/search/children";
import { extendSession } from "@/lib/playground/extend";

// Contra la base de pruebas (RUN_REMOTE_TESTS=1; la salvaguarda solo permite una base local o de desarrollo).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
vi.setConfig({ testTimeout: 90_000 });
const tag = `__se_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", rate30 = "", rate60 = "", rateOff = "", rateB = "";
const key = () => `${tag}-${Math.random().toString(36).slice(2)}`;
const mkChild = (tenantId: string, name: string) => db.child.create({ data: { tenantId, fullName: name } });
async function mkFamily(tenantId: string, child: string, guardian: string, dni: string | null, phone: string | null) {
  const c = await mkChild(tenantId, child);
  const g = await db.guardian.create({ data: { tenantId, fullName: guardian, dni, phone, phoneDigits: phone ? `51${phone}` : null } });
  await db.childGuardian.create({ data: { tenantId, childId: c.id, guardianId: g.id, canPickup: true } });
  return { child: c.id, guardian: g.id };
}
async function openSession(tenantId: string, userId: string, childId: string, rateId: string, minutes: number, price: number, bracelet: string, minutesAgo = 0) {
  const id = await insertSessionIfCapacity(db, { tenantId, childId, rateId, braceletCode: bracelet, userId, contractedMinutes: minutes, basePriceCents: price, extraMinuteCents: 40 });
  if (minutesAgo) await db.playgroundSession.update({ where: { id: id! }, data: { checkInAt: new Date(Date.now() - minutesAgo * 60_000) } });
  return id!;
}

run("Fase 2b: búsqueda de familias y ampliación de tiempo", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "a", role: "OWNER", tenantId: A, passwordHash: "x", mustChangePassword: false } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "OWNER", tenantId: B, passwordHash: "x", mustChangePassword: false } })).id;
    rate30 = (await db.playgroundRate.create({ data: { tenantId: A, name: "30 min", minutes: 30, priceCents: 1000, extraMinuteCents: 40 } })).id;
    rate60 = (await db.playgroundRate.create({ data: { tenantId: A, name: "1 hora", minutes: 60, priceCents: 1800, extraMinuteCents: 40 } })).id;
    rateOff = (await db.playgroundRate.create({ data: { tenantId: A, name: "inactiva", minutes: 15, priceCents: 500, isActive: false } })).id;
    rateB = (await db.playgroundRate.create({ data: { tenantId: B, name: "de B", minutes: 30, priceCents: 777 } })).id;
    await mkFamily(A, "Sebastián Núñez", "Lucía Quispe", "45678912", "987654321");
    await mkFamily(A, "Mateo Ramos", "Rosa Huamán", "11111111", "900000001");
    await mkFamily(A, "Mateo Torres", "Carlos Torres", "22222222", "900000002");
    await mkFamily(A, "Valentina 100%_ok", "Ana Flores", null, null);
    await mkFamily(B, "Sebastián Núñez (de B)", "Apoderado B", "45678912", "987654321");
    for (let i = 0; i < 12; i++) await mkFamily(A, `Camila Prueba ${String(i).padStart(2, "0")}`, `Apoderado Cam ${i}`, null, null);
  }, 120_000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    await db.auditLog.deleteMany({ where: { OR: [{ tenantId: { in: [A, B] } }, { actorId: { in: [uA, uB] } }] } });
    for (const m of ["pickupEvent", "saleRefund", "cashMovement", "salePayment", "saleArea", "saleItem", "sale", "prepaidLedger", "playgroundExtension", "playgroundSettings", "accountLine", "account", "playgroundConsumption", "playgroundSession", "cashRegisterSession", "playgroundRate", "childGuardian", "child", "guardian"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.user.deleteMany(w); await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120_000);

  describe("búsqueda", () => {
    const names = async (tenant: string, q: string, o = { limit: 50 }) => {
      const r = await searchChildIds(tenant, q, o);
      if (!r) return null;
      const rows = await db.child.findMany({ where: { id: { in: r.ids }, tenantId: tenant } });
      return { names: r.ids.map((id) => rows.find((x) => x.id === id)!.fullName), total: r.total };
    };
    it("ignora tildes y mayúsculas, en ambos sentidos", async () => {
      expect((await names(A, "sebastian"))!.names).toEqual(["Sebastián Núñez"]);
      expect((await names(A, "SEBASTIÁN nunez"))!.names).toEqual(["Sebastián Núñez"]);
      expect((await names(A, "núñez"))!.names).toEqual(["Sebastián Núñez"]);
    });
    it("todas las palabras deben coincidir, en el menor o en el apoderado", async () => {
      expect((await names(A, "mateo"))!.names.sort()).toEqual(["Mateo Ramos", "Mateo Torres"]);
      expect((await names(A, "mateo ramos"))!.names).toEqual(["Mateo Ramos"]);
      expect((await names(A, "mateo rosa"))!.names).toEqual(["Mateo Ramos"]); // «rosa» es la apoderada de Mateo Ramos
      expect((await names(A, "mateo carlos"))!.names).toEqual(["Mateo Torres"]);
      expect((await names(A, "mateo zzz"))!.names).toEqual([]);
    });
    it("busca por apoderado, DNI y teléfono", async () => {
      expect((await names(A, "lucía"))!.names).toEqual(["Sebastián Núñez"]);
      expect((await names(A, "45678912"))!.names).toEqual(["Sebastián Núñez"]);
      expect((await names(A, "987654"))!.names).toEqual(["Sebastián Núñez"]);
      expect((await names(A, "900000002"))!.names).toEqual(["Mateo Torres"]);
    });
    it("aislamiento: el mismo DNI y nombre en otro establecimiento no aparece", async () => {
      expect((await names(A, "45678912"))!.names).toEqual(["Sebastián Núñez"]);
      expect((await names(B, "45678912"))!.names).toEqual(["Sebastián Núñez (de B)"]);
      expect((await names(B, "mateo"))!.names).toEqual([]);
    });
    it("los comodines escritos por el usuario se buscan literalmente", async () => {
      expect((await names(A, "100%"))!.names).toEqual(["Valentina 100%_ok"]);
      expect((await names(A, "%_"))!.names).toEqual(["Valentina 100%_ok"]);
      expect((await names(A, "__"))!.names).toEqual([]); // dos guiones bajos NO son «cualquier carácter»
      expect(await names(A, "%%")).not.toBeNull();
    });
    it("texto malicioso no rompe la consulta ni filtra otros datos", async () => {
      expect((await names(A, "x' OR '1'='1"))!.names).toEqual([]);
      expect((await names(A, `"; DROP TABLE "Child"; --`))!.names).toEqual([]);
      expect((await db.child.count({ where: { tenantId: A } }))).toBeGreaterThan(10);
    });
    it("una sola letra no consulta; paginación con total", async () => {
      expect(await searchChildIds(A, "a", { limit: 8 })).toBeNull();
      const p1 = (await searchChildIds(A, "camila", { limit: 5, offset: 0 }))!, p3 = (await searchChildIds(A, "camila", { limit: 5, offset: 10 }))!;
      expect(p1.total).toBe(12); expect(p1.ids).toHaveLength(5); expect(p3.ids).toHaveLength(2);
      expect(new Set([...p1.ids, ...p3.ids]).size).toBe(7);
    });
  });

  describe("extender tiempo", () => {
    it("recalcula el cobro: sin ampliar habría exceso; ampliando, el total es el de las dos tarifas", async () => {
      // V2-16: la tolerancia por defecto es de 5 min; esta prueba verifica el cálculo SIN tolerancia, así que la fija en 0
      await saveTimeSettings(A, uA, { warningMinutes: 5, graceMinutes: 0 }, true);
      const c = await mkChild(A, "ext1");
      const id = await openSession(A, uA, c.id, rate30, 30, 1000, "E1", 44.5); // 14,5 min de exceso: cada minuto iniciado se cobra → 15
      expect((await quotePlayground(A, id)).totalCents).toBe(1000 + 15 * 40); // 15 min excedidos
      const r = await extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: key() });
      expect(r).toMatchObject({ duplicate: false, contractedMinutes: 60, basePriceCents: 2000, minutes: 30, priceCents: 1000 });
      const q = await quotePlayground(A, id);
      expect(q.totalCents).toBe(2000); expect(q.extraMinutes).toBe(0);
      expect(q.items[0]!.description).toBe("Tarifa 60 min (incluye +30 min ampliados)");
      const s = await db.playgroundSession.findFirstOrThrow({ where: { id } });
      expect([s.contractedMinutes, s.basePriceCents]).toEqual([60, 2000]);
      expect((await db.auditLog.findMany({ where: { tenantId: A, action: "playground.extend", entityId: id } })).length).toBe(1);
    });
    it("la venta de salida refleja el cobro recalculado y la sesión no se puede ampliar después", async () => {
      await openCashSession(A, uA, 0);
      const c = await mkChild(A, "ext2");
      const id = await openSession(A, uA, c.id, rate30, 30, 1000, "E2", 10);
      await extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate60, idempotencyKey: key() });
      const r = await checkoutPlayground({ tenantId: A, userId: uA, sessionId: id, pay: { first: "EFECTIVO", firstAmountCents: null }, pickup: { kind: "GUARDIAN", refId: "x", name: "Mamá" } });
      expect(r.totalCents).toBe(1000 + 1800);
      const sale = await db.sale.findFirstOrThrow({ where: { id: r.saleId, tenantId: A }, include: { items: true } });
      expect(sale.items.reduce((n, i) => n + i.totalCents, 0)).toBe(2800);
      await expect(extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: key() })).rejects.toThrow(/no está abierta/);
    });
    it("idempotente: el mismo envío dos veces (o a la vez) suma UNA sola ampliación", async () => {
      const c = await mkChild(A, "ext3");
      const id = await openSession(A, uA, c.id, rate30, 30, 1000, "E3");
      const k = key();
      const [x, y] = await Promise.all([extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: k }), extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: k })]);
      expect([x.duplicate, y.duplicate].sort()).toEqual([false, true]);
      const again = await extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: k });
      expect(again.duplicate).toBe(true);
      const s = await db.playgroundSession.findFirstOrThrow({ where: { id } });
      expect([s.contractedMinutes, s.basePriceCents]).toEqual([60, 2000]);
      expect(await db.playgroundExtension.count({ where: { sessionId: id } })).toBe(1);
    });
    it("varias ampliaciones con claves distintas se acumulan", async () => {
      const c = await mkChild(A, "ext4");
      const id = await openSession(A, uA, c.id, rate30, 30, 1000, "E4");
      for (let i = 0; i < 3; i++) await extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: key() });
      const s = await db.playgroundSession.findFirstOrThrow({ where: { id } });
      expect([s.contractedMinutes, s.basePriceCents]).toEqual([120, 4000]);
    });
    it("rechaza tarifas inactivas, de otro establecimiento, sesiones ajenas y el tope de 12 horas", async () => {
      const c = await mkChild(A, "ext5");
      const id = await openSession(A, uA, c.id, rate30, 30, 1000, "E5");
      await expect(extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rateOff, idempotencyKey: key() })).rejects.toThrow(/Tarifa no válida/);
      await expect(extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rateB, idempotencyKey: key() })).rejects.toThrow(/Tarifa no válida/);
      await expect(extendSession({ tenantId: B, userId: uB, sessionId: id, rateId: rateB, idempotencyKey: key() })).rejects.toThrow(/no está abierta/); // la sesión es de A
      await expect(extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: "x" })).rejects.toBeInstanceOf(BillingError);
      await db.playgroundSession.update({ where: { id }, data: { contractedMinutes: 710 } });
      await expect(extendSession({ tenantId: A, userId: uA, sessionId: id, rateId: rate30, idempotencyKey: key() })).rejects.toThrow(/12 horas/);
      expect(await db.playgroundExtension.count({ where: { sessionId: id } })).toBe(0);
    });
    it("una clave de idempotencia de otra sesión no se reutiliza", async () => {
      const c1 = await mkChild(A, "ext6a"), c2 = await mkChild(A, "ext6b");
      const s1 = await openSession(A, uA, c1.id, rate30, 30, 1000, "E6A"), s2 = await openSession(A, uA, c2.id, rate30, 30, 1000, "E6B");
      const k = key();
      await extendSession({ tenantId: A, userId: uA, sessionId: s1, rateId: rate30, idempotencyKey: k });
      await expect(extendSession({ tenantId: A, userId: uA, sessionId: s2, rateId: rate30, idempotencyKey: k })).rejects.toThrow(/Solicitud inválida/);
      expect((await db.playgroundSession.findFirstOrThrow({ where: { id: s2 } })).contractedMinutes).toBe(30);
    });
  });
});
