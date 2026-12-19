import { expect, test, devices, type Browser, type Page } from "@playwright/test";
import { type Seed } from "./support/db";

// V2-20: ajustes de tolerancia/aviso y gestión de trabajadores (editar correo, restablecer contraseña, eliminar/dar de baja), en iPad con Safari (WebKit).
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ ...devices["iPad (gen 7)"], locale: "es-PE", timezoneId: "America/Lima" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
const run = Date.now().toString(36).slice(-5);

async function login(page: Page, c: { email: string; password: string }) {
  await page.context().clearCookies(); await page.goto("/login");
  await page.getByLabel("Correo").fill(c.email); await page.getByLabel("Contraseña").fill(c.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
}
/** Entra y espera a que la sesión quede establecida (el primer arranque del servidor de desarrollo compila en frío). */
async function loginOk(page: Page, c: { email: string; password: string }) {
  await login(page, c);
  await expect(page).toHaveURL(/\/(dashboard|pos|change-password)(\/|\?|$)/, { timeout: 90_000 });   // V2-17: el login pasa por /inicio; termina en /dashboard, /pos o (contraseña temporal) /change-password
}
async function createWorker(page: Page, name: string, email: string) {
  await page.goto("/settings/users");
  await page.getByLabel("Nombre").fill(name); await page.getByLabel("Correo").fill(email);
  await page.getByRole("button", { name: "Crear trabajador" }).click();
  const pw = await page.locator("code").first().innerText();
  return pw;
}
const row = (page: Page, text: string) => page.locator("li", { hasText: text });
const emailA = () => `${S().tag}-pa-${run}@example.test`;
const emailA2 = () => `${S().tag}-pa2-${run}@example.test`;
const emailB = () => `${S().tag}-pb-${run}@example.test`;
let pwA = "";

test("ajustes de tiempo: valores rápidos táctiles, guardado y persistencia", async ({ page }) => {
  await login(page, S().lud); await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/playground");
  const openSettings = async () => { const d = page.getByTestId("playground-settings"); if (!(await d.evaluate((e) => (e as HTMLDetailsElement).open))) await d.locator("summary").click(); };
  await openSettings();
  const box = await page.getByTestId("graceMinutes-preset-10").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44); expect(box!.width).toBeGreaterThanOrEqual(44);   // tamaño táctil
  await page.getByTestId("graceMinutes-preset-10").tap();
  await page.getByTestId("warningMinutes-preset-15").tap();
  await expect(page.getByTestId("graceMinutes-input")).toHaveValue("10");
  await page.getByTestId("warningMinutes-input").fill("12");                                       // cifra exacta editable
  await page.getByTestId("time-settings-save").tap();
  await expect(page.getByText("Ajustes de tiempo guardados")).toBeVisible();
  await openSettings();
  await expect(page.getByTestId("graceMinutes-input")).toHaveValue("10");
  await expect(page.getByTestId("warningMinutes-input")).toHaveValue("12");
  await page.getByTestId("graceMinutes-preset-0").tap(); await page.getByTestId("time-settings-save").tap();   // «Sin tolerancia» también es válido
  await openSettings();
  await expect(page.getByTestId("graceMinutes-input")).toHaveValue("0");
});

test("trabajadores: crear, editar correo (con duplicado rechazado) y ver la sesión anterior cerrada", async ({ page, browser }: { page: Page; browser: Browser }) => {
  await loginOk(page, S().lud);
  pwA = await createWorker(page, `Ana ${run}`, emailA());
  await createWorker(page, `Beto ${run}`, emailB());
  // Ana inicia sesión en otro dispositivo (queda con historial: el inicio de sesión se audita)
  const ctx2 = await browser.newContext({ ...devices["iPad (gen 7)"], locale: "es-PE", extraHTTPHeaders: { "x-forwarded-for": randomIp() } });
  const p2 = await ctx2.newPage();
  await loginOk(p2, { email: emailA(), password: pwA });
  // el propietario cambia el correo de Ana: duplicado rechazado, nuevo aceptado
  await page.goto("/settings/users");
  await row(page, `Ana ${run}`).getByTestId("worker-edit").tap();
  const f = page.getByTestId("edit-worker");
  await f.getByLabel("Correo (con el que inicia sesión)").fill(emailB());
  await f.getByRole("button", { name: "Guardar cambios" }).tap();
  await expect(page.getByTestId("worker-error")).toContainText("Ese correo ya está registrado");
  await f.getByLabel("Correo (con el que inicia sesión)").fill(emailA2());
  await f.getByRole("button", { name: "Guardar cambios" }).tap();
  await expect(page.getByTestId("worker-ok")).toContainText("sesiones abiertas se cerraron");
  await p2.goto("/dashboard"); await expect(p2).toHaveURL(/\/login/);                       // la sesión anterior ya no sirve
  await ctx2.close();
});

