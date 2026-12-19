import "server-only";
import { db } from "@/lib/db";
import { BillingError, retryBusy, type Tx } from "@/lib/billing/service";
import { audit } from "@/lib/audit";
import { syncSubscription } from "@/lib/subscriptions/service";
import { moduleSet } from "@/lib/plans/modules";
import { assertSuperAdmin } from "./service";
import { tableExists } from "@/lib/db/schema";
import { DEMO_EMAIL_DOMAIN, isDemoChildName, isDemoGuardian, isDemoProduct, isDemoStaff, type PurgeCounts } from "./convert-pure";
import { DEMO_PRODUCTS } from "./pure";
import { randomUUID } from "node:crypto";
import { storedModules } from "@/lib/plans/modules";
import { dropImages, previewSampleCatalog, purgeSampleCatalogTx } from "@/lib/inventory/delete";

/**
 * Convertir una demo en cuenta real (Fase 4). Se CONSERVA toda la configuración (módulos, tarifas, paquetes de cuponera, espacios, ajustes y el
 * propietario con su contraseña) y se BORRAN solo los datos ficticios que sembró la demo: sus familias de ejemplo y todo lo que cuelga de ellas,
 * sus productos de ejemplo y sus usuarios de ejemplo. Se identifican con varias marcas a la vez (ver convert-pure.ts) para no tocar jamás algo real
 * (una familia creada a mano, un producto propio…). Todo ocurre en UNA transacción: o queda completo o no cambia nada.
 */
const TX = { maxWait: 10_000, timeout: 120_000 } as const;
type Q = Pick<Tx, "guardian" | "child" | "childGuardian" | "product" | "user" | "$queryRaw">;

async function findDemoData(q: Q, tenantId: string) {
  const g = (await q.guardian.findMany({ where: { tenantId, fullName: { endsWith: " (demo)" }, dni: { startsWith: "0000" } }, select: { id: true, fullName: true, dni: true } })).filter(isDemoGuardian);
  const gIds = new Set(g.map((x) => x.id));
  const cand = (await q.child.findMany({ where: { tenantId, fullName: { endsWith: " (demo)" } }, select: { id: true, fullName: true } })).filter((c) => isDemoChildName(c.fullName));
  const links = await q.childGuardian.findMany({ where: { tenantId, OR: [{ childId: { in: cand.map((c) => c.id) } }, { guardianId: { in: [...gIds] } }] }, select: { childId: true, guardianId: true } });
  // Un menor se borra solo si TODOS sus apoderados son de ejemplo; un apoderado, solo si TODOS sus menores se borran (lo mezclado con algo real se conserva)
  const childLinks = new Map<string, string[]>();
  for (const l of links) childLinks.set(l.childId, [...(childLinks.get(l.childId) ?? []), l.guardianId]);
  const kids = cand.filter((c) => { const ls = childLinks.get(c.id) ?? []; return ls.length > 0 && ls.every((gid) => gIds.has(gid)); });
  const kidIds = new Set(kids.map((c) => c.id));
  const gKids = new Map<string, string[]>();
  for (const l of links) gKids.set(l.guardianId, [...(gKids.get(l.guardianId) ?? []), l.childId]);
  const guardians = g.filter((x) => (gKids.get(x.id) ?? []).every((cid) => kidIds.has(cid)));
  const products = (await q.product.findMany({ where: { tenantId, sku: { in: DEMO_PRODUCTS.map((d) => d.sku) } }, select: { id: true, sku: true, name: true } })).filter(isDemoProduct);
  const staff = (await q.user.findMany({ where: { tenantId, email: { endsWith: DEMO_EMAIL_DOMAIN } }, select: { id: true, email: true, role: true } })).filter(isDemoStaff);
  return { childIds: kids.map((c) => c.id), guardianIds: guardians.map((x) => x.id), productIds: products.map((p) => p.id), staff };
}

export type DemoPreview = PurgeCounts & { kept: { rates: number; packages: number; spaces: number; modules: number }; sample: { deletable: number; kept: number }; keepStaff: number };

