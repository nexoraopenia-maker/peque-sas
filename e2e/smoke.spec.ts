import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// Pruebas de humo en NAVEGADOR REAL. Su razón de ser: las pruebas HTTP/unitarias dejaron pasar un defecto en el que ningún botón de
// formulario enviaba (Base UI fija type="button"). Aquí se hace clic de verdad.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ context }) => {
  // IP distinta por prueba: el límite de login es por IP y no debe contagiarse entre pruebas
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() });
});

// Next añade un role="alert" propio (anunciador de rutas): se acota al contenido de la página
const alertOf = (page: Page) => page.locator("main [role=alert]");

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Ingresar" }).click();
}

test("login: el botón envía y un error se ve en pantalla", async ({ page }) => {
  await login(page, S().owner.email, "contraseña-incorrecta");
  await expect(alertOf(page).filter({ hasText: "Credenciales inválidas" })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("login: tras 5 fallos desde una IP se limita, y el dueño legítimo entra desde otra IP", async ({ page, context }) => {
  const s = S();
  for (let i = 0; i < 5; i++) {
    await login(page, s.victim.email, `mala-${i}`);
    await expect(alertOf(page)).toContainText("Credenciales inválidas");
  }
  await login(page, s.victim.email, "mala-6");
  await expect(alertOf(page)).toContainText("Demasiados intentos");
  // Aun con la contraseña correcta, esa IP sigue limitada…
  await login(page, s.victim.email, s.victim.password);
  await expect(alertOf(page)).toContainText("Demasiados intentos");
  // …pero la cuenta NO queda bloqueada para su dueño, que entra desde otra IP
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() });
  await login(page, s.victim.email, s.victim.password);
  await expect(page).toHaveURL(/\/dashboard/);
});

test("correo inexistente y contraseña errónea dan el mismo mensaje", async ({ page }) => {
  await login(page, `nadie-${Date.now()}@example.test`, "cualquiera-123");
  await expect(alertOf(page)).toHaveText("Credenciales inválidas");
});

test("propietario nuevo: cambio obligatorio de contraseña con el botón Guardar", async ({ page }) => {
  const s = S();
  await login(page, s.owner.email, s.owner.password);
  await expect(page).toHaveURL(/\/change-password/);
  // validación visible: confirmación distinta
  await page.getByLabel("Contraseña actual").fill(s.owner.password);
  await page.getByLabel("Nueva contraseña").fill("Nueva-Segura-2026!");
  await page.getByLabel("Confirmar contraseña").fill("otra-cosa-distinta");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(alertOf(page)).toContainText("no coinciden");
  await page.getByLabel("Contraseña actual").fill(s.owner.password);
  await page.getByLabel("Nueva contraseña").fill("Nueva-Segura-2026!");
  await page.getByLabel("Confirmar contraseña").fill("Nueva-Segura-2026!");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("heading", { name: "Resumen de hoy" })).toBeVisible();
});