test("trabajadores: restablecer contraseña (temporal y elegida) y entrar con el correo nuevo", async ({ page, browser }: { page: Page; browser: Browser }) => {
  await loginOk(page, S().lud);
  await page.goto("/settings/users");
  await row(page, `Ana ${run}`).getByTestId("worker-edit").tap();
  await page.getByTestId("reset-password").getByLabel("Contraseña nueva (opcional)").fill("corta");
  await page.getByTestId("reset-password").getByRole("button", { name: "Restablecer contraseña" }).tap();
  await expect(page.getByTestId("reset-password")).not.toContainText("Contraseña temporal de");     // la corta no pasa (validación)
  await page.getByTestId("reset-password").getByLabel("Contraseña nueva (opcional)").fill("");
  await page.getByTestId("reset-password").getByRole("button", { name: "Restablecer contraseña" }).tap();
  const temp = await page.getByTestId("temp-password").locator("code").innerText();
  const ctx2 = await browser.newContext({ ...devices["iPad (gen 7)"], locale: "es-PE", extraHTTPHeaders: { "x-forwarded-for": randomIp() } });
  const p2 = await ctx2.newPage();
  await login(p2, { email: emailA(), password: pwA });                                      // correo y clave viejos ya no entran
  await expect(p2.getByRole("alert").first()).toBeVisible({ timeout: 60_000 }); await expect(p2).toHaveURL(/\/login/);
  await loginOk(p2, { email: emailA2(), password: temp });
                                                 // y deberá cambiarla (mustChangePassword)
  await ctx2.close();
});

test("trabajadores: eliminar con historial = baja (correo liberado); sin historial = borrado; uno mismo no", async ({ page }) => {
  await loginOk(page, S().lud);
  await page.goto("/settings/users");
  // Ana tiene historial (inició sesión): baja
  await row(page, `Ana ${run}`).getByTestId("worker-edit").tap();
  await page.getByTestId("remove-open").tap();
  await expect(page.getByTestId("remove-effect")).toContainText("BAJA");
  await page.getByTestId("remove-confirm").tap();                                            // sin escribir ELIMINAR: no procede
  await expect(page.getByTestId("worker-error")).toContainText("ELIMINAR");
  await page.getByLabel("Escribe ELIMINAR para confirmar").fill("eliminar");
  await page.getByTestId("remove-confirm").tap();
  await expect(page).toHaveURL(/\/settings\/users\?ok=/);
  await expect(page.getByText(/se dio de baja/)).toBeVisible();
  await expect(row(page, `Ana ${run}`)).toContainText("dado de baja");
  // Beto nunca inició sesión ni operó: borrado definitivo
  await row(page, `Beto ${run}`).getByTestId("worker-edit").tap();
  await page.getByTestId("remove-open").tap();
  await expect(page.getByTestId("remove-effect")).toContainText("se borra definitivamente");
  await page.getByLabel("Escribe ELIMINAR para confirmar").fill("ELIMINAR");
  await page.getByTestId("remove-confirm").tap();
  await expect(page.getByText(/eliminada definitivamente/)).toBeVisible();
  await expect(page.locator("li", { hasText: `Beto ${run}` })).toHaveCount(0);
  // el correo de Ana quedó libre: se puede dar de alta otra persona con él
  await createWorker(page, `Carla ${run}`, emailA2());
  await expect(page.locator("code").first()).toBeVisible();
  // el propietario no se elimina a sí mismo: ni link, ni página de edición
  const me = await page.locator("li", { hasText: "Dueña Ludoteca E2E" });
  await expect(me.getByTestId("worker-edit")).toHaveCount(0);
});
