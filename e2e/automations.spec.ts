import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// Fase 5: pantalla de automatizaciones. Todas empiezan apagadas; el propietario enciende las que quiera; la alerta «faltan 5 minutos» deja
// claro quién recibe el aviso (apoderado o aviso interno) y que no corre en Vercel Hobby; sin el módulo o sin permiso, 403 real.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const rule = (page: Page, key: string) => page.getByTestId(`rule-${key}`);
const KEYS = ["ENTRY_EXIT_NOTICE", "DAILY_PARENT_REPORT", "TUITION_REMINDER", "BIRTHDAY_GREETING", "POST_EVENT_SURVEY", "WEEKLY_OWNER_REPORT", "TIME_ALERT"];

test("el propietario ve las 7 automatizaciones APAGADAS, cuándo corren y a quién le llegan", async ({ page }) => {
  await login(page, S().auto);
  await expect(page.getByRole("complementary", { name: "Navegación principal" }).getByRole("link", { name: "Automatizaciones" })).toBeVisible();
  await page.goto("/settings/automations");
  await expect(page.getByRole("heading", { name: "Automatizaciones", level: 1 })).toBeVisible();
  for (const k of KEYS) { await expect(rule(page, k)).toBeVisible(); await expect(rule(page, k).getByText("Apagada")).toBeVisible(); await expect(rule(page, k).getByTestId(`audience-${k}`)).not.toBeEmpty(); }
  await expect(page.getByTestId("whatsapp-inactive")).toBeVisible();                        // este cliente aún no conectó WhatsApp
  await expect(page.getByTestId("migration-warning")).toHaveCount(0);                       // la base está migrada
  const note = page.getByTestId("schedule-note");
  await expect(note).toContainText("Una vez por la mañana"); await expect(note).toContainText("Una vez por la tarde"); await expect(note).toContainText("Hobby");
  // lo comercial exige consentimiento y lo dice
  await expect(rule(page, "BIRTHDAY_GREETING").getByTestId("audience-BIRTHDAY_GREETING")).toContainText("consentimiento");
});

test("alerta «faltan 5 minutos»: dice que no corre en Hobby y deja elegir y VER quién recibe el aviso", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/settings/automations");
  const r = rule(page, "TIME_ALERT");
  await expect(r.getByText("No corre en Vercel Hobby", { exact: true })).toBeVisible();
  await expect(r.getByTestId("audience-TIME_ALERT")).toContainText("apoderado");
  await expect(r.getByTestId("audience-TIME_ALERT")).toContainText("aviso interno");
  await expect(r.getByTestId("recipient-summary")).toContainText("APODERADO");
  // pasar a aviso interno con un teléfono del equipo y encenderla
  await r.getByLabel("Quién recibe el aviso").selectOption("INTERNAL");
  await r.getByLabel(/Teléfono del equipo/).fill("955 000 111");
  await r.getByLabel("Plantilla de Meta (nombre)").fill("alerta_tiempo");
  await r.getByLabel("Encender esta automatización").check();
  await r.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("«Alerta «faltan 5 minutos» en ludoteca» encendida y guardada.")).toBeVisible();
  const r2 = rule(page, "TIME_ALERT");
  await expect(r2.getByText("Encendida")).toBeVisible();
  await expect(r2.getByTestId("recipient-summary")).toContainText("AVISO INTERNO");
  await expect(r2.getByTestId("recipient-summary")).toContainText("…111");
  await expect(r2.getByTestId("recipient-summary")).toContainText("No se avisa a ningún apoderado");
  await expect(r2.getByLabel("Plantilla de Meta (nombre)")).toHaveValue("alerta_tiempo");
  // volver a apoderado y apagar
  await r2.getByLabel("Quién recibe el aviso").selectOption("GUARDIAN");
  await r2.getByLabel("Encender esta automatización").uncheck();
  await r2.getByRole("button", { name: "Guardar" }).click();
  await expect(rule(page, "TIME_ALERT").getByText("Apagada")).toBeVisible();
  await expect(rule(page, "TIME_ALERT").getByTestId("recipient-summary")).toContainText("APODERADO");
});

