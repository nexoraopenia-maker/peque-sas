import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { BillingError } from "@/lib/billing/service";
import { createDemoTenant } from "@/lib/superadmin/demo";
import { convertDemoToReal, previewDemoConversion } from "@/lib/superadmin/convert";
import { createClient } from "@/lib/superadmin/onboarding";
import { setTenantModules } from "@/lib/superadmin/modules";
import { seedDemoMenu } from "@/lib/menu/demo";
import { deleteProduct, deletionBlockers, previewSampleCatalog, purgeSampleCatalog } from "@/lib/inventory/delete";
import { saveSunatConfig } from "@/lib/sunat/config";
import { EXPLICIT_MODULES, moduleSet, tenantHasModule } from "@/lib/plans/modules";
import { limaDate } from "@/lib/utils/date";
import { cleanup } from "../e2e/support/db";

// V2-16 contra la base de pruebas (RUN_REMOTE_TESTS=1; la salvaguarda solo permite local o desarrollo).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
vi.setConfig({ testTimeout: 180_000 });
const tag = `__v216_${Date.now()}`;
const startedAt = new Date().toISOString();
let SA = "", seq = 0;
const email = (n: string) => `${tag}-${n}-${++seq}@example.test`;
const inTen = limaDate(new Date(Date.now() + 10 * 86_400_000));
const MODS = ["PLAYGROUND", "RESERVATIONS", "INVENTORY", "POS", "EXPENSES", "REPORTS", "STAFF"];
const demoIn = (over: Record<string, unknown> = {}) => ({ extraRoles: ["RECEPTION", "TEACHER", "ADMIN"], name: `${tag} Demo ${++seq}`, businessType: "ludoteca", adminEmail: email("adm"), adminName: "Admin Demo", modules: MODS, expiresAt: inTen, maxUsers: 5, ...over });
const clientIn = (over: Record<string, unknown> = {}) => ({ name: `${tag} Cliente ${++seq}`, businessType: "ludoteca", ownerName: "Dueña Real", ownerEmail: email("own"), planMode: "CUSTOM", customPrice: "120", customPeriodDays: "30", customMaxUsers: "4", modules: ["PLAYGROUND", "ACCOUNTS", "INVENTORY", "POS", "MENU"], ...over });
const lastAudit = (action: string) => db.auditLog.findFirst({ where: { action, createdAt: { gte: new Date(startedAt) } }, orderBy: { createdAt: "desc" } });

