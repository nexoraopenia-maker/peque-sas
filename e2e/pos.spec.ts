import { expect, test, type Page } from "@playwright/test";
import { seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-3 POS, comandas, cocina, mesas y caja por áreas, en el establecimiento «Eventos» (todos los módulos salvo WhatsApp/SUNAT; caja abierta con S/ 500).
// Productos sembrados: «Gaseosa E2E» (S/ 3,50, stock 50) y «Torta E2E» (S/ 50,00, stock 5).
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const card = (page: Page, name: string) => page.getByTestId("table-card").filter({ hasText: name });
const add = async (page: Page, product: string, times = 1) => { for (let i = 0; i < times; i++) await page.getByRole("button", { name: `Agregar ${product}`, exact: true }).click(); };

test("configurar: medio de pago «Link de pago» con n.º de operación y dos mesas en el mapa", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/settings/payments");
  const form = page.getByTestId("new-method-form");
  await form.getByLabel("Código (ej. LINK)").fill("link");
  await form.getByLabel("Nombre que verá el cajero").fill("Link de pago");
  await form.getByLabel("Suma en la caja como").selectOption("TARJETA");
  await form.getByLabel("Pedir n.º de operación").check();
  await form.getByRole("button", { name: "Agregar medio de pago" }).click();
  await expect(page.getByText("Método de pago guardado")).toBeVisible();
  await expect(page.getByTestId("method-row").filter({ hasText: "LINK" })).toBeVisible();
  await expect(page.getByTestId("method-row")).toHaveCount(6);                                     // los 5 de siempre + el nuevo
  // mesas
  await page.goto("/pos/tables");
  for (const name of ["T1", "T2"]) {
    const f = page.getByTestId("new-table-form");
    if (!(await f.isVisible())) await page.getByText("Nueva mesa").click();
    await f.getByLabel("Nombre o número").fill(name); await f.getByLabel("Zona (salón, terraza…)").fill("Salón");
    await f.getByRole("button", { name: "Crear mesa" }).click();
    await expect(page.getByText("Mesa creada")).toBeVisible();
  }
  const dup = page.getByTestId("new-table-form");
  if (!(await dup.isVisible())) await page.getByText("Nueva mesa").click();
  await dup.getByLabel("Nombre o número").fill("T1"); await dup.getByRole("button", { name: "Crear mesa" }).click();
  await expect(page.getByText("Ya existe una mesa llamada «T1»")).toBeVisible();
  // otras pruebas de la suite (carta QR) también crean mesas en este establecimiento: se verifica lo propio, no el total
  await expect(page.getByTestId("table-row").filter({ hasText: /\bT1\b/ })).toHaveCount(1); await expect(page.getByTestId("table-row").filter({ hasText: /\bT2\b/ })).toHaveCount(1);
  expect(await noOverflow(page)).toBe(true);
});

