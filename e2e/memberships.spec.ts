import { expect, test, type Page } from "@playwright/test";
import { seedMembershipScenario, seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-4 Membresías, paquetes y fidelización, en el establecimiento «Eventos» (todos los módulos salvo WhatsApp/SUNAT; caja abierta con S/ 500).
// Familia sembrada: «Familia Membresía E2E» (DNI 40999111, 300 puntos) con «Hijo Mem E2E» (sesión abierta, 50 min) y «Hija Mem E2E».
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); await seedMembershipScenario(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const search = async (page: Page) => { const f = page.locator("form").filter({ has: page.getByLabel("Apoderado: DNI, teléfono o nombre") }); await f.getByLabel("Apoderado: DNI, teléfono o nombre").fill("40999111"); await f.getByRole("button").click(); };
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("planes: se crean con visitas, horas, descuento y días permitidos; no se repite el nombre", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/memberships/plans");
  const f = page.getByTestId("new-plan-form");
  await f.getByLabel("Nombre", { exact: true }).fill("Pack 5 visitas E2E");
  await f.getByLabel("Tipo", { exact: true }).selectOption("VISITS");
  await f.getByLabel("Precio (S/)").fill("80");
  await f.getByLabel("Duración (días, vacío = sin vencimiento)").fill("");
  await f.getByLabel("Visitas incluidas (vacío = ilimitadas)").fill("5");
  await f.getByLabel("Niños incluidos").fill("2");
  await f.getByLabel("Compartible entre hermanos o familiares").check();
  await f.getByRole("button", { name: "Crear plan" }).click();
  await expect(page.getByText("Plan creado")).toBeVisible();
  await f.getByLabel("Nombre", { exact: true }).fill("Mensual E2E");
  await f.getByLabel("Precio (S/)").fill("120");
  await f.getByLabel("Duración (días, vacío = sin vencimiento)").fill("30");
  await f.getByLabel("Visitas incluidas (vacío = ilimitadas)").fill("");
  await f.getByLabel("Descuento en tiempo extra y productos (%)").fill("10");
  await f.getByLabel("Niños incluidos").fill("1");
  await f.getByRole("button", { name: "Crear plan" }).click();
  await expect(page.getByTestId("plan-row")).toHaveCount(2);
  await f.getByLabel("Nombre", { exact: true }).fill("Mensual E2E"); await f.getByLabel("Precio (S/)").fill("1");
  await f.getByLabel("Duración (días, vacío = sin vencimiento)").fill("30");
  await f.getByRole("button", { name: "Crear plan" }).click();
  await expect(page.getByText("Ya existe un plan llamado «Mensual E2E»")).toBeVisible();
  await f.getByLabel("Nombre", { exact: true }).fill("Vacío E2E"); await f.getByLabel("Precio (S/)").fill("10"); await f.getByLabel("Duración (días, vacío = sin vencimiento)").fill(""); await f.getByLabel("Descuento en tiempo extra y productos (%)").fill("0");
  await f.getByRole("button", { name: "Crear plan" }).click();
  await expect(page.getByText(/El plan no da nada/)).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
});

test("vender el paquete a la familia: se cobra en caja, queda con 5 visitas y el historial", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/memberships");
  await page.getByTestId("plan-card").filter({ hasText: "Pack 5 visitas E2E" }).getByTestId("sell-plan").click();
  await page.getByLabel("Apoderado: DNI, teléfono o nombre").fill("40999111");
  await page.getByRole("button", { name: "Buscar apoderado" }).click();
  const f = page.getByTestId("sell-form");
  await expect(f).toContainText("Familia Membresía E2E");
  await f.getByLabel("Hija Mem E2E").uncheck();                                         // el plan cubre 2 niños; se deja solo al hijo con sesión
  await f.getByTestId("sell-submit").click();
  await expect(page.getByText("Membresía vendida y cobrada")).toBeVisible();
  await expect(page.getByTestId("membership-title")).toHaveText("Pack 5 visitas E2E");
  await expect(page.getByTestId("left-visits")).toHaveText("5");
  await expect(page.getByTestId("ledger-row")).toHaveCount(1); await expect(page.getByTestId("ledger")).toContainText("Compra");
  await expect(page.getByTestId("membership-state")).toHaveText("Activa");
  // la venta quedó en el área Membresías
  await page.getByRole("link", { name: "ver cobro" }).click();
  await expect(page.getByTestId("sale-areas")).toContainText("Membresías y cuponeras S/ 80.00");
  await page.goto("/memberships");
  await expect(page.getByTestId("kpi-Activas")).not.toHaveText("0");
  await expect(page.getByTestId("membership-row").filter({ hasText: "Pack 5 visitas E2E" })).toContainText("Hijo Mem E2E");
});

test("la pantalla en vivo muestra la membresía y la salida la aplica: la visita sale del saldo UNA vez", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Hijo Mem E2E" }).filter({ has: page.getByTestId("membership-chip") }).first();
  await expect(card.getByTestId("membership-chip")).toContainText("Pack 5 visitas E2E");
  await expect(card).toContainText("Membresía «Pack 5 visitas E2E»: 60 min cubiertos");
  await expect(card).toContainText("Total a cobrar");
  await card.getByLabel("¿Quién retira?").selectOption({ index: 1 });
  await card.getByRole("button", { name: "Cobrar y dar salida" }).click();
  await expect(page).toHaveURL(/\/playground\/live/);
  await page.goto("/memberships"); await page.getByTestId("membership-row").filter({ hasText: "Pack 5 visitas E2E" }).getByRole("link").click();
  await expect(page.getByTestId("left-visits")).toHaveText("4");
  await expect(page.getByTestId("ledger")).toContainText("Visita: 60 min cubiertos");
  await expect(page.getByTestId("ledger-row")).toHaveCount(2);
});

