import { expect, test, type Page } from "@playwright/test";
import { seedCajaSession, seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-22 Caja simplificada, en el establecimiento «Eventos» (todos los módulos salvo WhatsApp/SUNAT; caja abierta con S/ 500).
// Productos sembrados: «Gaseosa E2E» (S/ 3,50, stock 50) y «Torta E2E» (S/ 50,00, stock 5).
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); await seedCajaSession(S().tag, "Nico Caja E2E", "CJ-N1"); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const cajaTable = (page: Page, name: string) => page.getByTestId("caja-table").filter({ has: page.getByText(`Mesa ${name}`, { exact: true }) });
const posCard = (page: Page, name: string) => page.getByTestId("table-card").filter({ hasText: name });
const add = async (page: Page, product: string, times = 1) => { for (let i = 0; i < times; i++) await page.getByRole("button", { name: `Agregar ${product}`, exact: true }).click(); };
/** Abre cuenta en una mesa desde Cafetería (cajón de pedido) con N gaseosas (S/ 3,50 c/u) y devuelve la URL de la cuenta. */
async function orderOn(page: Page, table: string, sodas: number) {
  await page.goto("/pos"); await posCard(page, table).click();
  await add(page, "Gaseosa E2E", sodas);
  await page.getByTestId("send-to-cashier").click();                              // V2-17/V2-21: en mesa, «Enviar a caja» crea la comanda y abre la cuenta (no cobra)
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  return page.url();
}