test("ludoteca: familia → tarifa → turno de caja → ingreso → cobro y salida → cierre de caja", async ({ page }) => {
  const s = S();
  await login(page, s.owner.email, "Nueva-Segura-2026!");
  await expect(page).toHaveURL(/\/dashboard/);

  await page.goto("/families");
  await page.getByLabel("Apoderado", { exact: true }).fill("Lucía Prueba");
  await page.locator('input[name="guardianDni"]').fill("45678912");
  await page.getByLabel("Menor", { exact: true }).fill("Mateo Prueba");
  await page.getByRole("button", { name: "Registrar familia" }).click();
  await expect(page.getByText("Familia registrada")).toBeVisible();

  await page.goto("/playground");
  // Dos formularios (tarifa y paquete) comparten etiquetas: se acota al de tarifas
  const rate = page.locator("form").filter({ has: page.getByRole("button", { name: "Crear tarifa" }) });
  await rate.getByLabel("Nombre").fill("Tarifa de prueba 45");
  await rate.getByLabel("Minutos").fill("45");
  await rate.getByLabel("Precio S/").fill("15.00");
  await rate.getByLabel("S/ por minuto extra").fill("0.40");
  await rate.getByRole("button", { name: "Crear tarifa" }).click();
  await expect(page.getByText(/Tarifa de prueba 45: 45 min/)).toBeVisible();

  await page.goto("/cash-register");
  await page.getByRole("button", { name: "Abrir turno" }).click();
  await expect(page.getByText("Turno abierto")).toBeVisible();

  // Ingreso con el buscador (la tarifa por defecto es la más corta: 30 minutos, S/ 10.00)
  await page.goto("/playground");
  await page.getByLabel("Buscar menor, apoderado, DNI o teléfono").fill("mateo prueba");
  await page.getByRole("button", { name: /Mateo Prueba/ }).click();
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page.getByText(/Mateo Prueba ingresó con la pulsera/)).toBeVisible(); // la acción terminó (antes no había aviso de éxito)

  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Mateo Prueba" });
  await expect(card).toBeVisible();
  await card.locator('select[name="pickup"]').selectOption({ label: "Lucía Prueba (apoderado)" });
  await card.getByRole("button", { name: "Cobrar y dar salida" }).click();
  // El cobro termina en el comprobante interno de la venta
  await expect(page.getByRole("heading", { name: "Comprobante interno" })).toBeVisible();
  await expect(page.getByText(/^Total\s*S\/\s*10\.00/)).toBeVisible();

  // Cierre de caja con confirmación: «Revisar cierre» no cierra; solo «Confirmar cierre» lo hace
  await page.goto("/cash-register");
  await page.getByLabel("Efectivo contado en caja (S/)").fill("10.00");
  await page.getByRole("button", { name: "Revisar cierre" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Confirmar cierre de caja")).toBeVisible();
  await expect(dlg.getByTestId("close-diff")).toHaveText(/S\/\s*0\.00/);
  await dlg.getByRole("button", { name: "Confirmar cierre" }).click();
  const closed = page.getByRole("row").filter({ hasText: "Dueña E2E" }).first();
  await expect(closed).toContainText(/S\/\s*10\.00/); // esperado = declarado
  await expect(closed).toContainText(/S\/\s*0\.00/);  // diferencia
});

test("SuperAdmin: alta de cliente real → enlace de activación → el propietario elige su contraseña", async ({ page, browser }) => {
  const s = S();
  await login(page, s.sa.email, s.sa.password);
  await expect(page).toHaveURL(/\/superadmin\/dashboard/);
  await page.getByRole("link", { name: "Nuevo cliente" }).click();
  const name = `${s.tag} Cliente UI`, email = `${s.tag}-nuevo@example.test`;
  await page.getByLabel("Nombre comercial").fill(name);
  await page.getByLabel("Nombre", { exact: true }).fill("Propietaria Nueva");
  await page.getByLabel("Correo", { exact: true }).fill(email);
  const planValue = await page.locator('select[name="planId"] option', { hasText: new RegExp(`^${s.planName} ·`) }).getAttribute("value");
  await page.locator('select[name="planId"]').selectOption(planValue!);
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByText(`Cliente creado: ${name}`)).toBeVisible();
  const link = await page.getByLabel("Enlace de activación").inputValue();
  expect(link).toMatch(/\/activate\/[A-Za-z0-9_-]{43}$/);

  // Otra persona, otro navegador (sin sesión): abre el enlace
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomIp() } });
  const owner = await ctx.newPage();
  await owner.goto(link);
  await expect(owner.getByRole("heading", { name: "Activa tu cuenta" })).toBeVisible();
  await owner.getByLabel("Contraseña", { exact: true }).fill("Mi-Contrasena-Propia-26");
  await owner.getByLabel("Repite la contraseña").fill("Mi-Contrasena-Propia-26");
  await owner.getByRole("button", { name: "Activar y entrar" }).click();
  await expect(owner).toHaveURL(/\/dashboard/);
  await expect(owner.getByText(name).first()).toBeVisible();
  // El enlace ya no sirve
  await owner.goto(link);
  await expect(alertOf(owner)).toContainText("no es válido");
  await ctx.close();
});

test("un propietario NO puede entrar a /superadmin (404)", async ({ page }) => {
  const s = S();
  await login(page, s.victim.email, s.victim.password);
  await expect(page).toHaveURL(/\/dashboard/);
  const r = await page.goto("/superadmin/dashboard");
  expect(r?.status()).toBe(404);
});

test("cierre de sesión por inactividad (31 min simulados)", async ({ page }) => {
  const s = S();
  await page.clock.install();
  await login(page, s.idle.email, s.idle.password);
  await expect(page).toHaveURL(/\/dashboard/);
  // Esperar a que el componente de inactividad esté hidratado (registra su primera marca de actividad) antes de adelantar el reloj
  await page.waitForFunction(() => localStorage.getItem("pq_last_activity") !== null);
  await page.clock.fastForward("31:00");
  await expect(page).toHaveURL(/\/login\?motivo=inactividad/, { timeout: 30_000 });
  await expect(page.getByText("se cerró por inactividad")).toBeVisible();
});

test("página no encontrada con salida clara", async ({ page }) => {
  await page.goto("/esta-pagina-no-existe");
  await expect(page.getByText("No encontramos esa página")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ir al inicio" })).toBeVisible();
});
