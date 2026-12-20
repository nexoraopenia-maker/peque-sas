import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { client, seedTimeAccountsScenario, seedMembershipScenario, tenantIdByName, type Seed } from "./support/db";

// V2-16 en TABLET: WebKit (motor de Safari) con el tamaño táctil de un iPad. Circuito Ludoteca + Cuentas + Cafetería + Cocina + Caja y descargas.
// Emula el motor y la pantalla, no es un iPad físico: la verificación en el dispositivo real sigue pendiente.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); await seedMembershipScenario(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email); await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/(dashboard|pos)(\/|\?|$)/);   // V2-17: el login pasa por /inicio y termina en /dashboard o /pos
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
let anaBaseCents = 0;
const kid = (page: Page, name: string) => page.getByTestId("account-card").filter({ hasText: name });

test("Cuentas en tablet: tarjetas compactas sin texto cortado, con niño, apoderado, ingreso, salida, origen, total y botones táctiles", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/accounts");
  await expect(page.getByTestId("account-board")).toBeVisible();
  const ana = kid(page, "Ana Tiempo E2E");
  await expect(ana).toHaveCount(1);
  await expect(ana.getByTestId("account-origin")).toHaveText("Ludoteca");
  await expect(ana.getByTestId("account-times")).toContainText(/Ingreso \d{2}:\d{2} · Salida prevista \d{2}:\d{2}/);
  // el total inicial depende de lo que hayan cargado antes otras pruebas de la suite completa (p. ej. pos.spec carga 2 gaseosas a Ana): se guarda como base
  const t0 = await ana.getByTestId("account-total").innerText();
  expect(t0).toMatch(/^S\/\s*\d+\.\d{2}$/); anaBaseCents = Math.round(parseFloat(t0.replace(/[^\d.]/g, "")) * 100);
  expect(await noOverflow(page)).toBe(true);
  // ningún título ni botón queda cortado, y los botones miden al menos 44 px de alto (táctil)
  for (const c of await page.getByTestId("account-card").all()) {
    const t = c.getByTestId("account-title");
    expect(await t.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    for (const b of [c.getByTestId("charge-open"), c.getByTestId("go-cash")]) { const box = (await b.boundingBox())!; expect(box.height).toBeGreaterThanOrEqual(43); expect(await b.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true); }
  }
  // «Abrir cuenta» queda colapsado
  await expect(page.getByTestId("open-account-form")).toBeHidden();
});

test("Cargar consumo en el cajón táctil: el niño que ya estaba dentro recibe su cuenta al primer cargo y el total se actualiza", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/accounts");
  const ana = kid(page, "Ana Tiempo E2E");
  await ana.getByTestId("charge-open").click();
  const drawer = page.getByRole("dialog", { name: "Cargar consumo" });
  await expect(drawer).toBeVisible();
  await drawer.getByTestId("charge-product").filter({ hasText: "Gaseosa E2E" }).click();
  await expect(page.getByText("Consumo cargado a la cuenta")).toBeVisible();
  await expect(kid(page, "Ana Tiempo E2E").getByTestId("account-total")).toHaveText(`S/ ${((anaBaseCents + 350) / 100).toFixed(2)}`);
  expect(await noOverflow(page)).toBe(true);
});