/** Qué se borraría y qué se conserva (sin cambiar nada): para la pantalla de confirmación. */
export async function previewDemoConversion(actorId: string, tenantId: string): Promise<DemoPreview> {
  await assertSuperAdmin(actorId);
  const d = await findDemoData(db, tenantId);
  const kids = { in: d.childIds };
  const [sessions, att, enr, inv, logs, ledger, sales, resv, rates, packages, spaces, t] = await Promise.all([
    db.playgroundSession.count({ where: { tenantId, childId: kids } }), db.daycareAttendance.count({ where: { tenantId, childId: kids } }), db.enrollment.count({ where: { tenantId, childId: kids } }),
    db.daycareInvoice.count({ where: { tenantId, childId: kids } }), db.daycareLog.count({ where: { tenantId, childId: kids } }), db.prepaidLedger.count({ where: { tenantId, childId: kids } }),
    db.sale.count({ where: { tenantId, childId: kids } }), db.reservation.count({ where: { tenantId, childId: kids } }),
    db.playgroundRate.count({ where: { tenantId } }), db.prepaidPackage.count({ where: { tenantId } }), db.reservationSpace.count({ where: { tenantId } }),
    db.tenant.findFirst({ where: { id: tenantId }, select: { modules: true } }),
  ]);
  // V2-16: catálogo de ejemplo (demo + «Carta de ejemplo») que se puede borrar; los productos de ejemplo ya contados arriba no se repiten
  const sample = await previewSampleCatalog(tenantId);
  const listed = new Set(d.productIds);
  const keepStaff = await db.user.count({ where: { tenantId, isActive: true, id: { notIn: d.staff.map((s) => s.id) } } });
  return { families: d.guardianIds.length, children: d.childIds.length, products: d.productIds.length, staff: d.staff.length, activity: sessions + att + enr + inv + logs + ledger + sales + resv, kept: { rates, packages, spaces, modules: moduleSet(t?.modules).size },
    sample: { deletable: sample.deletable.filter((p) => !listed.has(p.id)).length, kept: sample.kept.length }, keepStaff };
}

async function userReferenced(tx: Tx, id: string): Promise<boolean> {
  // Una consulta por tabla, y solo de las tablas que existen (0018 y 0020 pueden no estar aplicadas); los nombres son constantes del código
  const checks: [string, string][] = [
    ["StockMovement", `"createdById" = ?`], ["PlaygroundSession", `"checkedInById" = ? OR "checkedOutById" = ?`], ["AuthorizedPickup", `"createdById" = ?`],
    ["PlaygroundIncident", `"reportedById" = ?`], ["PlaygroundExtension", `"createdById" = ?`], ["UserInvite", `"userId" = ?`], ["Impersonation", `"targetUserId" = ?`],
    ["PickupEvent", `"recordedById" = ?`], ["ReservationStaff", `"userId" = ?`], ["Refund", `"createdById" = ?`], ["IncidentRevision", `"editedById" = ?`], ["IncidentDetail", `"parentNotifiedById" = ? OR "updatedById" = ?`],
    ["CashMovement", `"createdById" = ? OR "authorizedById" = ?`], ["SaleRefund", `"createdById" = ? OR "authorizedById" = ?`],
    ["Membership", `"createdById" = ?`], ["MembershipLedger", `"createdById" = ?`], ["LoyaltyRewardRedemption", `"createdById" = ?`],
    ["Workshop", `"responsibleUserId" = ?`], ["WorkshopEnrollment", `"createdById" = ?`], ["WorkshopAttendance", `"recordedById" = ?`], ["WorkshopProgress", `"createdById" = ?`],
    ["UserPermission", `"userId" = ? OR "createdById" = ?`],
  ];
  for (const [table, cond] of checks) {
    if (!(await tableExists(table, tx as never))) continue;
    const params = cond.split("?").length - 1;
    const r = await tx.$queryRawUnsafe<{ n: number | bigint }[]>(`SELECT COUNT(*) AS n FROM "${table}" WHERE ${cond}`, ...Array(params).fill(id));
    if (Number(r[0]?.n ?? 0) > 0) return true;
  }
  return false;
}

export type ConvertResult = PurgeCounts & { deactivatedStaff: number; planName: string; sampleDeleted: number };
/** Plan A MEDIDA para la cuenta convertida (V2-16): sus módulos son los que ya tiene la demo. */
export type CustomPlanInput = { price: number; periodDays: number; maxUsers: number };