run("V2-16: altas reales sin bloqueo, módulos por cuenta y borrado del catálogo de ejemplo (base de pruebas)", () => {
  beforeAll(async () => {
    process.env.APP_URL ??= "http://localhost:3100";
    SA = (await db.user.create({ data: { email: email("sa"), name: "Súper", role: "SUPERADMIN", tenantId: null, passwordHash: "x", mustChangePassword: false } })).id;
  }, 120_000);
  afterAll(async () => { await cleanup(tag, startedAt); }, 240_000);

  describe("alta de un cliente real con plan a medida (sin planes comerciales previos)", () => {
    it("crea plan y establecimiento en una transacción: módulos exactos (con marca), solo el propietario, auditado", async () => {
      const c = await createClient(SA, clientIn());
      const t = await db.tenant.findFirstOrThrow({ where: { id: c.tenantId }, include: { plan: true } });
      expect(t.status).toBe("ACTIVE");
      expect(t.plan.isDemo).toBe(false);
      expect(t.plan.priceCents).toBe(12000); expect(t.plan.maxUsers).toBe(4); expect(t.plan.name).toMatch(/^A medida · /);
      expect(t.modules).toContain(EXPLICIT_MODULES);
      expect([...moduleSet(t.modules)].sort()).toEqual(["ACCOUNTS", "INVENTORY", "MENU", "PLAYGROUND", "POS"]);
      expect(tenantHasModule(t.modules, "KITCHEN")).toBe(false);          // no marcado → apagado aunque tenga Cafetería
      const users = await db.user.findMany({ where: { tenantId: t.id }, select: { role: true, email: true } });
      expect(users.map((u) => u.role)).toEqual(["OWNER"]);                   // sin «Recepción Demo», «Profesora Demo» ni «Administración Demo»
      expect(await db.product.count({ where: { tenantId: t.id } })).toBe(0);  // sin catálogo de ejemplo
      expect((await lastAudit("superadmin.plan.create"))?.entityId).toBe(t.planId);
      expect((await lastAudit("superadmin.client.create"))?.entityId).toBe(t.id);
    });
    it("rechaza con motivo claro y lo AUDITA (sin datos personales): sin precio, sin módulos, dependencias rotas, plan demo", async () => {
      await expect(createClient(SA, clientIn({ customPrice: "" }))).rejects.toThrow(/precio del plan a medida/);
      await expect(createClient(SA, clientIn({ modules: [] }))).rejects.toThrow(/al menos un módulo/);
      await expect(createClient(SA, clientIn({ modules: ["MENU"] }))).rejects.toThrow(/requiere/);
      const demoPlan = (await db.plan.create({ data: { name: `${tag}-demo-plan`, isDemo: true, modules: MODS } })).id;
      await expect(createClient(SA, clientIn({ planMode: "EXISTING", planId: demoPlan }))).rejects.toThrow(/plan comercial/);
      const a = await lastAudit("superadmin.client.create_rejected");
      expect((a?.metadata as { reason: string }).reason).toMatch(/plan comercial/);
      expect(JSON.stringify(a?.metadata)).not.toMatch(/@example\.test|Dueña/);
      expect(await db.tenant.count({ where: { name: { startsWith: `${tag} Cliente` } } })).toBe(1);   // solo el alta válida anterior
    });
  });

  describe("convertir una demo como las de producción (carta de ejemplo, sin planes comerciales)", () => {
    it("con plan a medida: borra usuarios, familias y TODO el catálogo de ejemplo sin historia; queda solo el propietario", async () => {
      const d = await createDemoTenant(SA, demoIn());
      const T = (d as { tenantId: string }).tenantId;
      const owner = await db.user.findFirstOrThrow({ where: { tenantId: T, role: "OWNER" } });
      await seedDemoMenu(T, owner.id);
      expect(await db.product.count({ where: { tenantId: T } })).toBeGreaterThan(70);
      const prev = await previewDemoConversion(SA, T);
      expect(prev.staff).toBe(3); expect(prev.keepStaff).toBe(1); expect(prev.sample.deletable).toBeGreaterThan(60);
      const r = await convertDemoToReal({ actorId: SA, tenantId: T, custom: { price: 99, periodDays: 30, maxUsers: 3 } });
      expect(r.sampleDeleted).toBeGreaterThan(60);
      const t = await db.tenant.findFirstOrThrow({ where: { id: T }, include: { plan: true } });
      expect(t.status).toBe("ACTIVE"); expect(t.plan.isDemo).toBe(false); expect(t.plan.priceCents).toBe(9900);
      expect([...moduleSet(t.plan.modules)].sort()).toEqual([...moduleSet(t.modules)].sort());   // el plan a medida lleva los módulos de la demo
      expect(await db.product.count({ where: { tenantId: T } })).toBe(0);
      expect(await db.productCategory.count({ where: { tenantId: T, name: { in: ["Hamburguesas", "Pizzas"] } } })).toBe(0);
      expect((await db.user.findMany({ where: { tenantId: T } })).map((u) => u.role)).toEqual(["OWNER"]);
      expect((await lastAudit("superadmin.demo.convert"))?.entityId).toBe(T);
    });
    it("se puede conservar el catálogo de ejemplo; y un plan a medida con menos usuarios que los que quedan se rechaza y se audita", async () => {
      const d = await createDemoTenant(SA, demoIn({ extraRoles: [] }));
      const T = (d as { tenantId: string }).tenantId;
      const owner = await db.user.findFirstOrThrow({ where: { tenantId: T, role: "OWNER" } });
      await seedDemoMenu(T, owner.id);
      await db.user.create({ data: { tenantId: T, email: email("real"), name: "Cajera real", role: "RECEPTION", passwordHash: "x" } });
      await expect(convertDemoToReal({ actorId: SA, tenantId: T, custom: { price: 0, periodDays: 30, maxUsers: 1 } })).rejects.toThrow(/admite 1 usuarios/);
      expect((await lastAudit("superadmin.demo.convert_rejected"))?.entityId).toBe(T);
      expect((await db.tenant.findFirstOrThrow({ where: { id: T } })).status).toBe("DEMO");     // nada cambió
      const before = await db.product.count({ where: { tenantId: T } });
      const r = await convertDemoToReal({ actorId: SA, tenantId: T, custom: { price: 0, periodDays: 30, maxUsers: 2 }, purgeSample: false });
      expect(r.sampleDeleted).toBe(0);
      expect(await db.product.count({ where: { tenantId: T } })).toBe(before - 8);               // solo los 8 productos de la demo; la carta se conserva
    });
  });

  describe("borrado definitivo desde el catálogo (aislado por establecimiento)", () => {
    let T = "", U = "", other = "";
    beforeAll(async () => {
      const c = await createClient(SA, clientIn());
      T = c.tenantId; U = (await db.user.findFirstOrThrow({ where: { tenantId: T } })).id;
      await seedDemoMenu(T, U);
      const c2 = await createClient(SA, clientIn());
      other = c2.tenantId;
    }, 180_000);
    const pid = async (name: string, tenantId = T) => (await db.product.findFirstOrThrow({ where: { tenantId, name } })).id;

    it("un insumo en la receta de otro plato NO se borra (con motivo); un plato sin historia sí, con su receta y su carta", async () => {
      await expect(deleteProduct({ tenantId: T, actorId: U, productId: await pid("Cono") })).rejects.toThrow(/ingrediente de la receta de otro producto|opciones de la carta/);
      const burger = await pid("Hamburguesa armable");
      const groups = await db.menuGroup.count({ where: { tenantId: T, productId: burger } });
      expect(groups).toBeGreaterThan(0);
      await deleteProduct({ tenantId: T, actorId: U, productId: burger });
      expect(await db.product.count({ where: { tenantId: T, id: burger } })).toBe(0);
      expect(await db.menuGroup.count({ where: { tenantId: T, productId: burger } })).toBe(0);
      expect(await db.recipe.count({ where: { tenantId: T, productId: burger } })).toBe(0);
      expect((await lastAudit("product.delete"))?.entityId).toBe(burger);
    });
    it("lo que tiene historia (movimiento de venta) no se borra: se ofrece desactivarlo; un producto de OTRO establecimiento es «no encontrado»", async () => {
      const pizza = await pid("Pizza personal armable");
      const m = await db.stockMovement.create({ data: { tenantId: T, productId: pizza, type: "OUT", quantity: 1, stockAfter: 0, createdById: U } });
      await db.stockMovementDetail.create({ data: { tenantId: T, movementId: m.id, kind: "SALE" } });
      await expect(deleteProduct({ tenantId: T, actorId: U, productId: pizza })).rejects.toThrow(/movimientos de venta.*Desactívalo/);
      expect((await deletionBlockers(db, T, [pizza])).get(pizza)).toContain("MOVEMENTS");
      const foreign = (await db.product.create({ data: { tenantId: other, name: `${tag} Ajeno`, priceCents: 100 } })).id;
      await expect(deleteProduct({ tenantId: T, actorId: U, productId: foreign })).rejects.toThrow(/no encontrado/);
      expect(await db.product.count({ where: { id: foreign } })).toBe(1);
    });
    it("«Limpiar catálogo de ejemplo» borra lo que no tiene historia y conserva el plato vendido Y los insumos de su receta", async () => {
      const pizza = await pid("Pizza personal armable");
      const prev = await previewSampleCatalog(T);
      expect(prev.kept.map((k) => k.id)).toContain(pizza);
      const r = await purgeSampleCatalog({ tenantId: T, actorId: U });
      expect(r.deleted).toBeGreaterThan(40);
      expect(await db.product.count({ where: { tenantId: T, id: pizza } })).toBe(1);
      const recipe = await db.recipe.findFirstOrThrow({ where: { tenantId: T, productId: pizza } });
      for (const it of await db.recipeItem.findMany({ where: { tenantId: T, recipeId: recipe.id } })) expect(await db.product.count({ where: { tenantId: T, id: it.ingredientId } })).toBe(1);
      expect(await db.product.count({ where: { tenantId: T, name: "Helado artesanal" } })).toBe(0);
      expect(await db.product.count({ where: { tenantId: other } })).toBe(1);                     // el otro establecimiento intacto
      expect((await lastAudit("inventory.sample.purge"))?.tenantId).toBe(T);
    });
  });

  describe("cuentas reales vs. demos y módulos por cuenta", () => {
    it("una demo no puede configurar el proveedor real de SUNAT (solo el de prueba); una cuenta real sí pasa esa guarda", async () => {
      const d = await createDemoTenant(SA, demoIn({ extraRoles: [] }));
      const T = (d as { tenantId: string }).tenantId, U = (await db.user.findFirstOrThrow({ where: { tenantId: T } })).id;
      const base = { tenantId: T, userId: U, rucEmisor: "20100070970", razonSocial: "Demo SAC", serieBoleta: "B001", serieFactura: "F001", serieNcBoleta: "B002", serieNcFactura: "F002", igvBp: 1800, autoIssue: false };
      await expect(saveSunatConfig({ ...base, provider: "NUBEFACT", sunatApiUrl: "https://api.nubefact.com/api/v1/x", sunatToken: "tokentoken123" })).rejects.toThrow(/solo está disponible en cuentas reales/);
      await saveSunatConfig({ ...base, provider: "MOCK" });
      const c = await createClient(SA, clientIn());
      const U2 = (await db.user.findFirstOrThrow({ where: { tenantId: c.tenantId } })).id;
      await expect(saveSunatConfig({ ...base, tenantId: c.tenantId, userId: U2, provider: "NUBEFACT", sunatApiUrl: "https://api.nubefact.com/api/v1/x", sunatToken: "tokentoken123" })).resolves.toBeUndefined();
    });
    it("los módulos se guardan como lista explícita: apagar Cocina deja Cafetería y Carta; auditado módulo por módulo", async () => {
      const c = await createClient(SA, clientIn({ modules: ["PLAYGROUND", "ACCOUNTS", "INVENTORY", "POS", "MENU", "KITCHEN"] }));
      const r = await setTenantModules({ actorId: SA, tenantId: c.tenantId, modules: ["PLAYGROUND", "INVENTORY", "POS", "MENU"] });
      expect(r.disabled.sort()).toEqual(["ACCOUNTS", "KITCHEN"]);
      const t = await db.tenant.findFirstOrThrow({ where: { id: c.tenantId } });
      expect(tenantHasModule(t.modules, "KITCHEN")).toBe(false); expect(tenantHasModule(t.modules, "ACCOUNTS")).toBe(false);
      expect(tenantHasModule(t.modules, "POS")).toBe(true); expect(tenantHasModule(t.modules, "MENU")).toBe(true);
      await expect(setTenantModules({ actorId: SA, tenantId: c.tenantId, modules: ["PLAYGROUND", "INVENTORY", "MENU"] })).rejects.toBeInstanceOf(BillingError);   // Carta sin Cafetería
    });
  });
});
