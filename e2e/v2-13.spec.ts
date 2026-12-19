import { expect, test, type Page } from "@playwright/test";
import { type Seed } from "./support/db";

// V2-13: el SuperAdmin edita establecimientos y planes (con revisión, confirmación y auditoría) y puede convertir una demo aunque no existan planes reales.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1366, height: 900 } });
const run = Date.now().toString(36).slice(-5);

async function loginSA(page: Page) {
  await page.context().clearCookies(); await page.goto("/login");
  await page.getByLabel("Correo").fill(S().sa.email); await page.getByLabel("Contraseña").fill(S().sa.password);
  await page.getByRole("button", { name: "Ingresar" }).click(); await expect(page).toHaveURL(/\/superadmin/);
}

test("editar un plan: revisar cambios (qué cambia y a quién afecta), confirmar y guardar", async ({ page }) => {
  await loginSA(page);
  await page.goto("/superadmin/dashboard");
  await page.getByRole("link", { name: `Editar plan ${S().planName}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: "Editar plan" })).toBeVisible();
  const f = page.getByTestId("plan-edit-form");
  const bot = await f.getByLabel("Respuestas del bot / mes").inputValue();
  await f.getByLabel("Respuestas del bot / mes").fill(String(Number(bot) + 1));
  await f.getByRole("button", { name: "Revisar cambios" }).click();
  const dlg = page.getByTestId("plan-edit-review");
  await expect(dlg).toContainText("Respuestas del bot / mes");
  await expect(dlg).toContainText(`${bot}`);
  await expect(dlg.getByRole("region", { name: "Establecimientos afectados" })).toContainText(S().tenantName);
  await expect(dlg.getByTestId("plan-edit-save")).toBeDisabled();                          // exige confirmar
  await dlg.getByRole("checkbox", { name: /Revisé el impacto/ }).check();
  await dlg.getByTestId("plan-edit-save").click();
  await expect(page.getByText(/Plan actualizado/)).toBeVisible();
  await expect(page.getByTestId("plan-edit-form").getByLabel("Respuestas del bot / mes")).toHaveValue(String(Number(bot) + 1));
  // bajar usuarios por debajo de los activos de un cliente: la revisión lo impide
  await page.getByTestId("plan-edit-form").getByLabel("Usuarios máx.").fill("1");
  await page.getByTestId("plan-edit-form").getByRole("button", { name: "Revisar cambios" }).click();
  await expect(page.getByTestId("plan-edit-review")).toContainText("No se puede guardar");
  await expect(page.getByTestId("plan-edit-review").getByTestId("plan-edit-save")).toBeDisabled();
});

test("editar datos del establecimiento desde la tabla (con confirmación)", async ({ page }) => {
  await loginSA(page);
  await page.goto("/superadmin/dashboard");
  await page.getByRole("link", { name: `Editar ${S().evTenantName}`, exact: true }).click();
  await expect(page).toHaveURL(/#editar$/);
  const f = page.getByTestId("tenant-edit-form");
  await f.getByLabel("Teléfono").fill("01 4567890"); await f.getByLabel("Dirección").fill(`Av. Prueba ${run}`);
  page.once("dialog", (d) => d.accept());
  await f.getByTestId("tenant-edit-save").click();
  await expect(page.getByText("Datos del establecimiento actualizados")).toBeVisible();
  await expect(page.getByTestId("tenant-edit-form").getByLabel("Dirección")).toHaveValue(`Av. Prueba ${run}`);
});

test("convertir una demo: crear un plan real con su configuración y elegirlo en «Convertir en cuenta real»", async ({ page }) => {
  await loginSA(page);
  await page.goto("/superadmin/demos/new");
  const name = `${S().tag} Demo V213 ${run}`;
  await page.getByLabel("Nombre comercial").fill(name);
  await page.getByLabel("Correo empresarial del administrador").fill(`${S().tag}-v213-${run}@example.test`);
  await page.getByLabel("Nombre del administrador").fill("Admin Demo");
  await page.getByRole("button", { name: "Crear demo" }).click();
  await expect(page.getByText(/Demo creada/)).toBeVisible();
  await page.getByRole("link", { name: "Ver establecimiento" }).click();
  const box = page.getByTestId("plan-from-demo");
  if (!(await box.evaluate((d: HTMLDetailsElement) => d.open))) await box.locator("summary").click();
  await box.getByLabel("Nombre del plan real").fill(`Plus ${run}`); await box.getByLabel("Precio (S/ por periodo)").fill("150");
  await box.getByRole("button", { name: "Crear plan real" }).click();
  await expect(page.getByText(/Plan real creado con la configuración de esta demo/)).toBeVisible();
  const conv = page.getByRole("region", { name: "Convertir en cuenta real" });
  await expect(conv.getByLabel("Plan de la cuenta real").locator("option", { hasText: `Plus ${run} · S/ 150.00` })).toHaveCount(1);
});
