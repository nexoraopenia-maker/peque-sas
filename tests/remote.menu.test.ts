import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectDbRejection } from "./support/db-errors";
import { db } from "@/lib/db";
import { openCashSession } from "@/lib/billing/service";
import { addConflict, addConflict as addConflictDup, deleteGroup, deleteOption, getSettings, loadProduct, pendingQrOrders, placeQrOrder, priceSelection, priceStaffItems, publicMenu, saveGroup, saveMenuProduct, saveOption, saveSettings, slugify, staffDishes, suggestSlug, validateSlug } from "@/lib/menu/service";
import { foodReport } from "@/lib/menu/report";
import { limaDate } from "@/lib/utils/date";
import { seedDemoMenu } from "@/lib/menu/demo";
import { advanceOrder, cancelOrder, createOrder, kitchenBoard, kitchenNote, orderForPrint } from "@/lib/pos/orders";
import { saveTable } from "@/lib/pos/tables";
import { settleTab, tabDetail } from "@/lib/pos/tabs";
import { voidAccountLine } from "@/lib/accounts/service";
import { defaultSelection } from "@/lib/menu/engine";

// V2-6: carta por QR, configurador con precio en el servidor, pedido público, confirmación con inventario y cocina, contra la base de pruebas.
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__menu_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "", slugA = "", slugB = "", tableId = "", n = 0;
const cash = { first: "EFECTIVO" as const, firstAmountCents: null };
const key = () => `${tag}-${Math.random().toString(36).slice(2)}-xxxxxxxx`;
const stockOf = async (name: string) => (await db.product.findFirstOrThrow({ where: { tenantId: A, name } })).stock;
const dish = async (name: string) => (await loadProduct(A, (await db.product.findFirstOrThrow({ where: { tenantId: A, name } })).id))!;
const opt = (lp: Awaited<ReturnType<typeof dish>>, group: string, name: string) => lp.groups.find((g) => g.name === group)!.options.find((o) => o.name === name)!.id;
const phone = () => `9${String(++n).padStart(8, "0")}`;
const order = (items: Parameters<typeof placeQrOrder>[0]["items"], o: Partial<Parameters<typeof placeQrOrder>[0]> = {}) => placeQrOrder({ slug: slugA, items, customerName: "Cliente Prueba", phone: phone(), notes: "", idempotencyKey: key(), ...o });

