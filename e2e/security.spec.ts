import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// V2-8: permisos por usuario y auditoría con valores anteriores y nuevos, en el establecimiento «Eventos» (dueño `ev`, recepción `evRecep`).
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/(dashboard|pos)(\/|\?|$)/);   // el mozo (recepción sin caja) entra directo a /pos (V2-17: /inicio)
}
const status = async (page: Page, path: string) => (await page.goto(path))?.status();
const navLink = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true });

test("el propietario quita «Usar la caja» y concede «Ver reportes» a recepción: rige de inmediato, el servidor responde 403 y la auditoría guarda el antes y el después", async ({ page }) => {
  // antes: recepción usa la caja y no ve reportes
  await login(page, S().evRecep);
  expect(await status(page, "/cash-register")).toBe(200);
  expect(await status(page, "/reports")).toBe(403);
  // el propietario ajusta los permisos
  await login(page, S().ev);
  await page.goto("/settings/users");
  const row = page.getByRole("listitem").filter({ hasText: S().evRecep.email });
  await row.getByRole("link", { name: "Permisos" }).click();
  await expect(page.getByRole("heading", { name: /Permisos de/ })).toBeVisible();
  await expect(page.getByTestId("perm-users:manage")).toContainText("Solo el propietario");                // los permisos de administración no se conceden
  await page.locator('select[name="perm:cash:use"]').selectOption("DENY");
  await page.locator('select[name="perm:reports:view"]').selectOption("GRANT");
  await page.getByRole("button", { name: "Guardar permisos" }).click();
  await expect(page.getByText(/Permisos guardados \(2 cambios\)/)).toBeVisible();
  // el propietario no tiene excepciones
  await page.goto("/settings/users");
  await expect(page.getByRole("listitem").filter({ hasText: S().ev.email }).getByRole("link", { name: "Permisos" })).toHaveCount(0);
  // después: recepción ya no entra a la caja (403 real) y sí a reportes; el menú lo refleja
  await login(page, S().evRecep);
  expect(await status(page, "/cash-register")).toBe(403);
  expect(await status(page, "/reports")).toBe(200);
  await page.goto("/dashboard");
  await expect(navLink(page, "Reportes")).toBeVisible();
  await expect(navLink(page, "Caja")).toHaveCount(0);
  // la auditoría muestra quién, qué y el valor anterior y nuevo
  await login(page, S().ev);
  await page.goto("/settings/audit?q=user.permissions");
  const entry = page.getByTestId("audit-list").locator("li", { hasText: "user.permissions" }).first();
  await expect(entry).toContainText("Dueña Eventos E2E");
  await expect(entry.getByTestId("audit-diffs")).toContainText("cash:use: — → Quitar");
  await expect(entry.getByTestId("audit-diffs")).toContainText("reports:view: — → Permitir");
  // recepción no ve la auditoría ni la pantalla de permisos
  await login(page, S().evRecep);
  expect(await status(page, "/settings/audit")).toBe(403);
  expect(await status(page, "/settings/users")).toBe(403);
});

test("al volver a «Según su rol» todo queda como antes; un cambio de producto muestra el precio anterior y el nuevo en la auditoría", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/settings/users");
  await page.getByRole("listitem").filter({ hasText: S().evRecep.email }).getByRole("link", { name: "Permisos" }).click();
  await page.locator('select[name="perm:cash:use"]').selectOption("DEFAULT");
  await page.locator('select[name="perm:reports:view"]').selectOption("DEFAULT");
  await page.getByRole("button", { name: "Guardar permisos" }).click();
  await expect(page.getByText(/Permisos guardados \(2 cambios\)/)).toBeVisible();
  await login(page, S().evRecep);
  expect(await status(page, "/cash-register")).toBe(200);
  expect(await status(page, "/reports")).toBe(403);
  // producto: el cambio de precio queda auditado con el valor anterior y el nuevo
  await login(page, S().ev);
  await page.goto("/products");
  await page.getByTestId("new-product").locator("summary").click();
  const form = page.getByTestId("new-product").locator("form");
  await form.getByLabel("Producto", { exact: true }).fill("Auditoría Prod E2E");
  await form.getByLabel("Precio de venta (S/)").fill("5.00");
  await form.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Producto creado")).toBeVisible();
  const edit = page.getByTestId("edit-product").filter({ hasText: "Auditoría Prod E2E" });
  await edit.locator("summary").click();
  await edit.getByLabel("Precio de venta (S/)").fill("6.50");
  await edit.getByLabel("Motivo del cambio de precio o costo").fill("Ajuste de la prueba de auditoría");
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Producto actualizado")).toBeVisible();
  await page.goto("/settings/audit?q=product.update&entity=Product");
  const diffs = page.getByTestId("audit-list").locator("li", { hasText: "product.update" }).first().getByTestId("audit-diffs");
  await expect(diffs).toContainText("priceCents");
  await expect(diffs).toContainText("500 → 650");
});