test("ajuste con motivo, hermano compartido, cancelación y renovación", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/memberships"); await page.getByTestId("membership-row").filter({ hasText: "Pack 5 visitas E2E" }).getByRole("link").click();
  const adj = page.getByTestId("adjust-form");
  await adj.getByLabel("Visitas (+/−)").fill("-10"); await adj.getByLabel("Motivo del ajuste").fill("Prueba de saldo negativo");
  await adj.getByRole("button", { name: "Aplicar ajuste" }).click();
  await expect(page.getByText(/saldo quedaría negativo/)).toBeVisible();
  await adj.getByLabel("Visitas (+/−)").fill("2"); await adj.getByLabel("Motivo del ajuste").fill("Cortesía por la espera");
  await adj.getByRole("button", { name: "Aplicar ajuste" }).click();
  await expect(page.getByTestId("left-visits")).toHaveText("6");
  // hermana
  await page.getByLabel("Agregar hermano o familiar").selectOption({ label: "Hija Mem E2E" });
  await page.getByRole("button", { name: "Agregar niño" }).click();
  await expect(page.getByText("Niño agregado a la membresía")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Niños cubiertos (2 de 2)" })).toBeVisible();
  await page.getByRole("button", { name: "Quitar a Hija Mem E2E" }).click();
  await expect(page.getByRole("heading", { name: "Niños cubiertos (1 de 2)" })).toBeVisible();
  // cancelar
  await page.getByTestId("cancel-form").getByLabel("Motivo de la cancelación").fill("Se mudaron de ciudad");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancelar membresía" }).click();
  await expect(page.getByText("Membresía cancelada")).toBeVisible();
  await expect(page.getByTestId("membership-state")).toHaveText("Cancelada");
  await expect(page.getByTestId("adjust-form")).toHaveCount(0);
  // una membresía mensual: pago pendiente y luego cobro
  await page.goto("/memberships");
  const href = await page.getByTestId("plan-card").filter({ hasText: "Mensual E2E" }).getByTestId("sell-plan").getAttribute("href");
  await page.goto(`${href}&q=40999111`);
  const f = page.getByTestId("sell-form");
  await f.getByLabel("Hija Mem E2E").check(); await f.getByLabel("Hijo Mem E2E").uncheck();
  await f.getByLabel("Dejar con pago pendiente (no se podrá usar hasta cobrarla)").check();
  await f.getByTestId("sell-submit").click();
  await expect(page.getByText("Membresía registrada con pago pendiente")).toBeVisible();
  await expect(page.getByTestId("membership-state")).toHaveText("Pago pendiente");
  await page.getByTestId("pay-pending-form").getByRole("button", { name: "Cobrar y activar" }).click();
  await expect(page.getByText("Pago registrado: la membresía está activa")).toBeVisible();
  await expect(page.getByTestId("membership-state")).toHaveText("Activa");
  await page.getByTestId("renew-form").getByRole("button", { name: "Renovar membresía" }).click();
  await expect(page.getByText("Membresía renovada")).toBeVisible();
  await expect(page.getByTestId("ledger")).toContainText("Renovación");
});

test("recompensas: canje de minutos con puntos, beneficio por frecuencia y clientes frecuentes", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/marketing/rewards");
  const nf = page.getByTestId("new-reward-form");
  await nf.getByLabel("Nombre", { exact: true }).fill("15 min gratis E2E"); await nf.getByLabel("Tipo", { exact: true }).selectOption("MINUTES");
  await nf.getByLabel("Puntos que cuesta").fill("100"); await nf.getByLabel("Valor (min, % o S/ según el tipo)").fill("15");
  await nf.getByRole("button", { name: "Crear recompensa" }).click();
  await expect(page.getByText("Recompensa creada")).toBeVisible();
  await search(page);
  const panel = page.getByTestId("redeem-panel");
  const before = Number(await panel.getByTestId("points-available").innerText());            // 300 de la siembra más los puntos ganados con las ventas de las pruebas anteriores
  expect(before).toBeGreaterThanOrEqual(300);
  await panel.getByLabel("Menor que recibe (15 min gratis E2E)").selectOption({ label: "Hija Mem E2E" });
  await panel.getByRole("button", { name: "Canjear 15 min gratis E2E" }).click();
  await expect(page.getByText("Canje listo: 15 min agregados al saldo del menor")).toBeVisible();
  await search(page);
  await expect(page.getByTestId("points-available")).toHaveText(String(before - 100));
  const rf = page.getByTestId("new-rule-form");
  await rf.getByLabel("Nombre", { exact: true }).fill("Frecuente E2E"); await rf.getByLabel("Visitas requeridas").fill("1"); await rf.getByLabel("En los últimos (días)").fill("30"); await rf.getByLabel("Descuento (%)").fill("15");
  await rf.getByRole("button", { name: "Crear beneficio" }).click();
  await expect(page.getByTestId("rule-row").filter({ hasText: "Frecuente E2E" })).toContainText("15 %");
  await expect(page.getByTestId("frequent-table")).toBeVisible();
});

test("permisos, módulo opcional y vistas móviles", async ({ page }) => {
  await login(page, S().evRecep);
  expect((await page.goto("/memberships/plans"))?.status()).toBe(403);                  // los planes los administra el administrador
  expect((await page.goto("/memberships"))?.status()).toBe(200);
  await login(page, S().lud);
  expect((await page.goto("/memberships"))?.status()).toBe(403);                         // «Solo ludoteca» no contrató membresías
  await login(page, S().ev);
  await page.setViewportSize({ width: 390, height: 800 });
  for (const u of ["/memberships", "/memberships/plans", "/marketing/rewards"]) { await page.goto(u); expect(await noOverflow(page), u).toBe(true); }
});
