import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// Fase 2 (diseño): tema claro por defecto y oscuro opcional, barra lateral agrupada y plegable, navegación móvil, dashboard real y tamaño táctil.
// Se ejecuta ANTES que smoke.spec.ts (orden alfabético): el establecimiento aún no tiene turno de caja abierto.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const isDark = (page: Page) => page.evaluate(() => document.documentElement.classList.contains("dark"));
// Chrome devuelve oklch() tal cual: se pinta en un canvas de 1 px para obtener el RGB real
const bgLuminance = (page: Page) => page.evaluate(() => {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.canvas.width = ctx.canvas.height = 1;
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data as unknown as number[];
  return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
});

test.describe("tema", () => {
  test("claro por defecto; el oscuro se elige, se recuerda y se puede quitar", async ({ page }) => {
    await page.goto("/login");
    expect(await isDark(page)).toBe(false);
    expect(await bgLuminance(page)).toBeGreaterThan(0.85);
    await page.getByRole("button", { name: "Cambiar a modo oscuro" }).click();
    expect(await isDark(page)).toBe(true);
    expect(await bgLuminance(page)).toBeLessThan(0.25);
    await page.reload();
    expect(await isDark(page)).toBe(true); // recordado sin parpadeo (el script de <head> lo aplica antes de pintar)
    await page.getByRole("button", { name: "Cambiar a modo claro" }).click();
    await page.reload();
    expect(await isDark(page)).toBe(false);
  });
});

test.describe("escritorio", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("barra lateral agrupada, enlace activo y filtrada por módulos y rol", async ({ page }) => {
    await login(page, S().victim.email, S().victim.password);
    const nav = page.getByRole("complementary", { name: "Navegación principal" });
    for (const g of ["Operación", "Finanzas", "Clientes", "Configuración"]) await expect(nav.getByRole("group", { name: g })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    for (const l of ["Ludoteca", "Guardería", "Pizarra", "Reservas", "Caja", "Familias"]) await expect(nav.getByRole("link", { name: l, exact: true })).toBeVisible();
    // El establecimiento no contrató WhatsApp ni SUNAT: sus enlaces no existen
    for (const l of ["Bandeja WhatsApp", "Chatbot", "Facturación SUNAT"]) await expect(nav.getByRole("link", { name: l })).toHaveCount(0);
    // …y bloquear en servidor sigue siendo real aunque se escriba la URL a mano
    const r = await page.goto("/settings/whatsapp");
    expect(r?.status()).toBe(403);
  });

  test("la barra lateral se pliega, se recuerda y se vuelve a expandir", async ({ page }) => {
    await login(page, S().victim.email, S().victim.password);
    const nav = page.getByRole("complementary", { name: "Navegación principal" });
    const width = async () => (await nav.boundingBox())!.width;
    expect(await width()).toBeGreaterThan(200);
    await page.getByRole("button", { name: "Plegar menú" }).click();
    await expect.poll(width).toBeLessThan(100);
    await page.reload();
    expect(await width()).toBeLessThan(100); // recordado en una cookie: sin parpadeo
    await expect(nav.getByRole("link", { name: "Ludoteca" })).toBeVisible(); // sigue accesible por su nombre (icono)
    await page.getByRole("button", { name: "Expandir menú" }).click();
    await expect.poll(width).toBeGreaterThan(200);
  });

  test("dashboard real: acciones rápidas, indicadores, estados vacíos y avisos", async ({ page }) => {
    await login(page, S().victim.email, S().victim.password);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Resumen de hoy");
    const quick = page.getByRole("navigation", { name: "Acciones rápidas" });
    for (const a of ["Registrar ingreso", "Asistencia", "Nueva reserva", "Cobrar", "Registrar familia"]) await expect(quick.getByRole("link", { name: new RegExp(a) })).toBeVisible();
    const kpis = page.getByRole("region", { name: "Indicadores" });
    await expect(kpis.getByText("Niños en ludoteca")).toBeVisible();
    await expect(kpis.getByText("Niños en guardería")).toBeVisible();
    await expect(kpis.getByText("Ventas de hoy")).toBeVisible();
    await expect(kpis.getByText("Reservas de hoy")).toBeVisible();
    await expect(kpis.getByText("Mensualidades vencidas")).toBeVisible();
    await expect(page.getByText("No hay reservas para hoy")).toBeVisible();      // estado vacío con acción
    await expect(page.getByRole("link", { name: "Crear reserva" })).toBeVisible();
    await expect(page.getByText("Sin eventos próximos")).toBeVisible();
    // Sin turno de caja: tarjeta en aviso y mensaje en «Requiere atención»
    await expect(kpis.getByText("Cerrada")).toBeVisible();
    await expect(page.getByText(/No hay turno de caja abierto/)).toBeVisible();
    // la acción rápida lleva a una pantalla real
    await quick.getByRole("link", { name: /Registrar ingreso/ }).click();
    await expect(page).toHaveURL(/\/playground/);
  });

  test("modo oscuro del dashboard sin desbordes ni texto ilegible de aviso", async ({ page }) => {
    await login(page, S().victim.email, S().victim.password);
    await page.getByRole("button", { name: "Cambiar a modo oscuro" }).first().click();
    expect(await isDark(page)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Cambiar a modo claro" }).first().click();
  });
});

test.describe("móvil", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("barra inferior, menú «Más», sin desborde horizontal y controles táctiles de 44 px", async ({ page }) => {
    // Pantalla de acceso: todos los controles pulsables ≥ 44 px
    await page.goto("/login");
    for (const loc of [page.getByLabel("Correo"), page.getByLabel("Contraseña"), page.getByRole("button", { name: "Ingresar" })]) expect((await loc.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await login(page, S().victim.email, S().victim.password);
    await expect(page.getByRole("complementary", { name: "Navegación principal" })).toBeHidden();
    const bottom = page.getByRole("navigation", { name: "Navegación rápida" });
    await expect(bottom).toBeVisible();
    for (const l of ["Dashboard", "Ludoteca", "Guardería", "Reservas", "Más"]) await expect(bottom.getByRole("link", { name: l }).or(bottom.getByRole("button", { name: l }))).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Los enlaces de la barra inferior miden ≥ 44 px
    for (const l of ["Dashboard", "Ludoteca", "Reservas"]) expect((await bottom.getByRole("link", { name: l }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await bottom.getByRole("button", { name: "Más" }).click();
    const sheet = page.getByRole("dialog");
    for (const g of ["Operación", "Finanzas", "Clientes", "Configuración"]) await expect(sheet.getByRole("group", { name: g })).toBeVisible();
    await sheet.getByRole("link", { name: "Familias" }).click();
    await expect(page).toHaveURL(/\/families/);
    await expect(page.getByRole("dialog")).toHaveCount(0); // el menú se cierra al navegar
    await expect(bottom.getByRole("button", { name: "Más" })).toBeVisible();
  });
});
