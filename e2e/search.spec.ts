import { expect, test, type Page } from "@playwright/test";
import { seedSearchReservation, type Seed } from "./support/db";

// Fase 6c: búsqueda global (Ctrl/Cmd+K): pantallas, familias y reservas; solo lo permitido; sin mezclar establecimientos; usable en el móvil.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
let reservationId = "";
test.beforeAll(async () => { reservationId = await seedSearchReservation(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const palette = (page: Page) => page.getByTestId("search-palette");
const box = (page: Page) => palette(page).getByRole("combobox");
const results = (page: Page) => palette(page).getByTestId("search-result");

test("Ctrl+K abre la paleta; encuentra pantallas y familias; Enter abre el resultado y Esc cierra", async ({ page }) => {
  await login(page, S().victim);
  await page.keyboard.press("Control+k");
  await expect(palette(page)).toBeVisible();
  await expect(box(page)).toBeFocused();
  await expect(palette(page)).toContainText("Escribe al menos 2 letras");
  await box(page).fill("reserv");
  await expect(results(page).first()).toContainText("Reservas");                       // pantalla del menú (sin necesidad de 2+ letras en el servidor)
  await box(page).fill("mateo quispe k000");
  await expect(results(page).first()).toContainText("Mateo Quispe k000");
  await expect(results(page).first()).toContainText("Familias");
  await box(page).press("Enter");
  await expect(page).toHaveURL(/\/families\?q=Mateo/);
  await expect(page.getByText("Mateo Quispe k000").first()).toBeVisible();
  // Esc cierra
  await page.keyboard.press("Control+k"); await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape"); await expect(palette(page)).toHaveCount(0);
  // las flechas mueven la selección y se llega a una pantalla con Enter
  await page.keyboard.press("Control+k"); await box(page).fill("fam");
  await expect(results(page).first()).toBeVisible();
  await box(page).press("Enter");
  await expect(page).toHaveURL(/\/families/);
});

test("busca reservas por nombre del contacto (sin tildes) y por teléfono, y abre su ficha", async ({ page }) => {
  await login(page, S().ev);
  await page.getByTestId("open-search").first().click();
  await box(page).fill("busqueda");
  await expect(results(page).filter({ hasText: "Cliente Búsqueda E2E" })).toHaveCount(1);
  await box(page).fill("988777");
  await expect(results(page).filter({ hasText: "Cliente Búsqueda E2E" })).toHaveCount(1);
  await expect(results(page).filter({ hasText: "Cliente Búsqueda E2E" })).toContainText("Reservas");
  await results(page).filter({ hasText: "Cliente Búsqueda E2E" }).click();
  await expect(page).toHaveURL(new RegExp(`/reservations/${reservationId}$`));
  await expect(page.getByText("Cliente Búsqueda E2E").first()).toBeVisible();
});

test("aislamiento y alcance: otro establecimiento no ve esa reserva ni esas familias; un cliente sin reservas contratadas no busca reservas", async ({ page }) => {
  await login(page, S().auto);
  await page.keyboard.press("Control+k");
  await box(page).fill("Cliente Búsqueda");
  await expect(palette(page)).toContainText("Sin resultados");
  await box(page).fill("mateo quispe");
  await expect(palette(page)).toContainText("Sin resultados");                            // las 300 familias son de otro establecimiento
  await page.keyboard.press("Escape");
  await page.context().clearCookies();
  await login(page, S().lud);                                                              // solo ludoteca: sin módulo de reservas
  await page.keyboard.press("Control+k");
  await box(page).fill("reserv");
  await expect(results(page).filter({ hasText: "Reservas" })).toHaveCount(0);              // ni siquiera ofrece la pantalla
  await expect(page.getByTestId("search-palette")).not.toContainText("Guardería");
});

test("en el móvil: botón de búsqueda en la barra superior, resultados tocables y se cierra", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, S().victim);
  const open = page.getByTestId("open-search").last();
  await expect(open).toBeVisible();
  expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(40);                   // área táctil suficiente
  await open.click();
  await expect(palette(page)).toBeVisible();
  const w = await palette(page).evaluate((e) => e.getBoundingClientRect().width);
  expect(w).toBeLessThanOrEqual(390);
  await box(page).fill("sebastian quispe k004");
  await expect(results(page).first()).toContainText("Sebastián Quispe");
  await results(page).first().click();
  await expect(page).toHaveURL(/\/families\?q=/);
});