run("V2-6: carta QR y configuradores (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["INVENTORY", "POS", "REPORTS"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["INVENTORY", "POS"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Ana Carta", role: "ADMIN", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "b", role: "ADMIN", tenantId: B, passwordHash: "x" } })).id;
    await openCashSession(A, uA, 10_000);
    slugA = `carta-a-${Date.now().toString(36)}`; slugB = `carta-b-${Date.now().toString(36)}`;
    tableId = await saveTable(A, uA, { name: "Q1", zone: null, capacity: 4, posX: 10, posY: 10, shape: "SQUARE" });
  }, 120000);

  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["posOrderItemOption", "accountLineOption", "menuConflict", "menuOption", "menuGroup", "menuProduct", "menuSettings", "posOrderEvent", "posOrderItem", "posOrder", "tabInfo", "accountMove", "stockConsumption", "stockMovementDetail", "recipeItem", "recipe", "productPriceChange", "productDetail", "accountLine", "account", "diningTable", "salePayment", "saleArea", "saleItem", "sale", "stockMovement", "product", "productCategory", "cashRegisterSession", "auditLog"] as const) {
      await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    }
    await db.user.deleteMany({ where: { tenantId: { in: [A, B] } } });
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("dirección pública: se valida, no se repite entre establecimientos y la carta solo existe publicada y con el establecimiento activo", async () => {
    for (const bad of ["ab", "Mayúsculas", "con espacio", "-inicio", "fin-", "pos", "superadmin", "ñandú", "a".repeat(41), ""]) expect(validateSlug(bad).ok, bad).toBe(false);
    expect(validateSlug("mi-heladeria-2")).toEqual({ ok: true, slug: "mi-heladeria-2" });
    expect(slugify("Ludoteca «Los Peques» & Café")).toBe("ludoteca-los-peques-cafe");
    const base = { enabled: true, title: "Mi carta", tagline: "Rica", primaryColor: "#0f766e", accentColor: "#f59e0b", orderingEnabled: true, takeawayEnabled: true, contactPhone: "987654321", note: "" };
    await expect(saveSettings(A, uA, { ...base, slug: "Mal Slug" })).rejects.toThrow(/dirección/);
    await expect(saveSettings(A, uA, { ...base, slug: slugA, primaryColor: "rojo" })).rejects.toThrow(/#RRGGBB/);
    await expect(saveSettings(A, uA, { ...base, slug: slugA, contactPhone: "abc" })).rejects.toThrow(/Teléfono/);
    await saveSettings(A, uA, { ...base, slug: slugA });
    await expect(saveSettings(B, uB, { ...base, slug: slugA })).rejects.toThrow(/ya la usa otro establecimiento/);
    await saveSettings(B, uB, { ...base, slug: slugB, enabled: false });
    expect(await publicMenu(slugB)).toBeNull();                                                  // sin publicar no existe
    expect(await publicMenu("no-existe")).toBeNull(); expect(await publicMenu("Mal Slug")).toBeNull();
    expect((await publicMenu(slugA))?.settings.title).toBe("Mi carta");
    expect((await getSettings(A))?.slug).toBe(slugA);
    expect(await suggestSlug("Mi Carta Genial")).toMatch(/^mi-carta-genial/);
    await db.tenant.update({ where: { id: A }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspendedReason: "prueba", suspensionSource: "ADMIN" } });
    expect(await publicMenu(slugA)).toBeNull();                                                  // suspendido: la carta desaparece
    await db.tenant.update({ where: { id: A }, data: { status: "ACTIVE", suspendedAt: null, suspendedReason: null, suspensionSource: null } });
    // sin el módulo «Cafetería y comandas» la carta tampoco existe
    await db.tenant.update({ where: { id: A }, data: { modules: ["INVENTORY"] } });
    expect(await publicMenu(slugA)).toBeNull();
    await db.tenant.update({ where: { id: A }, data: { modules: ["INVENTORY", "POS", "REPORTS"] } });
    expect(await publicMenu(slugA)).not.toBeNull();
  }, 120000);

  it("carta de ejemplo: crea platos, insumos y recetas, no duplica, y cada plato se carga con opciones disponibles", async () => {
    const r = await seedDemoMenu(A, uA);
    expect(r.created).toEqual(expect.arrayContaining(["Hamburguesa armable", "Pizza personal armable", "Helado artesanal", "Waffle armable", "Malteada armable", "Postre armable", "Bebida especial", "Café especial"])); expect(r.skipped).toEqual([]);
    const again = await seedDemoMenu(A, uA);
    expect(again.created).toEqual([]); expect(again.existing.length).toBe(8);
    expect(await db.menuProduct.count({ where: { tenantId: A } })).toBe(8);
    const burger = await dish("Hamburguesa armable");
    expect(burger.template).toBe("BURGER"); expect(burger.groups.map((g) => g.name)).toEqual(["Pan", "Proteína", "Quesos", "Extras", "Vegetales", "Salsas"]);
    expect(burger.config.conflicts).toHaveLength(1); expect(burger.product.available).toBe(true);
    expect((await dish("Pizza personal armable")).allowHalves).toBe(true);
    expect((await publicMenu(slugA))!.items.map((i) => i.name).sort()).toEqual(["Bebida especial", "Café especial", "Hamburguesa armable", "Helado artesanal", "Malteada armable", "Pizza personal armable", "Postre armable", "Waffle armable"]);
    expect((await publicMenu(slugA))!.items.every((i) => i.configurable)).toBe(true);
    expect(await loadProduct(B, burger.product.id)).toBeNull();                                  // otro establecimiento no ve el plato
    // aislamiento de datos de ejemplo
    expect(await db.menuGroup.count({ where: { tenantId: B } })).toBe(0);
  }, 120000);

  it("el precio sale del servidor: lo de serie, extras con cantidad, cambio de proteína, quitar ingredientes y las reglas de la carta", async () => {
    const lp = await dish("Hamburguesa armable");
    const def = defaultSelection(lp.config);
    expect(priceSelection(lp, def)).toMatchObject({ unitPriceCents: 1800, errors: [] });
    const withBacon = [...def, { id: opt(lp, "Extras", "Tocino"), quantity: 2 }];
    expect(priceSelection(lp, withBacon)).toMatchObject({ unitPriceCents: 1800 + 800, errors: [] });
    expect(priceSelection(lp, withBacon).consumption.find((c) => c.productId)?.quantity).toBeGreaterThan(0);
    const noOnion = def.filter((s) => s.id !== opt(lp, "Vegetales", "Cebolla"));
    expect(priceSelection(lp, noOnion).summary).toBe("Sin Cebolla");
    expect(priceSelection(lp, [...def, { id: opt(lp, "Extras", "Cebolla caramelizada"), quantity: 1 }]).errors.map((e) => e.code)).toContain("CONFLICT");     // la cebolla viene de serie
    expect(priceSelection(lp, [...noOnion, { id: opt(lp, "Extras", "Cebolla caramelizada"), quantity: 1 }]).errors).toEqual([]);
    expect(priceSelection(lp, [...def, { id: "inventada", quantity: 1 }]).errors.map((e) => e.code)).toContain("UNKNOWN");
    const pizza = await dish("Pizza personal armable");
    const pdef = defaultSelection(pizza.config);
    expect(priceSelection(pizza, [...pdef, { id: opt(pizza, "Ingredientes", "Pepperoni"), quantity: 1, placement: "LEFT" }]).unitPriceCents).toBe(2400 + 200);       // mitad de S/ 4,00
    expect(priceSelection(pizza, [...pdef, { id: opt(pizza, "Quesos", "Extra queso"), quantity: 1, placement: "LEFT" }]).errors.map((e) => e.code)).toContain("HALF");
    // un insumo agotado vuelve la opción no disponible y el servidor la rechaza
    await db.product.updateMany({ where: { tenantId: A, name: "Tocino (porción)" }, data: { stock: 0 } });
    const lp2 = await dish("Hamburguesa armable");
    expect(lp2.groups.find((g) => g.name === "Extras")!.options.find((o) => o.name === "Tocino")!.isAvailable).toBe(false);
    expect(priceSelection(lp2, withBacon).errors.map((e) => e.code)).toContain("UNAVAILABLE");
    await db.product.updateMany({ where: { tenantId: A, name: "Tocino (porción)" }, data: { stock: 200 } });
  }, 120000);

  it("pedido por QR: se recibe sin tocar el inventario, el precio lo fija el servidor y un doble envío no duplica", async () => {
    const lp = await dish("Hamburguesa armable");
    const def = defaultSelection(lp.config), tocino = stockOf("Tocino (porción)"), carne = stockOf("Carne de res (porción)"), envase = stockOf("Envase de hamburguesa");
    const k = key();
    const sel = [...def, { id: opt(lp, "Extras", "Tocino"), quantity: 2 }];
    const r = await order([{ productId: lp.product.id, quantity: 2, selections: sel }], { idempotencyKey: k, notes: "sin prisa" });
    expect(r).toMatchObject({ duplicate: false, totalCents: 2 * 2600 });
    expect(await placeQrOrder({ slug: slugA, items: [{ productId: lp.product.id, quantity: 2, selections: sel }], customerName: "Otro", phone: phone(), notes: "", idempotencyKey: k })).toMatchObject({ orderId: r.orderId, duplicate: true });
    expect(await db.posOrder.count({ where: { tenantId: A, idempotencyKey: `qr:${k}` } })).toBe(1);
    expect([await stockOf("Tocino (porción)"), await stockOf("Carne de res (porción)"), await stockOf("Envase de hamburguesa")]).toEqual([await tocino, await carne, await envase]);   // sin descuento hasta confirmar
    const o = await db.posOrder.findFirstOrThrow({ where: { id: r.orderId } });
    expect(o).toMatchObject({ source: "QR", status: "RECEIVED", createdById: null }); expect(o.notes).toContain("Cliente Prueba");
    const item = await db.posOrderItem.findFirstOrThrow({ where: { orderId: r.orderId } });
    expect(item).toMatchObject({ quantity: 2, unitPriceCents: 2600, accountLineId: null }); expect(item.notes).toContain("Tocino ×2");
    const rows = await db.posOrderItemOption.findMany({ where: { itemId: item.id } });
    expect(rows.find((x) => x.name === "Tocino")).toMatchObject({ quantity: 2, priceCents: 800, consumeQty: 2 });
    await expectDbRejection(db.posOrderItemOption.updateMany({ where: { itemId: item.id }, data: { quantity: 1 } }), /no se edita/);
    const pend = (await pendingQrOrders(A)).find((x) => x.id === r.orderId)!;
    expect(pend).toMatchObject({ place: "Para llevar", totalCents: 5200 }); expect(pend.items[0]!.options.length).toBeGreaterThan(3);
    expect((await kitchenBoard(A)).find((c) => c.id === r.orderId)).toMatchObject({ status: "RECEIVED", source: "QR" });
  }, 120000);

  it("el pedido se valida entero: carta sin pedidos, datos del cliente, platos ocultos, opciones inválidas, cantidades, mesa, trampa del campo oculto y límites por teléfono", async () => {
    const lp = await dish("Helado artesanal");
    const ok = [{ productId: lp.product.id, quantity: 1, selections: [...defaultSelection(lp.config), { id: opt(lp, "Sabores", "Vainilla"), quantity: 1 }] }];
    await expect(order(ok, { honeypot: "http://spam" })).rejects.toThrow(/No se pudo registrar/);
    await expect(order(ok, { customerName: "   " })).rejects.toThrow(/tu nombre/);
    await expect(order(ok, { phone: "12" })).rejects.toThrow(/teléfono no es válido/);         // opcional, pero si se escribe debe ser válido
    await expect(order(ok, { idempotencyKey: "x" })).rejects.toThrow(/Pedido inválido/);
    await expect(order([])).rejects.toThrow(/vacío/);
    await expect(order(Array.from({ length: 21 }, () => ok[0]!))).rejects.toThrow(/Máximo 20/);
    await expect(order([{ ...ok[0]!, quantity: 0 }])).rejects.toThrow(/Cantidad inválida/); await expect(order([{ ...ok[0]!, quantity: 21 }])).rejects.toThrow(/Cantidad inválida/);
    await expect(order([{ productId: lp.product.id, quantity: 1, selections: [] }])).rejects.toThrow(/Falta elegir/);                // sin envase ni sabor
    await expect(order([{ productId: lp.product.id, quantity: 1, selections: [...ok[0]!.selections, { id: "inventada", quantity: 1 }] }])).rejects.toThrow(/Opción no válida/);
    await expect(order([{ productId: lp.product.id, quantity: 1, selections: [...ok[0]!.selections.slice(0, -1), { id: opt(lp, "Sabores", "Vainilla"), quantity: 9 }] }])).rejects.toThrow(/admite como máximo/);
    await expect(order([{ productId: "no-existe", quantity: 1, selections: [] }])).rejects.toThrow(/ya no está en la carta/);
    await expect(order(ok, { tableId: "mesa-falsa" })).rejects.toThrow(/mesa del código QR/);
    await expect(order(ok, { slug: slugB })).rejects.toThrow(/no está disponible|no recibe pedidos/);
    await expect(order(ok, { slug: "no-existe" })).rejects.toThrow(/no recibe pedidos|no está disponible/);
    // un plato oculto o de otro establecimiento no se pide
    await saveMenuProduct(A, uA, lp.product.id, { visible: false, featured: false, template: "ICE_CREAM", allowHalves: false, promoLabel: "", promoPrice: "" });
    await expect(order(ok)).rejects.toThrow(/ya no está en la carta/);
    await saveMenuProduct(A, uA, lp.product.id, { visible: true, featured: false, template: "ICE_CREAM", allowHalves: false, promoLabel: "", promoPrice: "" });
    // pedido a una mesa: la cuenta queda en esa mesa
    const t = await order(ok, { tableId });
    expect((await pendingQrOrders(A)).find((x) => x.id === t.orderId)!.place).toBe("Mesa Q1");
    // sin pedidos para llevar: solo desde una mesa
    await saveSettings(A, uA, { slug: slugA, enabled: true, title: "Mi carta", tagline: "", primaryColor: "#0f766e", accentColor: "#f59e0b", orderingEnabled: true, takeawayEnabled: false, contactPhone: "", note: "" });
    await expect(order(ok)).rejects.toThrow(/solo recibe pedidos desde la mesa/);
    await saveSettings(A, uA, { slug: slugA, enabled: true, title: "Mi carta", tagline: "", primaryColor: "#0f766e", accentColor: "#f59e0b", orderingEnabled: false, takeawayEnabled: true, contactPhone: "", note: "" });
    await expect(order(ok)).rejects.toThrow(/no recibe pedidos/);
    await saveSettings(A, uA, { slug: slugA, enabled: true, title: "Mi carta", tagline: "", primaryColor: "#0f766e", accentColor: "#f59e0b", orderingEnabled: true, takeawayEnabled: true, contactPhone: "", note: "" });
    // límite por teléfono: 3 y luego espera
    const same = phone();
    for (let i = 0; i < 3; i++) await order(ok, { phone: same });
    await expect(order(ok, { phone: same })).rejects.toThrow(/varios pedidos/);
    // mínima fricción: SOLO el nombre (o un identificador corto) es obligatorio; sin teléfono entra igual a «Pedidos QR por confirmar»
    const bare = await order(ok, { customerName: "Mesa 4", phone: "", notes: "" });
    const pb = (await pendingQrOrders(A)).find((x) => x.id === bare.orderId)!;
    expect(pb).toMatchObject({ status: "RECEIVED", source: "QR", notes: "Pedido por QR · Mesa 4" });
    expect(bare.duplicate).toBe(false);
  }, 120000);

  it("confirmar el pedido: el plato entra a la cuenta con el precio del servidor, descuenta receta base e insumos de las opciones UNA vez, la cocina ve las opciones y cancelar devuelve el inventario exacto", async () => {
    const lp = await dish("Hamburguesa armable");
    const before = { tocino: await stockOf("Tocino (porción)"), carne: await stockOf("Carne de res (porción)"), envase: await stockOf("Envase de hamburguesa"), lechuga: await stockOf("Lechuga (porción)"), cebolla: await stockOf("Cebolla (porción)"), pan: await stockOf("Pan brioche") };
    const noOnion = defaultSelection(lp.config).filter((s) => s.id !== opt(lp, "Vegetales", "Cebolla"));
    const r = await order([{ productId: lp.product.id, quantity: 2, selections: [...noOnion, { id: opt(lp, "Extras", "Tocino"), quantity: 1 }] }]);
    await expect(advanceOrder({ tenantId: A, userId: uA, orderId: r.orderId, expect: "RECEIVED" })).resolves.toEqual({ status: "CONFIRMED" });
    await expect(advanceOrder({ tenantId: A, userId: uA, orderId: r.orderId, expect: "RECEIVED" })).rejects.toThrow(/ya está «Confirmado»/);
    const after = { tocino: await stockOf("Tocino (porción)"), carne: await stockOf("Carne de res (porción)"), envase: await stockOf("Envase de hamburguesa"), lechuga: await stockOf("Lechuga (porción)"), cebolla: await stockOf("Cebolla (porción)"), pan: await stockOf("Pan brioche") };
    expect(after).toEqual({ tocino: before.tocino - 2, carne: before.carne - 2, envase: before.envase - 2, lechuga: before.lechuga - 2, cebolla: before.cebolla, pan: before.pan - 2 });   // sin cebolla no descuenta cebolla; 2 hamburguesas
    const o = await db.posOrder.findFirstOrThrow({ where: { id: r.orderId } });
    const d = (await tabDetail(A, o.accountId))!;
    expect(d.lines).toHaveLength(1); expect(d.lines[0]).toMatchObject({ unitPriceCents: 2200, quantity: 2, totalCents: 4400 }); expect(d.totalCents).toBe(4400);
    expect(await db.accountLineOption.findMany({ where: { lineId: d.lines[0]!.id } }).then((x) => x.map((y) => [y.productId, y.quantity]).length)).toBeGreaterThanOrEqual(4);
    const card = (await kitchenBoard(A)).find((c) => c.id === r.orderId)!;
    expect(card.items[0]!.options.some((x) => x.isRemoval && x.text === "Sin Cebolla")).toBe(true); expect(card.items[0]!.options.some((x) => x.text.startsWith("Tocino"))).toBe(true);
    // cancelar la comanda devuelve exactamente lo descontado (receta base + opciones)
    await cancelOrder({ tenantId: A, userId: uA, orderId: r.orderId, reason: "El cliente se fue", canAuthorize: true });
    expect({ tocino: await stockOf("Tocino (porción)"), carne: await stockOf("Carne de res (porción)"), envase: await stockOf("Envase de hamburguesa"), lechuga: await stockOf("Lechuga (porción)"), pan: await stockOf("Pan brioche") }).toEqual({ tocino: before.tocino, carne: before.carne, envase: before.envase, lechuga: before.lechuga, pan: before.pan });
    await expect(voidAccountLine({ tenantId: A, userId: uA, lineId: d.lines[0]!.id, reason: "otra vez" })).rejects.toThrow(/ya estaba anulado/);
    expect(await stockOf("Tocino (porción)")).toBe(before.tocino);
  }, 120000);

  it("confirmar y cobrar: el total de la cuenta es lo que vio el cliente y la venta queda en Cafetería; si falta un insumo la confirmación falla entera y el pedido sigue recibido", async () => {
    const lp = await dish("Waffle armable");
    const r = await order([{ productId: lp.product.id, quantity: 1, selections: [...defaultSelection(lp.config), { id: opt(lp, "Helado", "Vainilla"), quantity: 2 }, { id: opt(lp, "Frutas", "Fresas"), quantity: 1 }, { id: opt(lp, "Salsas", "Chocolate"), quantity: 1 }] }]);
    expect(r.totalCents).toBe(1400 + 2 * 250 + 200 + 100);
    await advanceOrder({ tenantId: A, userId: uA, orderId: r.orderId });
    const o = await db.posOrder.findFirstOrThrow({ where: { id: r.orderId } });
    const sale = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, idempotencyKey: key(), pay: cash });
    expect(sale.totalCents).toBe(r.totalCents);
    expect(Object.fromEntries((await db.saleArea.findMany({ where: { tenantId: A, saleId: sale.saleId } })).map((a) => [a.areaKey, a.amountCents]))).toEqual({ CAFETERIA: r.totalCents });
    // sin insumo: nada se descuenta y el pedido sigue recibido
    const lp2 = await dish("Helado artesanal");
    await db.product.updateMany({ where: { tenantId: A, name: "Helado de fresa (bola)" }, data: { stock: 1 } });
    const r2 = await order([{ productId: lp2.product.id, quantity: 1, selections: [...defaultSelection(lp2.config), { id: opt(lp2, "Sabores", "Fresa"), quantity: 2 }] }]);        // pide 2 bolas y queda 1
    const cucharita = await stockOf("Cucharita desechable");
    await expect(advanceOrder({ tenantId: A, userId: uA, orderId: r2.orderId })).rejects.toThrow(/Stock insuficiente/);
    expect((await db.posOrder.findFirstOrThrow({ where: { id: r2.orderId } })).status).toBe("RECEIVED");
    expect(await stockOf("Cucharita desechable")).toBe(cucharita); expect(await stockOf("Helado de fresa (bola)")).toBe(1);
    expect(await db.accountLine.count({ where: { tenantId: A, description: "Helado artesanal" } })).toBe(0);
    await cancelOrder({ tenantId: A, userId: uA, orderId: r2.orderId, reason: "Sin sabor disponible", canAuthorize: false });
    await db.product.updateMany({ where: { tenantId: A, name: "Helado de fresa (bola)" }, data: { stock: 200 } });
  }, 120000);

  it("confirmaciones simultáneas con insumos para exactamente 2: se confirman 2, el inventario nunca queda negativo y las demás siguen recibidas", async () => {
    const lp = await dish("Hamburguesa armable");
    await db.product.updateMany({ where: { tenantId: A, name: "Huevo" }, data: { stock: 2 } });
    const mk = () => order([{ productId: lp.product.id, quantity: 1, selections: [...defaultSelection(lp.config), { id: opt(lp, "Extras", "Huevo frito"), quantity: 1 }] }]);
    const orders = [await mk(), await mk(), await mk(), await mk()];
    const rs = await Promise.allSettled(orders.map((o) => advanceOrder({ tenantId: A, userId: uA, orderId: o.orderId })));
    expect(rs.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    expect(await stockOf("Huevo")).toBe(0);
    expect(await db.posOrder.count({ where: { tenantId: A, id: { in: orders.map((o) => o.orderId) }, status: "RECEIVED" } })).toBe(2);
    await db.product.updateMany({ where: { tenantId: A, name: "Huevo" }, data: { stock: 200 } });
  }, 120000);

  it("oferta, edición del constructor, incompatibilidades y borrado de opciones sin romper pedidos anteriores", async () => {
    const lp = await dish("Café especial");
    await saveMenuProduct(A, uA, lp.product.id, { visible: true, featured: true, template: "GENERIC", allowHalves: false, promoLabel: "2x1 de hoy", promoPrice: "6.50" });
    const promo = await dish("Café especial");
    expect(promo.product).toMatchObject({ basePriceCents: 650, listPriceCents: 800, promoLabel: "2x1 de hoy" });
    const r = await order([{ productId: lp.product.id, quantity: 1, selections: defaultSelection(promo.config) }]);
    expect(r.totalCents).toBe(650);
    await expect(saveMenuProduct(A, uA, lp.product.id, { visible: true, featured: false, template: "TRIDIMENSIONAL", allowHalves: false, promoLabel: "", promoPrice: "" })).rejects.toThrow(/Plantilla/);
    await expect(saveMenuProduct(A, uA, lp.product.id, { visible: true, featured: false, template: "GENERIC", allowHalves: false, promoLabel: "", promoPrice: "6,555" })).rejects.toThrow(/Precio promocional/);
    await saveMenuProduct(A, uA, lp.product.id, { visible: true, featured: false, template: "GENERIC", allowHalves: false, promoLabel: "", promoPrice: "" });
    // constructor
    const gid = await saveGroup(A, uA, lp.product.id, null, { name: "Temperatura", minSelect: 0, maxSelect: 1, allowHalves: false });
    await expect(saveGroup(A, uA, lp.product.id, null, { name: "Temperatura", minSelect: 0, maxSelect: 1, allowHalves: false })).rejects.toThrow(/Ya hay un grupo/);
    await expect(saveGroup(A, uA, lp.product.id, null, { name: "Mal", minSelect: 3, maxSelect: 1, allowHalves: false })).rejects.toThrow(/mínimo no puede superar/);
    const o1 = await saveOption(A, uA, gid, null, { name: "Caliente", price: "0", includedQty: 1, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 });
    const o2 = await saveOption(A, uA, gid, null, { name: "Frío", price: "1.50", includedQty: 0, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 });
    await expect(saveOption(A, uA, gid, null, { name: "Caliente", price: "0", includedQty: 0, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 })).rejects.toThrow(/Ya hay una opción/);
    await expect(saveOption(A, uA, gid, null, { name: "X", price: "-1", includedQty: 0, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 })).rejects.toThrow(/Precio extra/);
    await expect(saveOption(A, uA, gid, null, { name: "X", price: "1", includedQty: 2, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 })).rejects.toThrow(/incluido/);
    await expect(saveOption(A, uA, gid, null, { name: "X", price: "1", includedQty: 0, maxQty: 1, isRequired: true, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 })).rejects.toThrow(/obligatoria/);
    await expect(saveOption(A, uA, gid, null, { name: "X", price: "1", includedQty: 0, maxQty: 1, isRequired: false, isActive: true, presetKey: "dibujo-falso", consumeProductId: "", consumeQty: 1 })).rejects.toThrow(/Dibujo/);
    await expect(saveOption(A, uA, gid, null, { name: "X", price: "1", includedQty: 0, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "ajeno", consumeQty: 1 })).rejects.toThrow(/insumo no existe/);
    await addConflict(A, uA, o1, o2); await expect(addConflictDup(A, uA, o2, o1)).rejects.toThrow(/ya existe/); await expect(addConflict(A, uA, o1, o1)).rejects.toThrow(/distintas/);
    await expect(addConflict(A, uA, o1, "otra")).rejects.toThrow(/no encontrada/);
    await expect(saveOption(B, uB, gid, null, { name: "Ajena", price: "0", includedQty: 0, maxQty: 1, isRequired: false, isActive: true, presetKey: "", consumeProductId: "", consumeQty: 1 })).rejects.toThrow(/Grupo no encontrado/);
    expect((await dish("Café especial")).config.conflicts).toHaveLength(1);
    await deleteOption(A, uA, o2);
    expect((await dish("Café especial")).config.conflicts).toHaveLength(0);
    await deleteGroup(A, uA, gid);
    expect((await dish("Café especial")).groups.some((g) => g.name === "Temperatura")).toBe(false);
    await expect(deleteGroup(B, uB, gid)).rejects.toThrow(/Grupo no encontrado/);
    // lo elegido en pedidos anteriores sigue ahí aunque se borren opciones de la carta
    expect(await db.posOrderItemOption.count({ where: { tenantId: A } })).toBeGreaterThan(0);
  }, 120000);

  // ===== Food Experience 5D (migración 0032, POS del personal, reportes) =====
  it("Food Experience 5D: malteada, postre y bebida se cargan con su plantilla, el servidor los precia y aplica tamaños, tope de sabores y la incompatibilidad Hielo/Caliente", async () => {
    const shake = await dish("Malteada armable"), cake = await dish("Postre armable"), drink = await dish("Bebida especial");
    expect([shake.template, cake.template, drink.template]).toEqual(["SHAKE", "DESSERT", "DRINK"]);
    for (const lp of [shake, cake, drink]) expect(lp.groups[0]!.name).toMatch(/Tamaño|Porción/);
    // malteada: base 9.00; tamaño grande +4.00; segundo sabor +1.00; un tercer sabor supera el máximo del grupo
    const sdef = defaultSelection(shake.config);
    expect(priceSelection(shake, sdef)).toMatchObject({ unitPriceCents: 900, errors: [] });
    const grande = [...sdef.filter((x) => x.id !== opt(shake, "Tamaño", "Chica")), { id: opt(shake, "Tamaño", "Grande"), quantity: 1 }, { id: opt(shake, "Sabor", "Chocolate"), quantity: 1 }];
    expect(priceSelection(shake, grande)).toMatchObject({ unitPriceCents: 900 + 400 + 100, errors: [] });
    expect(priceSelection(shake, [...grande, { id: opt(shake, "Sabor", "Fresa"), quantity: 1 }]).errors.map((e) => e.code)).toContain("MAX");
    // postre: base 10.00; 2 bolas de vainilla (2 × 2.50); porción para compartir +6.00; quitar la base obligatoria falla
    const cdef = defaultSelection(cake.config);
    expect(priceSelection(cake, cdef)).toMatchObject({ unitPriceCents: 1000, errors: [] });
    expect(priceSelection(cake, [...cdef, { id: opt(cake, "Helado", "Vainilla"), quantity: 2 }, { id: opt(cake, "Porción", "Para compartir"), quantity: 1 }].filter((x) => x.id !== opt(cake, "Porción", "Individual"))).unitPriceCents).toBe(1000 + 500 + 600);
    expect(priceSelection(cake, cdef.filter((x) => x.id !== opt(cake, "Base", "Brownie"))).errors.map((e) => e.code)).toContain("MIN");
    // bebida: el hielo viene de serie; una taza caliente con hielo es incompatible; sin hielo sí y la comanda dice «Sin Hielo»
    const ddef = defaultSelection(drink.config);
    expect(priceSelection(drink, ddef)).toMatchObject({ unitPriceCents: 600, errors: [] });
    const hot = [...ddef.filter((x) => x.id !== opt(drink, "Servicio", "Frío")), { id: opt(drink, "Servicio", "Caliente (taza)"), quantity: 1 }];
    expect(priceSelection(drink, hot).errors.map((e) => e.code)).toContain("CONFLICT");
    const hotNoIce = hot.filter((x) => x.id !== opt(drink, "Extras", "Hielo"));
    expect(priceSelection(drink, hotNoIce)).toMatchObject({ unitPriceCents: 600, errors: [], summary: "Sin Hielo" });
    expect((await publicMenu(slugA))!.items.filter((i) => ["SHAKE", "DESSERT", "DRINK"].includes(i.template)).map((i) => i.name).sort()).toEqual(["Bebida especial", "Malteada armable", "Postre armable"]);
  }, 120000);

  it("plantillas: se guardan con la 0032, una inválida se rechaza en el servicio y en la base, y los productos conservan lo suyo al cambiar de plantilla", async () => {
    const lp = await dish("Malteada armable"), base = { visible: true, featured: false, allowHalves: false, promoLabel: "", promoPrice: "" };
    for (const template of ["DESSERT", "DRINK", "SHAKE", "GENERIC", "SHAKE"]) await saveMenuProduct(A, uA, lp.product.id, { ...base, template });
    expect((await db.menuProduct.findFirstOrThrow({ where: { tenantId: A, productId: lp.product.id } })).template).toBe("SHAKE");
    await expect(saveMenuProduct(A, uA, lp.product.id, { ...base, template: "HOLOGRAMA" })).rejects.toThrow(/Plantilla no válida/);
    await expectDbRejection(db.$executeRawUnsafe(`UPDATE "MenuProduct" SET "template" = 'HOLOGRAMA' WHERE "tenantId" = '${A}'`), /CHECK/i);
    await saveMenuProduct(A, uA, lp.product.id, { ...base, template: "SHAKE", allowHalves: true });
    expect((await db.menuProduct.findFirstOrThrow({ where: { tenantId: A, productId: lp.product.id } })).allowHalves).toBe(false);      // las mitades solo existen en pizza
    expect((await dish("Malteada armable")).groups.length).toBe(7);                                                                      // cambiar la plantilla no toca los grupos
  }, 120000);

  it("POS del personal: el plato armado se precia en el servidor, descuenta insumos una sola vez, llega a cocina con sus opciones y nota, se reintenta sin duplicar, se cobra y no cruza establecimientos", async () => {
    const lp = await dish("Hamburguesa armable");
    expect((await staffDishes(A)).map((d) => d.name)).toEqual(expect.arrayContaining(["Hamburguesa armable", "Malteada armable", "Postre armable", "Bebida especial"]));
    expect(await staffDishes(B)).toEqual([]);                                                                                            // otro establecimiento no ve platos ajenos
    const noOnion = defaultSelection(lp.config).filter((x) => x.id !== opt(lp, "Vegetales", "Cebolla"));
    const sel = [...noOnion, { id: opt(lp, "Extras", "Tocino"), quantity: 2 }];                                                          // 18.00 + 2 × 4.00 = 26.00
    const before = { tocino: await stockOf("Tocino (porción)"), carne: await stockOf("Carne de res (porción)"), envase: await stockOf("Envase de hamburguesa"), cebolla: await stockOf("Cebolla (porción)") };
    // el navegador no manda precios: aunque un cliente malicioso añadiera campos, el precio lo fija el servidor
    const priced = await priceStaffItems(A, [{ productId: lp.product.id, quantity: 2, notes: "sin prisa", selections: sel, unitPriceCents: 1 } as never]);
    expect(priced[0]!.configured).toMatchObject({ unitPriceCents: 2600 });
    const k = key();
    const r = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER", customerName: "Mostrador" }, items: priced as never, idempotencyKey: k });
    const again = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER", customerName: "Mostrador" }, items: priced as never, idempotencyKey: k });
    expect(again).toMatchObject({ duplicate: true, orderId: r.orderId });
    expect({ tocino: await stockOf("Tocino (porción)"), carne: await stockOf("Carne de res (porción)"), envase: await stockOf("Envase de hamburguesa"), cebolla: await stockOf("Cebolla (porción)") })
      .toEqual({ tocino: before.tocino - 4, carne: before.carne - 2, envase: before.envase - 2, cebolla: before.cebolla });                // 2 platos × 2 tocinos; sin cebolla no descuenta
    const item = await db.posOrderItem.findFirstOrThrow({ where: { orderId: r.orderId } });
    expect(item).toMatchObject({ unitPriceCents: 2600, quantity: 2 }); expect(item.notes!.length).toBeLessThanOrEqual(120); expect(item.notes).toContain("Nota: sin prisa");
    const card = (await kitchenBoard(A)).find((c) => c.id === r.orderId)!;
    expect(card.source).toBe("POS"); expect(card.items[0]!.options.some((x) => x.isRemoval && x.text === "Sin Cebolla")).toBe(true); expect(card.items[0]!.options.some((x) => x.text === "Tocino ×2")).toBe(true);
    expect(kitchenNote(card.items[0]!.notes, true)).toBe("sin prisa"); expect(kitchenNote("sin sal", false)).toBe("sin sal");
    expect((await orderForPrint(A, r.orderId))!.card.items[0]!.options.length).toBeGreaterThan(3);                                    // la comanda impresa lleva las opciones
    const o = await db.posOrder.findFirstOrThrow({ where: { id: r.orderId } });
    const d = (await tabDetail(A, o.accountId))!;
    expect(d.lines[0]).toMatchObject({ unitPriceCents: 2600, quantity: 2, totalCents: 5200 });
    // cobro en caja: la venta es lo que vio el cliente
    const sale = await settleTab({ tenantId: A, userId: uA, accountId: o.accountId, idempotencyKey: key(), pay: cash });
    expect(sale.totalCents).toBe(5200);
    // reglas del servidor: faltan obligatorios, opción inventada, cantidad fuera de rango, producto de otro establecimiento
    await expect(priceStaffItems(A, [{ productId: lp.product.id, quantity: 1, selections: [] }])).rejects.toThrow(/Falta elegir/);
    await expect(priceStaffItems(A, [{ productId: lp.product.id, quantity: 1, selections: [...noOnion, { id: "inventada", quantity: 1 }] }])).rejects.toThrow(/Opción no válida/);
    await expect(priceStaffItems(A, [{ productId: lp.product.id, quantity: 1, selections: [...noOnion, { id: opt(lp, "Extras", "Tocino"), quantity: 9 }] }])).rejects.toThrow(/admite como máximo/);
    const foreign = await priceStaffItems(B, [{ productId: lp.product.id, quantity: 1, selections: noOnion }]);                          // en B ese producto no tiene opciones: pasa «tal cual»…
    await expect(createOrder({ tenantId: B, userId: uB, service: { kind: "COUNTER" }, items: foreign as never, idempotencyKey: key() })).rejects.toThrow(/Producto no válido/);      // …y B no puede venderlo
    await expect(createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: [{ productId: lp.product.id, quantity: 1, configured: { unitPriceCents: -5, summary: "", options: [] } }], idempotencyKey: key() })).rejects.toThrow(/plato armado no es válido/);
    // sin existencias de un insumo la opción no se puede elegir y la comanda no se crea (todo o nada)
    const tocinoId = (await db.product.findFirstOrThrow({ where: { tenantId: A, name: "Tocino (porción)" } })).id, had = await stockOf("Tocino (porción)");
    await db.product.update({ where: { id: tocinoId }, data: { stock: 0 } });
    await expect(priceStaffItems(A, [{ productId: lp.product.id, quantity: 1, selections: [...noOnion, { id: opt(lp, "Extras", "Tocino"), quantity: 1 }] }])).rejects.toThrow(/Sin stock: Tocino/);
    await db.product.update({ where: { id: tocinoId }, data: { stock: had } });
  }, 120000);

  it("reporte de Food Experience: cuenta lo confirmado por canal, tipo, opciones, quitados e insumos; ignora anulados y pendientes; no mezcla establecimientos", async () => {
    const day = limaDate();
    const base = await foodReport(A, day, day);
    const lp = await dish("Hamburguesa armable"), drink = await dish("Bebida especial");
    const noOnion = defaultSelection(lp.config).filter((x) => x.id !== opt(lp, "Vegetales", "Cebolla"));
    // 1) personal: 2 hamburguesas sin cebolla con 1 tocino (22.00 c/u)
    const staff = await priceStaffItems(A, [{ productId: lp.product.id, quantity: 2, selections: [...noOnion, { id: opt(lp, "Extras", "Tocino"), quantity: 1 }] }]);
    const rs = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: staff as never, idempotencyKey: key() });
    // 2) QR confirmado: 1 bebida con hielo (6.00)
    const qr = await order([{ productId: drink.product.id, quantity: 1, selections: defaultSelection(drink.config) }]);
    await advanceOrder({ tenantId: A, userId: uA, orderId: qr.orderId });
    // 3) QR sin confirmar: no cuenta, solo se informa
    await order([{ productId: drink.product.id, quantity: 1, selections: defaultSelection(drink.config) }]);
    // 4) personal anulado: no cuenta
    const gone = await createOrder({ tenantId: A, userId: uA, service: { kind: "COUNTER" }, items: staff as never, idempotencyKey: key() });
    await cancelOrder({ tenantId: A, userId: uA, orderId: gone.orderId, reason: "Error de digitación", canAuthorize: true });
    const r = await foodReport(A, day, day);
    expect(r.totals.units - base.totals.units).toBe(3); expect(r.totals.valueCents - base.totals.valueCents).toBe(2 * 2200 + 600); expect(r.totals.extrasCents - base.totals.extrasCents).toBe(2 * 400);
    expect(r.totals.orders - base.totals.orders).toBe(2); expect(r.pendingQr - base.pendingQr).toBe(1);
    const ch = (rep: typeof r, s: string) => rep.channels.find((c) => c.source === s) ?? { orders: 0, units: 0, valueCents: 0 };
    expect(ch(r, "POS").units - ch(base, "POS").units).toBe(2); expect(ch(r, "QR").units - ch(base, "QR").units).toBe(1); expect(ch(r, "QR").valueCents - ch(base, "QR").valueCents).toBe(600);
    const tpl = (rep: typeof r, t: string) => rep.templates.find((x) => x.template === t)?.units ?? 0;
    expect(tpl(r, "BURGER") - tpl(base, "BURGER")).toBe(2); expect(tpl(r, "DRINK") - tpl(base, "DRINK")).toBe(1);
    const opt1 = (rep: typeof r, g: string, n: string) => rep.options.find((o) => o.group === g && o.name === n)?.units ?? 0;
    expect(opt1(r, "Extras", "Tocino") - opt1(base, "Extras", "Tocino")).toBe(2);
    const rem = (rep: typeof r) => rep.removals.find((x) => x.name === "Sin Cebolla")?.units ?? 0;
    expect(rem(r) - rem(base)).toBe(2);
    const used = (rep: typeof r, n: string) => rep.consumption.find((c) => c.name === n)?.quantity ?? 0;
    expect(used(r, "Tocino (porción)") - used(base, "Tocino (porción)")).toBe(2); expect(used(r, "Cebolla (porción)") - used(base, "Cebolla (porción)")).toBe(0);
    expect(r.cost.totalItems).toBe(r.consumption.length); expect(r.cost.cents).toBeGreaterThanOrEqual(0);
    // anular el cargo del pedido del personal lo saca del reporte
    const o = await db.posOrder.findFirstOrThrow({ where: { id: rs.orderId } });
    const line = (await tabDetail(A, o.accountId))!.lines[0]!;
    await voidAccountLine({ tenantId: A, userId: uA, lineId: line.id, reason: "El cliente se arrepintió" });
    expect((await foodReport(A, day, day)).totals.units - base.totals.units).toBe(1);
    // aislamiento y rangos
    expect((await foodReport(B, day, day)).totals).toEqual({ orders: 0, units: 0, valueCents: 0, extrasCents: 0, avgUnitCents: 0 });
    await expect(foodReport(A, "2026-13-01", day)).rejects.toThrow(/Fechas inválidas/); await expect(foodReport(A, day, "2020-01-01")).rejects.toThrow(/no puede ser anterior/);
    expect((await foodReport(A, "2020-01-01", "2020-01-02")).totals.units).toBe(0);
  }, 120000);
});
