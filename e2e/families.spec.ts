import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// Fase 2b (d): búsqueda y paginación en Familias con 300 familias sembradas.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(S().victim.email);
  await page.getByLabel("Contraseña").fill(S().victim.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const search = async (page: Page, q: string) => { await page.goto("/families"); await page.getByLabel("Buscar familia").fill(q); await page.getByRole("button", { name: "Buscar", exact: true }).click(); };

test("sin buscar: lista paginada de 20 en 20 con total y navegación", async ({ page }) => {
  await login(page);
  await page.goto("/families");
  await expect(page.getByText(/300 familias registradas · página 1 de 15/)).toBeVisible();
  expect(await page.locator("main ul > li").filter({ hasText: "Quispe" }).count()).toBeLessThanOrEqual(20);
  const first = await page.locator("main ul > li p.font-medium").first().textContent();
  await page.getByRole("link", { name: "Siguiente →" }).first().click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText(/página 2 de 15/).first()).toBeVisible();
  expect(await page.locator("main ul > li p.font-medium").first().textContent()).not.toBe(first);
});

test("busca por menor, apoderado, DNI y teléfono, sin importar tildes ni mayúsculas", async ({ page }) => {
  await login(page);
  await search(page, "MATEO QUISPE K000");
  await expect(page.getByText(/1 resultado para «MATEO QUISPE K000»/)).toBeVisible();
  await expect(page.locator("main li p.font-medium")).toHaveText(["Mateo Quispe k000"]);
  await search(page, "apoderado quispe k003");           // por el nombre del apoderado
  await expect(page.locator("main li p.font-medium")).toHaveText(["Camila Quispe k003"]);
  await search(page, "10000005");                         // por DNI
  await expect(page.locator("main li p.font-medium")).toHaveText(["Isabella Quispe k005"]);
  await search(page, "910000009");                        // por teléfono
  await expect(page.locator("main li p.font-medium")).toHaveText(["Sofía Quispe k009"]);
  await search(page, "sebastian quispe k004");            // sin tilde encuentra «Sebastián»
  await expect(page.locator("main li p.font-medium")).toHaveText(["Sebastián Quispe k004"]);
});

test("sin resultados: estado vacío; una sola letra: aviso; quitar la búsqueda vuelve a la lista", async ({ page }) => {
  await login(page);
  await search(page, "zzzzqq");
  await expect(page.getByText("Sin resultados")).toBeVisible();
  await search(page, "a");
  await expect(page.getByText("Escribe al menos 2 letras o números para buscar.")).toBeVisible();
  await page.getByRole("link", { name: "Quitar búsqueda" }).click();
  await expect(page.getByText(/300 familias registradas/)).toBeVisible();
});

test("la búsqueda con muchos resultados pagina y conserva el texto", async ({ page }) => {
  await login(page);
  await search(page, "quispe");
  await expect(page.getByText(/resultados para «quispe» · página 1 de/)).toBeVisible();
  await page.getByRole("link", { name: "Siguiente →" }).first().click();
  await expect(page).toHaveURL(/q=quispe.*page=2|page=2.*q=quispe/);
  await expect(page.getByLabel("Buscar familia")).toHaveValue("quispe");
});