test("valida los datos: plantilla con formato de Meta, rangos y enlaces https", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/settings/automations");
  const t = rule(page, "TUITION_REMINDER");
  await t.getByLabel("Plantilla de Meta (nombre)").fill("Aviso Mensualidad");
  await t.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "minúsculas, números y guion bajo" })).toBeVisible();
  await page.goto("/settings/automations");
  // el rango lo frena primero el propio navegador (min/max); el servidor lo vuelve a validar (prueba unitaria de normalizeParams)
  const win = rule(page, "TIME_ALERT").getByLabel("Avisar cuando falten (minutos)");
  await win.fill("99");
  await rule(page, "TIME_ALERT").getByRole("button", { name: "Guardar" }).click();
  expect(await win.evaluate((e) => (e as HTMLInputElement).validity.rangeOverflow)).toBe(true);
  await page.goto("/settings/automations");
  await rule(page, "POST_EVENT_SURVEY").getByLabel(/Enlace de la encuesta/).fill("http://inseguro.test/x");
  await rule(page, "POST_EVENT_SURVEY").getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "https://" })).toBeVisible();
  // y lo inválido no se guardó: sigue apagada
  await page.goto("/settings/automations");
  for (const k of ["TUITION_REMINDER", "TIME_ALERT", "POST_EVENT_SURVEY"]) await expect(rule(page, k).getByText("Apagada")).toBeVisible();
});

test("guarda parámetros y plantilla de una regla de WhatsApp y los conserva", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/settings/automations");
  const t = rule(page, "TUITION_REMINDER");
  await t.getByLabel(/con cuántos días de anticipación/).fill("5");
  await t.getByLabel("Avisar el día del vencimiento").uncheck();
  await t.getByLabel("Plantilla de Meta (nombre)").fill("aviso_mensualidad");
  await t.getByLabel("Encender esta automatización").check();
  await t.getByRole("button", { name: "Guardar" }).click();
  const t2 = rule(page, "TUITION_REMINDER");
  await expect(t2.getByText("Encendida")).toBeVisible();
  await expect(t2.getByLabel(/con cuántos días de anticipación/)).toHaveValue("5");
  await expect(t2.getByLabel("Avisar el día del vencimiento")).not.toBeChecked();
  await expect(t2.getByLabel("Plantilla de Meta (nombre)")).toHaveValue("aviso_mensualidad");
});

test("sin permiso o sin el módulo: 403 real y sin enlace en el menú", async ({ page }) => {
  // ADMIN del mismo cliente: el módulo existe, pero la configuración es solo del propietario
  await login(page, S().autoAdmin);
  await expect(page.getByRole("complementary", { name: "Navegación principal" }).getByRole("link", { name: "Automatizaciones" })).toHaveCount(0);
  expect((await page.goto("/settings/automations"))?.status()).toBe(403);
  await page.context().clearCookies();
  // Propietario de un cliente que no contrató Automatizaciones
  await login(page, S().lud);
  await expect(page.getByRole("complementary", { name: "Navegación principal" }).getByRole("link", { name: "Automatizaciones" })).toHaveCount(0);
  expect((await page.goto("/settings/automations"))?.status()).toBe(403);
});

test("Fase 6a: las reglas de retiro e incidencias dicen a quién avisan, se pueden encender y la de apoderado se usa con un botón", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/settings/automations");
  const p = rule(page, "PICKUP_DENIED_ALERT"), i = rule(page, "INCIDENT_ALERT"), n = rule(page, "INCIDENT_PARENT_NOTICE");
  for (const r of [p, i, n]) { await expect(r).toBeVisible(); await expect(r.getByText("Apagada")).toBeVisible(); await expect(r.getByText("Requiere la migración 0022")).toHaveCount(0); }
  await expect(p.getByTestId("audience-PICKUP_DENIED_ALERT")).toContainText("propietario");
  await expect(i.getByTestId("audience-INCIDENT_ALERT")).toContainText("No incluye la descripción");
  await expect(n.getByTestId("audience-INCIDENT_PARENT_NOTICE")).toContainText("NO cuenta lo ocurrido");
  await expect(n.getByText("Se usa con un botón")).toBeVisible();
  await i.getByLabel("Avisar desde la gravedad").selectOption("MEDIUM");
  await i.getByLabel("Plantilla de Meta (nombre)").fill("alerta_incidencia");
  await i.getByLabel("Encender esta automatización").check();
  await i.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("«Alerta de incidencia al propietario» encendida y guardada.")).toBeVisible();
  const i2 = rule(page, "INCIDENT_ALERT");
  await expect(i2.getByText("Encendida")).toBeVisible();
  await expect(i2.getByLabel("Avisar desde la gravedad")).toHaveValue("MEDIUM");
  await i2.getByLabel("Encender esta automatización").uncheck();
  await i2.getByRole("button", { name: "Guardar" }).click();
  await expect(rule(page, "INCIDENT_ALERT").getByText("Apagada")).toBeVisible();
});