test("comanda en la mesa T1: va directo a la cola, la cocina la ve en «en cola», se despacha en 1 toque y el mapa usa la leyenda mínima", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos");
  await expect(card(page, "T1")).toHaveAttribute("data-state", "FREE");
  await expect(page.getByTestId("table-legend").getByText(/Disponible|Ocupada|Pide la cuenta/)).toHaveCount(3);        // leyenda reducida
  await card(page, "T1").click();
  await expect(page.getByTestId("table-panel")).toContainText("Mesa T1");                                          // el cajón abre directo en productos
  await add(page, "Gaseosa E2E", 2);
  await expect(page.getByTestId("qty-Gaseosa E2E")).toHaveText("2");
  await page.getByLabel("Nota de Gaseosa E2E").fill("sin hielo");
  await expect(page.getByTestId("builder-total")).toHaveText("S/ 7.00");
  await page.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  await expect(page).toHaveURL(/\/pos(\?|$)/);                                                                    // vuelve a la cola, no a pantallas intermedias
  await expect(card(page, "T1")).toHaveAttribute("data-simple", "OCCUPIED");
  const q = page.getByTestId("queue-queue").getByTestId("queue-card").filter({ has: page.getByText("Mesa T1", { exact: true }) });
  await expect(q).toContainText("2 × Gaseosa E2E"); await expect(q).toContainText("sin hielo");
  await card(page, "T1").click(); await page.getByTestId("open-tab").click();
  await expect(page.getByTestId("tab-title")).toHaveText("Mesa T1");
  await expect(page.getByTestId("tab-order").first()).toHaveAttribute("data-status", "CONFIRMED");
  await expect(page.getByTestId("order-status").first()).toHaveText("En cola");
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 7.00");
  // cocina: 2 listas, sin «en preparación» ni «listo»
  await page.goto("/kitchen");
  await expect(page.getByTestId("queue-qr")).toBeVisible(); await expect(page.getByTestId("queue-queue")).toBeVisible();
  await expect(page.getByRole("button", { name: /Empezar a preparar|Marcar listo/ })).toHaveCount(0);
  const k = page.getByTestId("queue-queue").getByTestId("kitchen-card").filter({ has: page.getByText("Mesa T1", { exact: true }) });
  await expect(k).toContainText("2 ×"); await expect(k).toContainText("sin hielo");
  // impresión de la comanda
  await page.goto("/kitchen");
  const printHref = await page.getByTestId("kitchen-card").filter({ hasText: "Mesa T1" }).first().getByRole("link", { name: "Imprimir" }).getAttribute("href");
  await page.goto(printHref!);
  await expect(page.getByTestId("print-order")).toContainText("COMANDA"); await expect(page.getByTestId("print-order")).toContainText("Mesa T1"); await expect(page.getByTestId("print-order")).toContainText("sin hielo");
  // despachar en 1 toque desde la cocina
  await page.goto("/kitchen");
  await page.getByTestId("kitchen-card").filter({ hasText: "Mesa T1" }).getByTestId("queue-dispatch").click();
  await expect(page.getByText(/Comanda #\d+ despachada/)).toBeVisible();
  await page.goto("/pos"); await card(page, "T1").click(); await page.getByTestId("open-tab").click();
  await expect(page.getByTestId("order-status").first()).toHaveText("Despachado");
  await page.goto("/pos"); await expect(card(page, "T1")).toHaveAttribute("data-state", "OCCUPIED");
  await page.goto("/kitchen"); await expect(page.getByTestId("kitchen-card").filter({ hasText: "Mesa T1" })).toHaveCount(0);
});

test("cancelar una comanda en cola con motivo: el inventario vuelve; configurar mesas es solo del administrador", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos"); await card(page, "T2").click();
  await add(page, "Torta E2E", 2);
  await page.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  await card(page, "T2").click(); await page.getByTestId("open-tab").click();
  await expect(page).toHaveURL(/\/pos\/tab\//);
  const tabUrl = page.url();
  // recepción
  await login(page, S().evRecep);
  expect((await page.goto("/pos/tables"))?.status()).toBe(403);                       // configurar mesas es del administrador
  // administrador
  await login(page, S().ev);
  await page.goto(tabUrl);
  await page.getByLabel("Motivo de la cancelación").fill("Cliente se retiró");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancelar comanda" }).click();
  await expect(page.getByText("Comanda cancelada (el inventario volvió al stock)")).toBeVisible();
  await expect(page.getByTestId("tab-order").first()).toHaveAttribute("data-status", "CANCELLED");
  await expect(page.getByText("Cancelada: Cliente se retiró")).toBeVisible();
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 0.00");
  await page.getByRole("button", { name: "Cerrar cuenta sin cobro" }).click();
  await expect(page.getByText("Cuenta cerrada sin cobro")).toBeVisible();
  await page.goto("/products"); await expect(page.getByTestId("product-row").filter({ hasText: "Torta E2E" })).toContainText("5");
});

test("dividir la cuenta y cobrar cada parte con medios mixtos (Efectivo + Link de pago); la venta queda en su área y medios", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos"); await card(page, "T1").click();
  await add(page, "Gaseosa E2E", 1); await add(page, "Torta E2E", 1);
  await page.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  await card(page, "T1").click(); await page.getByTestId("open-tab").click();
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 60.50");              // 2 gaseosas (7.00) + gaseosa (3.50) + torta (50.00)
  // dividir: la torta pasa a otra cuenta
  await page.getByLabel("Pasar a otra cuenta: Torta E2E").check();
  await page.getByTestId("split-submit").click();
  await expect(page.getByText(/Cuenta dividida: «Mesa T1 · cuenta 2» se cobra aparte/)).toBeVisible();
  await expect(page.getByTestId("tab-title")).toHaveText("Mesa T1 · cuenta 2");
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 50.00");
  // cobrar la torta con dos medios: S/ 20 con Link de pago (con n.º de operación) y el resto en efectivo
  const pay = page.getByTestId("settle-form");
  await pay.getByLabel("Medio de pago 1").selectOption("LINK");
  await pay.getByLabel("Importe 1 (S/, vacío = todo)").fill("20");
  await pay.getByRole("button", { name: "Agregar otro medio de pago" }).click();
  await pay.getByLabel("Medio de pago 2").selectOption("EFECTIVO");
  await pay.getByLabel("Importe 2 (S/, vacío = el resto)").fill("");
  await pay.getByLabel("N.º de operación 1").fill("OP-777");
  await page.getByTestId("settle-submit").click();
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await expect(page.getByText("Pagado con Link de pago (op. OP-777)")).toBeVisible();
  await expect(page.getByText("Pagado con Efectivo")).toBeVisible();
  await expect(page.getByTestId("sale-areas")).toContainText("Cafetería S/ 50.00");
  // la otra cuenta (gaseosas) sigue abierta; se cobra con Yape
  await page.goto("/pos"); await card(page, "T1").click(); await page.getByTestId("open-tab").click();
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 10.50");
  await page.getByTestId("settle-form").getByLabel("Medio de pago 1").selectOption("YAPE");
  await page.getByTestId("settle-submit").click();
  await expect(page.getByText("Pagado con Yape")).toBeVisible();
  await page.goto("/pos"); await expect(card(page, "T1")).toHaveAttribute("data-state", "FREE");
});

