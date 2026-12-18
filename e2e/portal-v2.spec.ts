import { expect, test } from "@playwright/test";
import { getTenantModules, issueCode, seedPortalV2Scenario, setTenantModules } from "./support/db";

// V2-7: portal de padres con membresías, talleres, pagos pendientes y avisos (establecimiento «Eventos»).
const S = () => JSON.parse(process.env.E2E_SEED!) as { tag: string };
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
let sc: Awaited<ReturnType<typeof seedPortalV2Scenario>>;
test.beforeAll(async () => { sc = await seedPortalV2Scenario(S().tag); });
const noOverflow = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("la apoderada ve avisos, membresía, talleres con solo el progreso visible y lo pendiente de pago; sin datos internos", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });                         // celular
  await page.goto("/parent-portal/login");
  await page.getByLabel("Código del establecimiento").first().fill(sc.portalCode);
  await page.getByLabel("DNI o teléfono").first().fill(sc.dni);
  await page.getByLabel("Código de acceso").fill(sc.code);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page.getByRole("heading", { name: "Mis hijos" })).toBeVisible();
  // avisos en la pantalla de inicio
  const home = page.getByTestId("portal-notices");
  await expect(home).toContainText("Pase de visitas Portal E2E");
  await expect(home).toContainText("Taller «Pintura Portal E2E» mañana a las 16:00");
  await page.getByRole("link", { name: "Hijo Portal E2E" }).click();
  await expect(page.getByTestId("portal-notices")).toContainText("vence en 3 días");
  await expect(page.getByTestId("portal-notices")).toContainText("queda 1 visita");
  // membresías
  await page.getByRole("link", { name: "Membresías" }).click();
  const m = page.getByTestId("my-membership");
  await expect(m).toHaveCount(1); await expect(m).toHaveAttribute("data-state", "EXPIRING");
  await expect(m).toContainText("Pase de visitas Portal E2E"); await expect(m).toContainText("Por vencer"); await expect(m).toContainText("Visitas");
  expect(await noOverflow(page)).toBe(true);
  // talleres
  await page.getByRole("link", { name: "Talleres" }).click();
  await expect(page.getByTestId("my-enrollment")).toContainText("Pintura Portal E2E"); await expect(page.getByTestId("my-enrollment")).toContainText("Pago pendiente (S/ 40.00)");
  await expect(page.getByTestId("my-upcoming")).toContainText("16:00–17:00");
  await expect(page.getByTestId("my-progress")).toContainText("Mezcló colores con mucha creatividad");
  const body = await page.locator("body").innerText();
  expect(body).not.toContain("NOTA-RESERVADA-DOCENTE"); expect(body).not.toContain("Profe Reservada E2E");
  expect(await noOverflow(page)).toBe(true);
  // pagos pendientes
  await page.getByRole("link", { name: "Finanzas" }).click();
  const pend = page.getByTestId("pending-payments");
  await expect(pend).toContainText("Taller «Pintura Portal E2E» · S/ 40.00"); await expect(pend).toContainText("Total pendiente: S/ 40.00");
  expect(await noOverflow(page)).toBe(true);
});

test("sin el módulo contratado, la pestaña desaparece y la dirección da 404 (el servidor lo decide, no el menú)", async ({ page }) => {
  const original = await getTenantModules(sc.tenantId);
  try {
    await setTenantModules(sc.tenantId, original.filter((x) => x !== "MEMBERSHIPS" && x !== "WORKSHOPS"));
    await page.goto("/parent-portal/login");
    await page.getByLabel("Código del establecimiento").first().fill(sc.portalCode);
    await page.getByLabel("DNI o teléfono").first().fill(sc.dni);
    // el código de la prueba anterior ya se usó: se pide uno nuevo desde la base
    const code = await issueCode(sc.tenantId, sc.dni);
    await page.getByLabel("Código de acceso").fill(code);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await page.getByRole("link", { name: "Hijo Portal E2E" }).click();
    const childUrl = page.url();
    await expect(page.getByRole("link", { name: "Membresías" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Talleres" })).toHaveCount(0);
    await expect(page.getByTestId("portal-notices")).toHaveCount(0);                 // tampoco avisos de lo no contratado
    for (const path of ["/memberships", "/workshops"]) { const r = await page.goto(childUrl + path); expect(r?.status()).toBe(404); }
  } finally { await setTenantModules(sc.tenantId, original); }
});