test("la vista Cobrar es corta: sesiones, mesas y venta directa; el resumen y el cierre están en su pestaña", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/cash-register");
  await expect(page.getByTestId("caja-tab-cobrar")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("caja-sessions-section")).toBeVisible();
  await expect(page.getByTestId("caja-session").filter({ hasText: "Nico Caja E2E" })).toContainText("Pulsera CJ-N1");
  await expect(page.getByTestId("caja-mesas-section")).toBeVisible();
  await expect(page.getByRole("heading", { name: /Venta directa/ })).toBeVisible();
  // nada analítico ni de cierre en la pantalla de cobro
  for (const t of ["Efectivo esperado", "Sencillo inicial", "Ventas del turno", "Ventas del turno por área", "Cierres anteriores", "Gasto del turno", "Registrar gasto"]) await expect(page.getByText(t, { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Revisar cierre" })).toHaveCount(0);
  // la pestaña del resumen conserva el detalle contable del cierre
  await page.getByTestId("caja-tab-resumen").click();
  await expect(page).toHaveURL(/vista=resumen/);
  await expect(page.getByTestId("caja-tab-resumen")).toHaveText("Cierre de turno");
  const cierre = page.getByTestId("caja-resumen");
  for (const t of ["Sencillo inicial", "Efectivo cobrado", "Gastos pagados del cajón", "Efectivo esperado", "Cierres anteriores"]) await expect(cierre).toContainText(t);
  await expect(page.getByLabel("Efectivo contado en caja (S/)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Revisar cierre" })).toBeVisible();
  // sin analítica ni gastos en Caja: ventas, medios de pago y áreas son de Reportes / «Caja por áreas»; el gasto se registra en su módulo
  for (const t of ["Ventas del turno", "Yape/Plin", "Tarjeta", "Transferencia", "Ventas del turno por área"]) await expect(cierre).not.toContainText(t);
  await expect(cierre.getByTestId("session-areas")).toHaveCount(0);
  await expect(cierre.getByRole("button", { name: "Registrar gasto" })).toHaveCount(0);
  await expect(cierre.getByTestId("caja-gastos-link")).toHaveAttribute("href", "/expenses");
  // el diálogo de cierre queda en el cuadre del efectivo (sin desglose de otros medios ni totales de ventas)
  await page.getByLabel("Efectivo contado en caja (S/)").fill("1");
  await page.getByRole("button", { name: "Revisar cierre" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Efectivo esperado"); await expect(dlg.getByTestId("close-diff")).toBeVisible();
  await expect(dlg).not.toContainText("Yape/Plin"); await expect(dlg).not.toContainText("en total");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("caja-sessions-section")).toHaveCount(0);
});

test("selector de mesas: se cobra desde Caja y la mesa vuelve sola a «Disponible» (también en el mapa de Cafetería)", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos/tables");
  for (const name of ["CJ1", "CJ2"]) {
    const f = page.getByTestId("new-table-form");
    if (!(await f.isVisible())) await page.getByText("Nueva mesa").click();
    await f.getByLabel("Nombre o número").fill(name); await f.getByLabel("Zona (salón, terraza…)").fill("Salón");
    await f.getByRole("button", { name: "Crear mesa" }).click();
    await expect(page.getByText("Mesa creada")).toBeVisible();
  }
  await orderOn(page, "CJ1", 2);        // S/ 7.00
  await orderOn(page, "CJ2", 1);        // S/ 3.50
  await page.goto("/cash-register");
  await expect(cajaTable(page, "CJ1")).toHaveAttribute("data-state", "ORDER_PENDING");
  await expect(cajaTable(page, "CJ1")).toContainText("S/ 7.00");
  await cajaTable(page, "CJ1").click();
  await expect(page.getByTestId("caja-checkout-title")).toHaveText("Mesa CJ1");
  await expect(page.getByTestId("caja-checkout-total")).toHaveText("S/ 7.00");
  await page.getByTestId("caja-settle-submit").click();
  // vuelve a Caja con el aviso, el enlace al comprobante y la mesa Disponible; la otra mesa sigue ocupada
  await expect(page).toHaveURL(/\/cash-register\?/);
  await expect(page.getByText("Mesa CJ1 cobrada. Mesa CJ1 quedó Disponible.")).toBeVisible();
  await expect(page.getByTestId("caja-sale-link")).toBeVisible();
  await expect(cajaTable(page, "CJ1")).toHaveAttribute("data-state", "FREE");
  await expect(cajaTable(page, "CJ1")).toContainText("Disponible");
  await expect(cajaTable(page, "CJ2")).not.toHaveAttribute("data-state", "FREE");
  await page.goto("/pos");
  await expect(posCard(page, "CJ1")).toHaveAttribute("data-state", "FREE");
  await expect(posCard(page, "CJ1")).toContainText("Disponible");
  // una mesa disponible no ofrece cobro
  await page.goto("/cash-register"); await cajaTable(page, "CJ1").click();
  await expect(page.getByTestId("caja-table-free")).toBeVisible();
  await expect(page.getByTestId("caja-checkout")).toHaveCount(0);
});

test("no se cobra dos veces: el segundo envío de la misma cuenta se rechaza y solo hay una venta", async ({ page, context }) => {
  await login(page, S().ev);
  await page.goto("/cash-register"); await cajaTable(page, "CJ2").click();
  await expect(page.getByTestId("caja-checkout-total")).toHaveText("S/ 3.50");
  const other = await context.newPage();                       // otra pestaña (otro cajero) con la MISMA cuenta ya abierta
  await other.goto(page.url());
  await expect(other.getByTestId("caja-checkout-total")).toHaveText("S/ 3.50");
  await page.getByTestId("caja-settle-submit").click();
  await expect(page.getByText("Mesa CJ2 cobrada. Mesa CJ2 quedó Disponible.")).toBeVisible();
  await other.getByTestId("caja-settle-submit").click();
  await expect(other.getByText("Cuenta no encontrada o ya cerrada")).toBeVisible();
  await expect(other.getByTestId("caja-sale-link")).toHaveCount(0);
  await other.close();
  await page.goto("/cash-register?vista=resumen");
  await expect(page.getByTestId("caja-resumen")).toBeVisible();
});

test("cargar la cuenta de la mesa a la sesión de un menor: se cobra con su salida y la mesa queda disponible", async ({ page }) => {
  await login(page, S().ev);
  await orderOn(page, "CJ1", 1);        // S/ 3.50
  await page.goto("/cash-register"); await cajaTable(page, "CJ1").click();
  const form = page.getByTestId("caja-charge-form");
  await form.getByLabel("O cargar toda la cuenta a (se cobra después)").selectOption({ label: "Ludoteca · Nico Caja E2E (pulsera CJ-N1)" });
  page.once("dialog", (d) => d.accept());
  await form.getByRole("button", { name: "Cargar a esa cuenta" }).click();
  await expect(page.getByText(/La cuenta pasó a Nico Caja E2E \(1 cargo\); se cobra junto con ella\. Mesa CJ1 quedó Disponible\./)).toBeVisible();
  await expect(cajaTable(page, "CJ1")).toHaveAttribute("data-state", "FREE");
  // la sesión de Caja ya incluye el consumo en su estimado (tarifa S/ 20.00 + gaseosa S/ 3.50)
  await expect(page.getByTestId("caja-session").filter({ hasText: "Nico Caja E2E" })).toContainText("estimado S/ 23.50");
  await expect(page.getByTestId("caja-session").filter({ hasText: "Nico Caja E2E" }).getByTestId("caja-session-charge")).toHaveAttribute("href", /\/playground\/live\?q=CJ-N1/);
});

test("compatibilidad con la cuenta de Cafetería: cobrar allí también deja la mesa disponible y Caja lo refleja", async ({ page }) => {
  await login(page, S().ev);
  const tabUrl = await orderOn(page, "CJ2", 1);
  await page.goto("/cash-register");
  await expect(cajaTable(page, "CJ2")).not.toHaveAttribute("data-state", "FREE");
  await page.goto(tabUrl);
  await expect(page.getByTestId("settle-form")).toBeVisible();      // «Enviar a caja» de Cafetería abre esta misma cuenta en el cobro
  await page.getByTestId("settle-submit").click();
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await page.goto("/cash-register");
  await expect(cajaTable(page, "CJ2")).toHaveAttribute("data-state", "FREE");
});

test("los gastos ya no se registran en Caja: se registran en Gastos y siguen bajando el efectivo esperado del cierre", async ({ page }) => {
  await login(page, S().ev);
  const num = (t: string) => Number(t.replace(/[^\d.]/g, ""));
  const card = (label: string) => page.getByTestId("caja-resumen").getByText(label, { exact: true }).locator("xpath=following-sibling::p").first();
  await page.goto("/cash-register?vista=resumen");
  const before = { exp: num(await card("Efectivo esperado").innerText()), spent: num(await card("Gastos pagados del cajón").innerText()) };
  await page.getByTestId("caja-gastos-link").click();
  await expect(page).toHaveURL(/\/expenses$/);
  await page.getByLabel("Descripción").fill("Bolsas de hielo V2-23");
  await page.getByLabel("Monto (S/)").fill("5.00");
  await page.getByRole("button", { name: "Registrar gasto" }).click();
  await expect(page.getByText("Gasto registrado")).toBeVisible();
  await page.goto("/cash-register?vista=resumen");
  expect(num(await card("Gastos pagados del cajón").innerText()) - before.spent).toBeCloseTo(5, 2);
  expect(before.exp - num(await card("Efectivo esperado").innerText())).toBeCloseTo(5, 2);
  await page.goto("/cash-register");
  await expect(page.getByText("Registrar gasto")).toHaveCount(0);
});

test("recepción cobra desde Caja; los retiros de efectivo siguen siendo solo del administrador", async ({ page }) => {
  await login(page, S().ev);
  await orderOn(page, "CJ1", 1);
  await login(page, S().evRecep);
  await page.goto("/cash-register");
  await expect(page.getByTestId("caja-mesas-section")).toBeVisible();
  await cajaTable(page, "CJ1").click();
  await expect(page.getByTestId("caja-checkout-total")).toHaveText("S/ 3.50");
  await page.getByTestId("caja-settle-submit").click();
  await expect(page.getByText("Mesa CJ1 cobrada. Mesa CJ1 quedó Disponible.")).toBeVisible();
  await page.goto("/cash-register?vista=resumen");
  await expect(page.getByTestId("cash-movement-form")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Revisar cierre" })).toBeVisible();     // el arqueo sigue siendo del cajero, como antes
});

test("sin desbordes en celular, tablet y escritorio (cobrar y resumen)", async ({ page }) => {
  await login(page, S().ev);
  await orderOn(page, "CJ2", 1);
  for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(size);
    for (const u of ["/cash-register", "/cash-register?vista=resumen"]) { await page.goto(u); expect(await noOverflow(page), `${u} @${size.width}`).toBe(true); }
    await page.goto("/cash-register"); await cajaTable(page, "CJ2").click();
    await expect(page.getByTestId("caja-checkout")).toBeVisible();
    expect(await noOverflow(page), `checkout @${size.width}`).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByTestId("caja-settle-submit").click();       // deja la mesa disponible
  await expect(page.getByText("Mesa CJ2 cobrada.")).toBeVisible();
});

test("integración V2-16 + V2-22: ?pedido= (para llevar en el selector de mesas) y ?cuenta= (cuenta por cobrar resaltada) conviven en la misma Caja y no duplican al menor", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos?nuevo=TAKEAWAY");
  await add(page, "Gaseosa E2E", 1);
  await page.getByTestId("send-order").click();                                              // «Enviar pedido»: la cuenta del pedido queda abierta (para llevar)
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  await page.goto("/cash-register");
  // cada menor con sesión aparece UNA vez: la tarjeta de la cuenta lleva su semáforo y su estimado (sin lista aparte)
  const nico = page.getByTestId("caja-session").filter({ hasText: "Nico Caja E2E" });
  await expect(nico).toHaveCount(1);
  await expect(nico).toContainText("Pulsera CJ-N1");
  await expect(nico.getByTestId("caja-session-charge")).toHaveAttribute("href", /\/playground\/live\?q=CJ-N1/);
  const accountId = (await page.getByTestId("cash-account").filter({ hasText: "Nico Caja E2E" }).getAttribute("id"))!.replace("cuenta-", "");
  const href = (await page.getByTestId("caja-loose").filter({ hasText: "Para llevar" }).last().getAttribute("href"))!;
  const pedido = new URL(href, "http://x").searchParams.get("pedido")!;
  expect(pedido).toBeTruthy();
  // los dos parámetros a la vez
  await page.goto(`/cash-register?pedido=${pedido}&cuenta=${accountId}`);
  await expect(page.getByTestId("caja-checkout")).toHaveAttribute("data-account", pedido);   // el cobro del pedido para llevar
  await expect(page.getByTestId("caja-checkout-title")).toContainText("Para llevar");
  await expect(page.locator(`#cuenta-${accountId}`)).toHaveClass(/ring-2/);                    // la cuenta por cobrar resaltada
  await expect(page.getByTestId("cash-account").filter({ hasText: "Nico Caja E2E" })).toHaveCount(1);
  // se cobra el pedido una sola vez (deja Caja limpia para el resto de la suite)
  await page.getByTestId("caja-settle-submit").click();
  await expect(page).toHaveURL(/\/cash-register\?/);
  await page.goto(`/cash-register?pedido=${pedido}`);
  await expect(page.getByTestId("caja-checkout")).toHaveCount(0);                              // ya cerrada: no se puede cobrar de nuevo
});