test("caja por áreas y medios, retiro de efectivo y devolución con registro aparte", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/cash-register/areas");
  await expect(page.getByTestId("areas-table")).toContainText("Cafetería");
  await expect(page.getByTestId("methods-table")).toContainText("Link de pago");
  await expect(page.getByTestId("methods-table")).toContainText("Yape");
  await expect(page.getByTestId("methods-table")).not.toContainText("Yape/Plin");              // por separado
  // caja del turno
  await page.goto("/cash-register?vista=resumen");
  await expect(page.getByTestId("session-areas")).toHaveCount(0);          // V2-23: las ventas por área ya no están en Caja (viven en «Caja por áreas»)
  const expectedBefore = await page.getByText("Efectivo esperado").locator("xpath=following-sibling::p").first().innerText();
  const f = page.getByTestId("cash-movement-form");
  await f.getByLabel("Operación").selectOption("WITHDRAWAL"); await f.getByLabel("Importe (S/)").fill("100"); await f.getByLabel("Motivo").fill("Depósito al banco");
  await f.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("Retiro de efectivo registrado")).toBeVisible();
  await expect(page.getByTestId("cash-movements")).toContainText("Depósito al banco");
  const expectedAfter = await page.getByText("Efectivo esperado").locator("xpath=following-sibling::p").first().innerText();
  const num = (s: string) => Number(s.replace(/[^\d.]/g, ""));
  expect(num(expectedBefore) - num(expectedAfter)).toBeCloseTo(100, 2);
  await f.getByLabel("Importe (S/)").fill("999999"); await f.getByLabel("Motivo").fill("Retiro imposible");
  await f.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("No hay suficiente efectivo en el cajón para este retiro")).toBeVisible();
  // el resumen de cierre incluye el retiro
  await page.getByLabel("Efectivo contado en caja (S/)").fill("1");
  await page.getByRole("button", { name: "Revisar cierre" }).click();
  await expect(page.getByText("± Ingresos y retiros de efectivo")).toBeVisible();
  await page.keyboard.press("Escape");
  // devolución: última venta (cobrada con Yape), solo con el medio con que se cobró. «Últimas ventas» está en la vista Cobrar (V2-22)
  await page.goto("/cash-register");
  await page.getByRole("link", { name: /Venta ·/ }).first().click();
  await page.getByText("Devolver dinero de esta venta").click();
  const r = page.getByTestId("refund-form");
  await r.getByLabel("Importe a devolver (S/)").fill("3.50"); await r.getByLabel("Motivo").fill("Gaseosa en mal estado");
  page.once("dialog", (d) => d.accept());
  await r.getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page.getByText("Devolución registrada")).toBeVisible();
  await expect(page.getByTestId("sale-refunds")).toContainText("Gaseosa en mal estado");
  await expect(page.getByTestId("sale-refunds")).toContainText("Neto de la venta");
  await page.getByText("Devolver dinero de esta venta").click();
  await r.getByLabel("Importe a devolver (S/)").fill("100"); await r.getByLabel("Motivo").fill("Demasiado");
  page.once("dialog", (d) => d.accept());
  await r.getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page.getByText(/solo se pueden devolver S\/ 7\.00/)).toBeVisible();
  // la caja por áreas resta la devolución
  await page.goto("/cash-register/areas");
  await expect(page.getByTestId("sum-Devoluciones")).toHaveText("S/ 3.50");
  // recepción no ve el formulario de retiros ni puede devolver
  await login(page, S().evRecep);
  await page.goto("/cash-register?vista=resumen"); await expect(page.getByTestId("cash-movement-form")).toHaveCount(0);
});