export async function convertDemoToReal(i: { actorId: string; tenantId: string; planId?: string; custom?: CustomPlanInput; purgeSample?: boolean; now?: Date }): Promise<ConvertResult> {
  await assertSuperAdmin(i.actorId);
  try { return await convertChecked(i); }
  catch (e) {
    // V2-16: la conversión RECHAZADA también queda auditada (solo el motivo)
    if (e instanceof BillingError) await audit({ tenantId: i.tenantId, actorId: i.actorId, action: "superadmin.demo.convert_rejected", entity: "Tenant", entityId: i.tenantId, metadata: { reason: e.message.slice(0, 200), custom: !!i.custom } });
    throw e;
  }
}

async function convertChecked(i: { actorId: string; tenantId: string; planId?: string; custom?: CustomPlanInput; purgeSample?: boolean; now?: Date }): Promise<ConvertResult> {
  const now = i.now ?? new Date();
  if (i.custom && !(Number.isFinite(i.custom.price) && i.custom.price >= 0 && i.custom.price <= 1_000_000 && Number.isInteger(i.custom.periodDays) && i.custom.periodDays >= 1 && i.custom.periodDays <= 366 && Number.isInteger(i.custom.maxUsers) && i.custom.maxUsers >= 1 && i.custom.maxUsers <= 500)) throw new BillingError("Revisa el precio, el periodo y los usuarios del plan a medida");
  let images: (string | null)[] = [];
  const out = await retryBusy(() => db.$transaction(async (tx: Tx) => {
    const t = await tx.tenant.findFirst({ where: { id: i.tenantId }, include: { plan: true } });
    if (!t) throw new BillingError("Establecimiento no encontrado");
    if (!t.plan.isDemo && t.status !== "DEMO") throw new BillingError("Este establecimiento ya es una cuenta real");
    if (t.status === "SUSPENDED") throw new BillingError("El establecimiento está suspendido: reactívalo antes de convertirlo");
    let plan: { id: string; name: string; maxUsers: number; priceCents: number; isDemo: boolean };
    let customCreated = false;
    if (i.custom) {
      const mods = moduleSet(t.modules), id = randomUUID();
      plan = await tx.plan.create({ data: { id, name: `A medida · ${t.name} · ${id.slice(0, 6)}`, priceCents: Math.round(i.custom.price * 100), billingPeriodDays: i.custom.periodDays, maxUsers: i.custom.maxUsers,
        storageMb: t.plan.storageMb, botMonthlyReplies: t.plan.botMonthlyReplies, modules: storedModules(mods), whatsappEnabled: mods.has("WHATSAPP"), automationsEnabled: mods.has("AUTOMATIONS"), reportsEnabled: mods.has("REPORTS") } });
      customCreated = true;
    } else {
      const found = i.planId ? await tx.plan.findFirst({ where: { id: i.planId } }) : null;
      if (!found || found.isDemo) throw new BillingError("Elige un plan comercial para la cuenta real o crea uno a medida");
      plan = found;
    }
    const d = await findDemoData(tx, t.id);
    const keepStaff = await tx.user.count({ where: { tenantId: t.id, isActive: true, id: { notIn: d.staff.map((s) => s.id) } } });
    if (keepStaff > plan.maxUsers) throw new BillingError(`El plan admite ${plan.maxUsers} usuarios y el establecimiento conservará ${keepStaff}: elige otro plan o desactiva usuarios`);

    const tid = t.id, kids = { in: d.childIds }, gs = { in: d.guardianIds }, ps = { in: d.productIds };
    const sessions = (await tx.playgroundSession.findMany({ where: { tenantId: tid, childId: kids }, select: { id: true } })).map((s) => s.id);
    const counts = { activity: 0 };
    const n = (r: { count: number }) => { counts.activity += r.count; };
    // 1) lo que cuelga de las sesiones y de los menores
    if (await tableExists("PlaygroundExtension", tx as never)) await tx.playgroundExtension.deleteMany({ where: { tenantId: tid, sessionId: { in: sessions } } });   // 0018 puede no estar aplicada
    await tx.playgroundConsumption.deleteMany({ where: { tenantId: tid, OR: [{ sessionId: { in: sessions } }, { productId: ps }] } });
    const sales = (await tx.sale.findMany({ where: { tenantId: tid, OR: [{ childId: kids }, { playgroundSessionId: { in: sessions } }] }, select: { id: true } })).map((s) => s.id);
    // V2-3 (migración 0028, puede no estar aplicada): devoluciones, pagos y reparto por áreas de esas ventas; ítems de comanda y área de los productos de ejemplo
    if (await tableExists("SaleArea", tx as never)) {
      for (const m of ["saleRefund", "salePayment", "saleArea"] as const) await (tx[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { tenantId: tid, saleId: { in: sales } } });
      const items = (await tx.posOrderItem.findMany({ where: { tenantId: tid, productId: ps }, select: { id: true } })).map((x) => x.id);
      if (await tableExists("PosOrderItemOption", tx as never)) await tx.posOrderItemOption.deleteMany({ where: { tenantId: tid, itemId: { in: items } } });
      await tx.posOrderItem.deleteMany({ where: { tenantId: tid, productId: ps } });
      await tx.productArea.deleteMany({ where: { tenantId: tid, productId: ps } });
    }
    // V2-6 (migración 0031, puede no estar aplicada): carta, opciones y consumos de los productos de ejemplo
    if (await tableExists("MenuProduct", tx as never)) {
      const groups = (await tx.menuGroup.findMany({ where: { tenantId: tid, productId: ps }, select: { id: true } })).map((g) => g.id);
      const options = (await tx.menuOption.findMany({ where: { tenantId: tid, OR: [{ groupId: { in: groups } }, { consumeProductId: ps }] }, select: { id: true } })).map((o) => o.id);
      await tx.menuConflict.deleteMany({ where: { tenantId: tid, OR: [{ optionAId: { in: options } }, { optionBId: { in: options } }] } });
      await tx.menuOption.deleteMany({ where: { tenantId: tid, id: { in: options } } });
      await tx.menuGroup.deleteMany({ where: { tenantId: tid, id: { in: groups } } });
      await tx.menuProduct.deleteMany({ where: { tenantId: tid, productId: ps } });
    }
    await tx.saleItem.deleteMany({ where: { tenantId: tid, saleId: { in: sales } } });
    n(await tx.sale.deleteMany({ where: { tenantId: tid, id: { in: sales } } }));
    const resv = (await tx.reservation.findMany({ where: { tenantId: tid, childId: kids }, select: { id: true } })).map((r) => r.id);
    await tx.reservationChecklistItem.deleteMany({ where: { tenantId: tid, reservationId: { in: resv } } });
    // Fase 6b (migración 0023, puede no estar aplicada): detalle, personal, consumo de kits y devoluciones de las reservas de ejemplo
    if (await tableExists("ReservationLine", tx as never)) {
      for (const m of ["reservationLine", "reservationStaff", "reservationKitUse", "refund"] as const) await (tx[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { tenantId: tid, reservationId: { in: resv } } });
    }
    // Fase 7 (migración 0025, puede no estar aplicada): cuentas de consumo de las sesiones, reservas, menores y apoderados de ejemplo, y cargos de productos de ejemplo
    if (await tableExists("Account", tx as never)) {
      const accounts = (await tx.account.findMany({ where: { tenantId: tid, OR: [{ sessionId: { in: sessions } }, { reservationId: { in: resv } }, { childId: kids }, { guardianId: gs }] }, select: { id: true } })).map((a) => a.id);
      if (await tableExists("AccountLineOption", tx as never)) {
        const lines = (await tx.accountLine.findMany({ where: { tenantId: tid, OR: [{ accountId: { in: accounts } }, { productId: ps }] }, select: { id: true } })).map((l) => l.id);
        await tx.accountLineOption.deleteMany({ where: { tenantId: tid, OR: [{ lineId: { in: lines } }, { productId: ps }] } });
      }
      await tx.accountLine.deleteMany({ where: { tenantId: tid, OR: [{ accountId: { in: accounts } }, { productId: ps }] } });
      n(await tx.account.deleteMany({ where: { tenantId: tid, id: { in: accounts } } }));
    }
    // V2-1 (migración 0026, puede no estar aplicada): tickets, zonas por sesión y excepciones de capacidad de las sesiones y menores de ejemplo
    if (await tableExists("PlayZone", tx as never)) {
      await tx.playgroundTicket.deleteMany({ where: { tenantId: tid, sessionId: { in: sessions } } });
      await tx.playSessionZone.deleteMany({ where: { tenantId: tid, sessionId: { in: sessions } } });
      await tx.playCapacityException.deleteMany({ where: { tenantId: tid, OR: [{ childId: kids }, { sessionId: { in: sessions } }] } });
    }
    n(await tx.reservation.deleteMany({ where: { tenantId: tid, id: { in: resv } } }));
    n(await tx.playgroundSession.deleteMany({ where: { tenantId: tid, id: { in: sessions } } }));
    n(await tx.daycareAttendance.deleteMany({ where: { tenantId: tid, childId: kids } }));
    n(await tx.daycareInvoice.deleteMany({ where: { tenantId: tid, childId: kids } }));
    n(await tx.enrollment.deleteMany({ where: { tenantId: tid, childId: kids } }));
    // Fase 6a (migración 0022, puede no estar aplicada): bitácora de retiros, vigencias y detalle/historial de incidencias de los menores de ejemplo
    if (await tableExists("PickupEvent", tx as never)) {
      const authorized = (await tx.authorizedPickup.findMany({ where: { tenantId: tid, childId: kids }, select: { id: true } })).map((x) => x.id);
      const incidents = { PLAYGROUND: (await tx.playgroundIncident.findMany({ where: { tenantId: tid, childId: kids }, select: { id: true } })).map((x) => x.id), DAYCARE: (await tx.daycareIncident.findMany({ where: { tenantId: tid, childId: kids }, select: { id: true } })).map((x) => x.id) };
      n(await tx.pickupEvent.deleteMany({ where: { tenantId: tid, childId: kids } }));
      await tx.authorizedPickupValidity.deleteMany({ where: { tenantId: tid, authorizedPickupId: { in: authorized } } });
      for (const kind of ["PLAYGROUND", "DAYCARE"] as const) {
        await tx.incidentRevision.deleteMany({ where: { tenantId: tid, kind, incidentId: { in: incidents[kind] } } });
        await tx.incidentDetail.deleteMany({ where: { tenantId: tid, kind, incidentId: { in: incidents[kind] } } });
      }
    }
    // V2-4 (migración 0029, puede no estar aplicada): membresías de los menores o apoderados de ejemplo, su historial y los canjes de recompensas
    if (await tableExists("Membership", tx as never)) {
      const links = await tx.membershipChild.findMany({ where: { tenantId: tid, childId: kids }, select: { membershipId: true } });
      const memberships = [...new Set([...links.map((l) => l.membershipId), ...(await tx.membership.findMany({ where: { tenantId: tid, guardianId: gs }, select: { id: true } })).map((x) => x.id)])];
      await tx.membershipLedger.deleteMany({ where: { tenantId: tid, OR: [{ membershipId: { in: memberships } }, { childId: kids }] } });
      await tx.membershipChild.deleteMany({ where: { tenantId: tid, OR: [{ membershipId: { in: memberships } }, { childId: kids }] } });
      await tx.membership.deleteMany({ where: { tenantId: tid, id: { in: memberships } } });
      await tx.loyaltyRewardRedemption.deleteMany({ where: { tenantId: tid, guardianId: gs } });
    }
    // V2-5 (migración 0030, puede no estar aplicada): inscripciones, asistencia y progreso de los menores de ejemplo
    if (await tableExists("Workshop", tx as never)) {
      for (const m of ["workshopProgress", "workshopAttendance", "workshopEnrollment"] as const) await (tx[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { tenantId: tid, childId: kids } });
    }
    for (const m of ["daycareLog", "daycareIncident", "daycareNotification", "daycareProfile", "playgroundIncident", "authorizedPickup", "prepaidLedger"] as const) n(await (tx[m] as unknown as { deleteMany: (a: object) => Promise<{ count: number }> }).deleteMany({ where: { tenantId: tid, childId: kids } }));
    // 2) apoderados: lo que cuelga de ellos
    for (const m of ["loyaltyLedger", "consentEvent", "campaignRecipient", "parentAccessCode"] as const) await (tx[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({ where: { tenantId: tid, guardianId: gs } });
    await tx.childGuardian.deleteMany({ where: { tenantId: tid, OR: [{ childId: kids }, { guardianId: gs }] } });
    await tx.child.deleteMany({ where: { tenantId: tid, id: kids } });
    await tx.guardian.deleteMany({ where: { tenantId: tid, id: gs } });
    // 3) productos de ejemplo
    // V2-2 (migración 0027, puede no estar aplicada): ficha, recetas, consumos por receta, compras y etiquetas de movimiento de los productos de ejemplo
    if (await tableExists("ProductDetail", tx as never)) {
      const movements = (await tx.stockMovement.findMany({ where: { tenantId: tid, productId: ps }, select: { id: true } })).map((m) => m.id);
      const recipes = (await tx.recipe.findMany({ where: { tenantId: tid, productId: ps }, select: { id: true } })).map((r) => r.id);
      const purchases = [...new Set((await tx.purchaseItem.findMany({ where: { tenantId: tid, productId: ps }, select: { purchaseId: true } })).map((i) => i.purchaseId))];
      await tx.stockConsumption.deleteMany({ where: { tenantId: tid, OR: [{ productId: ps }, { ingredientId: ps }] } });
      await tx.stockMovementDetail.deleteMany({ where: { tenantId: tid, movementId: { in: movements } } });
      await tx.recipeItem.deleteMany({ where: { tenantId: tid, OR: [{ recipeId: { in: recipes } }, { ingredientId: ps }] } });
      await tx.recipe.deleteMany({ where: { tenantId: tid, id: { in: recipes } } });
      await tx.purchaseItem.deleteMany({ where: { tenantId: tid, productId: ps } });
      for (const id of purchases) if ((await tx.purchaseItem.count({ where: { tenantId: tid, purchaseId: id } })) === 0) await tx.purchase.deleteMany({ where: { tenantId: tid, id } });
      await tx.productPriceChange.deleteMany({ where: { tenantId: tid, productId: ps } });
      await tx.productDetail.deleteMany({ where: { tenantId: tid, productId: ps } });
    }
    await tx.stockMovement.deleteMany({ where: { tenantId: tid, productId: ps } });
    await tx.product.deleteMany({ where: { tenantId: tid, id: ps } });
    // V2-16: resto del catálogo de ejemplo («Carta de ejemplo» y productos de la demo) sin historia real, salvo que el SuperAdmin pida conservarlo
    let sampleDeleted = 0;
    if (i.purgeSample !== false) { const s = await purgeSampleCatalogTx(tx, tid); sampleDeleted = s.deleted; images = s.images; }
    // 4) usuarios de ejemplo: se borran si nada los referencia; si dejaron rastro real, se desactivan (nunca se rompe un registro)
    let deactivated = 0, removed = 0;
    for (const u of d.staff) {
      if (await userReferenced(tx, u.id)) { await tx.user.updateMany({ where: { id: u.id, tenantId: tid }, data: { isActive: false, sessionVersion: { increment: 1 } } }); deactivated++; }
      else { await tx.auditLog.updateMany({ where: { actorId: u.id }, data: { actorId: null } }); await tx.user.deleteMany({ where: { id: u.id, tenantId: tid } }); removed++; }
    }
    // 5) la cuenta pasa a ser real: plan comercial, estado activo, sin vencimiento de demo; los módulos NO cambian
    const oldPlanId = t.planId;
    await tx.tenant.updateMany({ where: { id: tid }, data: { planId: plan.id, status: "ACTIVE", demoExpiresAt: null } });
    await syncSubscription(tx, tid, { id: plan.id, priceCents: plan.priceCents, isDemo: plan.isDemo }, now);
    await tx.plan.deleteMany({ where: { id: oldPlanId, isDemo: true, tenants: { none: {} } } });    // el plan «Demo – …» era solo de este cliente
    return { families: d.guardianIds.length, children: d.childIds.length, products: d.productIds.length, staff: removed + deactivated, activity: counts.activity, deactivatedStaff: deactivated, planName: plan.name, sampleDeleted, customCreated, planId: plan.id };
  }, TX));
  if (out.customCreated) await audit({ tenantId: null, actorId: i.actorId, action: "superadmin.plan.create", entity: "Plan", entityId: out.planId, metadata: { name: out.planName, custom: true, forTenant: i.tenantId } });
  await audit({ tenantId: i.tenantId, actorId: i.actorId, action: "superadmin.demo.convert", entity: "Tenant", entityId: i.tenantId, metadata: { plan: out.planName, custom: out.customCreated, families: out.families, children: out.children, products: out.products, sampleDeleted: out.sampleDeleted, staff: out.staff, deactivatedStaff: out.deactivatedStaff, activity: out.activity } });
  await dropImages(i.tenantId, images);
  return { families: out.families, children: out.children, products: out.products, staff: out.staff, activity: out.activity, deactivatedStaff: out.deactivatedStaff, planName: out.planName, sampleDeleted: out.sampleDeleted };
}