test("Cafetería «Cargar a cuenta» → Cocina muestra el origen → Caja bloquea el cobro hasta entregar → entregado, se cobra", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos?nuevo=COUNTER");
  const panel = page.getByTestId("new-order-panel");
  await expect(panel.getByTestId("category-bar")).toBeVisible().catch(() => undefined);   // la barra aparece cuando hay más de una categoría
  await panel.getByRole("button", { name: "Agregar Gaseosa E2E" }).click();
  await expect(panel.getByTestId("mode-pay")).toBeEnabled();
  const select = panel.getByTestId("charge-to");
  await select.selectOption({ label: await select.locator("option", { hasText: "Ana Tiempo E2E" }).first().innerText() });
  await panel.getByTestId("mode-charge").click();
  await expect(page.getByText(/enviada a cocina y cargada a la cuenta de Ana Tiempo E2E/)).toBeVisible();
  // cocina: origen y actualización visible
  await page.goto("/kitchen");
  const k = page.getByTestId("kitchen-card").filter({ hasText: "Ana Tiempo E2E" });
  await expect(k).toContainText("Mostrador");
  await expect(k.getByTestId("kitchen-account")).toContainText("Cuenta de Ana Tiempo E2E");
  await expect(page.getByTestId("refresh-status")).toContainText("Actualizado");
  await page.getByTestId("refresh-now").click();
  await expect(page.getByTestId("refresh-now")).toHaveText("Actualizar ahora");              // la actualización terminó
  await expect(page.getByTestId("refresh-status")).toHaveAttribute("data-stale", "0");
  // caja: el pedido sin entregar bloquea el cobro de la salida y se explica
  await page.goto("/cash-register");
  const row = page.getByTestId("cash-account").filter({ hasText: "Ana Tiempo E2E" });
  await expect(row.getByTestId("cash-pending-orders")).toContainText("sin entregar");
  await expect(row.getByTestId("cash-stay")).toBeVisible();
  await expect(row.getByTestId("cash-consumption")).toBeVisible();
  // cocina (V2-17): «Despachar» en 1 toque lleva la comanda hasta entregada (sin pasos «preparar → listo → entregar»)
  // en la suite completa Ana puede tener además comandas de otras pruebas (p. ej. pos.spec) cuya tarjeta no lleva su nombre: se despachan todas las que Caja dice que faltan por entregar
  const pending = [...(await row.getByTestId("cash-pending-orders").innerText()).matchAll(/#(\d+)/g)].map((m) => m[1]!);
  expect(pending.length).toBeGreaterThan(0);
  await page.goto("/kitchen");
  for (const n of pending) {
    const card = page.getByTestId("kitchen-card").filter({ hasText: new RegExp(`#${n}(?!\\d)`) });
    await card.getByTestId("queue-dispatch").click();
    await expect(page.getByText(new RegExp(`Comanda #${n} despachada`))).toBeVisible();
  }
  await page.goto("/cash-register");
  await expect(page.getByTestId("cash-account").filter({ hasText: "Ana Tiempo E2E" }).getByTestId("cash-pending-orders")).toHaveCount(0);
  expect(await noOverflow(page)).toBe(true);
});

test("Descargas en Safari/iPad (WebKit): CSV y PDF de reportes, caja por áreas y ticket se descargan con nombre y contenido", async ({ page }) => {
  await login(page, S().ev);
  const grab = async (href: RegExp | string, click: () => Promise<void>) => {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30_000 }), click()]);
    const path = await dl.path();
    const { statSync } = await import("node:fs");
    expect(statSync(path!).size).toBeGreaterThan(20);
    return dl.suggestedFilename();
  };
  await page.goto("/reports");
  const csv = await grab(/export/, () => page.getByRole("link", { name: "Descargar CSV" }).click());
  expect(csv).toMatch(/^reporte-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
  const pdf = await grab(/export/, () => page.getByRole("link", { name: "Descargar PDF" }).click());
  expect(pdf).toMatch(/^reporte-.*\.pdf$/);
  await page.goto("/cash-register/areas");
  expect(await grab(/areas/, () => page.getByTestId("areas-csv").click())).toMatch(/^caja-por-areas-.*\.csv$/);
  // ticket: se emite desde la sesión y se descarga el PDF
  await page.goto("/playground/live");
  const li = page.locator("li[id^='sesion-']").filter({ hasText: "Carla Tiempo E2E" }).first();
  const id = (await li.getAttribute("id"))!.replace("sesion-", "");
  await page.goto(`/playground/tickets/${id}`);
  const issue = page.getByRole("button", { name: /Emitir ticket/ });
  if (await issue.count()) await issue.click();
  expect(await grab(/pdf/, () => page.getByTestId("ticket-pdf").click())).toMatch(/^ticket-T-\d{6}\.pdf$/);
  // y la nota del ticket se edita
  await page.goto(`/playground/tickets/${id}`);
  await page.getByLabel("Texto de la nota").fill("Mesa 4 · cumpleaños de Carla");
  await page.getByRole("button", { name: "Guardar nota" }).click();
  await expect(page.getByText("Nota del ticket guardada")).toBeVisible();
  await expect(page.getByTestId("ticket-note")).toContainText("Este ticket tiene una nota propia");
});

test("Establecimiento SOLO con ludoteca (sin Cafetería ni Cocina): Cuentas y Caja funcionan sin errores, sin mostrar lo no contratado", async ({ page }) => {
  const tenantId = await tenantIdByName(S().ludTenantName), c = client(), at = new Date().toISOString();
  const [child, rate] = [randomUUID(), randomUUID()];
  await c.batch([
    { sql: `INSERT INTO "PlaygroundRate" ("id","tenantId","name","minutes","priceCents","extraMinuteCents") VALUES (?,?,?,?,?,?)`, args: [rate, tenantId, "Hora solo ludoteca", 60, 2000, 50] },
    { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES (?,?,?,?)`, args: [child, tenantId, "Niño Solo Ludoteca E2E", at] },
    { sql: `INSERT INTO "PlaygroundSession" ("id","tenantId","childId","rateId","braceletCode","status","checkInAt","contractedMinutes","basePriceCents","extraMinuteCents","checkedInById") VALUES (?,?,?,?,?,'OPEN',?,60,2000,50,(SELECT "id" FROM "User" WHERE "email" = ?))`, args: [randomUUID(), tenantId, child, rate, "SL1", at, S().lud.email] },
    { sql: `INSERT INTO "CashRegisterSession" ("id","tenantId","openingBalanceCents","openedById") SELECT ?,?,0,(SELECT "id" FROM "User" WHERE "email" = ?) WHERE NOT EXISTS (SELECT 1 FROM "CashRegisterSession" WHERE "tenantId" = ? AND "status" = 'OPEN')`, args: [randomUUID(), tenantId, S().lud.email, tenantId] },   // en la suite completa otro spec ya pudo abrirlo
  ], "write");
  c.close();
  await login(page, S().lud);
  await page.goto("/playground/accounts");
  const card = kid(page, "Niño Solo Ludoteca E2E");
  await expect(card).toHaveCount(1);
  await card.getByTestId("charge-open").click();
  const drawer = page.getByRole("dialog", { name: "Cargar consumo" });
  await drawer.getByLabel("Concepto").fill("Alquiler de casillero");
  await drawer.getByLabel("Importe (S/)").fill("5.00");
  await drawer.getByRole("button", { name: "Cargar", exact: true }).click();
  await expect(kid(page, "Niño Solo Ludoteca E2E").getByTestId("account-total")).toHaveText(/S\/\s*5\.00/);
  await page.goto("/cash-register");
  const row = page.getByTestId("cash-account").filter({ hasText: "Niño Solo Ludoteca E2E" });
  await expect(row.getByTestId("cash-consumption")).toHaveText(/S\/\s*5\.00/);
  await expect(row.getByTestId("caja-session-charge")).toBeVisible();
  await expect(page.getByRole("link", { name: /Cocina|Cafetería/ })).toHaveCount(0);        // lo no contratado no se ofrece
  expect((await page.goto("/pos"))?.status()).toBe(403);
  expect((await page.goto("/kitchen"))?.status()).toBe(403);
});