test("para llevar y mostrador: pedido con nombre del cliente; «Cobrar ahora» desde la cola; el pedido pagado sigue en cocina hasta despacharlo", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos");
  await page.getByTestId("new-takeaway").click();
  const panel = page.getByTestId("new-order-panel");
  await panel.getByLabel("Nombre del cliente (opcional)").fill("Luis");
  await add(page, "Gaseosa E2E", 3);
  await panel.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  const luis = page.getByTestId("queue-card").filter({ hasText: "Luis" });
  await luis.getByTestId("quick-pay-open").click();
  await expect(luis.getByTestId("quick-pay")).toBeVisible();
  await luis.getByTestId("quick-pay-submit").click();                                         // paga todo con el primer medio (Efectivo)
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await page.goto("/kitchen");
  const k = page.getByTestId("kitchen-card").filter({ hasText: "Para llevar" }).filter({ hasText: "Luis" });
  await expect(k).toContainText("Cobrado");
  await k.getByTestId("queue-dispatch").click();
  await expect(page.getByText(/Comanda #\d+ despachada/)).toBeVisible();
  await page.goto("/pos"); await page.getByTestId("new-counter").click();
  await add(page, "Gaseosa E2E", 1);
  await page.getByTestId("new-order-panel").getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByTestId("loose-tab").filter({ hasText: "Mostrador #" }).first()).toBeVisible();
});

test("cargar la cuenta al menor en ludoteca (se cobra con su salida) y descargar la caja por áreas en CSV", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos"); await page.getByTestId("new-counter").click();
  await add(page, "Gaseosa E2E", 2);
  await page.getByTestId("new-order-panel").getByRole("button", { name: "Enviar pedido" }).click();
  const n = (await page.getByText(/Comanda #\d+ enviada a cocina/).innerText()).match(/#(\d+)/)![1];
  const q = page.getByTestId("queue-card").filter({ hasText: `#${n}` });
  await q.getByTestId("charge-to").locator("summary").click();                                // «Cargar a cuenta» en 1 toque desde la cola
  const opt = await q.getByTestId("charge-to").locator("option", { hasText: "Ana Tiempo E2E" }).getAttribute("value");
  await q.getByLabel("Destino").selectOption(opt!);
  await q.getByTestId("charge-to-submit").click();
  await expect(page.getByText(/La cuenta pasó a Ana Tiempo E2E/)).toBeVisible();
  await page.goto("/playground/live");
  const ana = page.locator("li, article").filter({ hasText: "Ana Tiempo E2E" }).filter({ has: page.getByTestId("account-panel") }).last();
  await ana.getByTestId("account-panel").locator("summary").click();
  await expect(ana.getByTestId("account-panel")).toContainText("Gaseosa E2E");
  const res = await page.request.get("/cash-register/areas/export?from=2020-01-01&to=2099-12-31");
  expect(res.status()).toBe(400);                                                         // rango demasiado largo
  const ok = await page.request.get("/cash-register/areas/export");
  expect(ok.status()).toBe(200); expect(ok.headers()["content-type"]).toContain("text/csv");
  expect(await ok.text()).toContain("POR MEDIO DE PAGO");
  await login(page, S().lud);
  expect((await page.request.get("/cash-register/areas/export")).status()).toBe(200);     // la caja es núcleo: todos los establecimientos
});

test("vistas móviles sin desbordes: mapa, cocina y cuenta", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await login(page, S().ev);
  for (const u of ["/pos", "/kitchen", "/cash-register/areas", "/pos/tables", "/settings/payments"]) { await page.goto(u); expect(await noOverflow(page), u).toBe(true); }
  await page.goto("/pos"); await page.getByTestId("new-counter").click(); expect(await noOverflow(page)).toBe(true);
});

test("el módulo es opcional: sin «Cafetería y comandas» no hay acceso (403) ni menú", async ({ page }) => {
  await login(page, S().lud);                                          // plantilla «Solo ludoteca»: sin POS
  for (const u of ["/pos", "/kitchen", "/pos/tables"]) { const r = await page.goto(u); expect(r?.status(), u).toBe(403); }
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Cafetería y mesas" })).toHaveCount(0);
  await login(page, S().ev);
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Cafetería y mesas" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Cocina" }).first()).toBeVisible();
});
