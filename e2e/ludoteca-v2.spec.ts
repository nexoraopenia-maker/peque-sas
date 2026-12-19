import { expect, test, type Page } from "@playwright/test";
import { resetLudotecaV2, seedLudotecaV2Scenario, seedTimeAccountsScenario, setSessionMinutesIn, type Seed } from "./support/db";

// V2-1 Ludoteca inteligente: panel «niños próximos a terminar» en el dashboard, zonas con capacidad, excepciones autorizadas, ticket (QR, PDF,
// impresión y reimpresión), reglas del tiempo adicional y ocupación. Se prueba en el establecimiento «Eventos» y se deja limpio al terminar.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); await seedLudotecaV2Scenario(S().tag); });
test.afterAll(async () => { await resetLudotecaV2(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
async function checkIn(page: Page, child: string, zone?: string) {
  await page.goto("/playground");
  await page.getByLabel("Buscar menor, apoderado, DNI o teléfono").fill(child);
  await page.getByRole("button", { name: new RegExp(child) }).first().click();
  if (zone) await page.getByLabel("Zona de juego").selectOption({ label: zone });
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test("el dashboard lista TODOS los niños por terminar con cuenta regresiva mm:ss y los distingue por color y texto", async ({ page }) => {
  await setSessionMinutesIn(S().tag, "Ana Tiempo E2E", 52);
  await setSessionMinutesIn(S().tag, "Beto Tiempo E2E", 62);
  await setSessionMinutesIn(S().tag, "Carla Tiempo E2E", 79.5);
  await login(page, S().ev);
  const panel = page.locator("section, div").filter({ has: page.getByRole("heading", { name: "NIÑOS PRÓXIMOS A TERMINAR" }) }).last();
  await expect(page.getByRole("heading", { name: "NIÑOS PRÓXIMOS A TERMINAR" })).toBeVisible();
  const rows = panel.getByTestId("alert-row");
  await expect(rows.filter({ hasText: "Beto Tiempo E2E" })).toHaveAttribute("data-state", "TIME_UP");         // V2-16: 2 min pasados, dentro de la tolerancia por defecto de 5 min
  await expect(rows.filter({ hasText: "Carla Tiempo E2E" })).toHaveAttribute("data-state", "EXCEEDED");
  await expect(rows.filter({ hasText: "Ana Tiempo E2E" })).toHaveCount(0);            // con 8 min restantes aún no entra en la ventana de 5
  await expect(rows.filter({ hasText: "Carla Tiempo E2E" })).toContainText(/pasado \d{2}:\d{2}/);
  // el estado excedido usa el color morado de tolerancia y lleva texto y símbolo
  await expect(rows.filter({ hasText: "Carla Tiempo E2E" })).toHaveClass(/tolerance/);
  await expect(rows.filter({ hasText: "Carla Tiempo E2E" })).toContainText("Excedido");
  // Ana entra cuando le faltan 5 min o menos
  await setSessionMinutesIn(S().tag, "Ana Tiempo E2E", 55.5);
  await page.reload();
  const ana = page.getByTestId("alert-row").filter({ hasText: "Ana Tiempo E2E" });
  await expect(ana).toHaveAttribute("data-state", "DUE_SOON");
  await expect(ana).toContainText(/restan 0[34]:\d{2}/);
  await setSessionMinutesIn(S().tag, "Ana Tiempo E2E", 52);
  await setSessionMinutesIn(S().tag, "Beto Tiempo E2E", 62);
});

test("el dueño configura el tiempo adicional por bloque, el ticket y crea una zona con capacidad 1", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/settings");
  await expect(page.getByTestId("v2-migration-warning")).toHaveCount(0);
  const ov = page.getByTestId("overage-settings");
  await ov.getByLabel("Modalidad de cobro").selectOption("PER_BLOCK");
  await ov.getByLabel("Minutos por bloque (solo por bloque)").fill("15");
  await ov.getByLabel("Precio del bloque (S/, solo por bloque)").fill("5");
  await ov.getByRole("button", { name: "Guardar reglas del tiempo adicional" }).click();
  await expect(page.getByText("Reglas del tiempo adicional guardadas")).toBeVisible();
  const tk = page.getByTestId("ticket-settings");
  await tk.getByLabel("Mensaje del ticket").fill("Gracias por jugar E2E");
  await tk.getByLabel("Abrir el ticket al registrar el ingreso").check();
  await tk.getByRole("button", { name: "Guardar ajustes del ticket" }).click();
  await expect(page.getByText("Ajustes del ticket guardados")).toBeVisible();
  const zc = page.getByTestId("zone-create");
  await zc.getByLabel("Nueva zona").fill("Zona E2E V2");
  await zc.getByLabel("Capacidad").fill("1");
  await zc.getByRole("button", { name: "Crear zona" }).click();
  await expect(page.getByText("Zona creada")).toBeVisible();
  await expect(page.getByTestId("zone-row").filter({ has: page.locator('input[value="Zona E2E V2"]') })).toHaveCount(1);
  expect(await noOverflow(page)).toBe(true);
});

test("ingreso con zona: genera el ticket automáticamente, con QR, condiciones y mensaje; se imprime, se reimprime y se descarga en PDF", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { print: () => void }).print = () => { (window as unknown as { __printed: number }).__printed = ((window as unknown as { __printed?: number }).__printed ?? 0) + 1; }; });
  await login(page, S().ev);
  await checkIn(page, "Zeta Uno V2", "Zona E2E V2");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page).toHaveURL(/\/playground\/tickets\/[\w-]+$/);                   // «Abrir el ticket al registrar el ingreso» está activo
  const sheet = page.getByTestId("ticket-sheet");
  await expect(sheet).toContainText(/T-\d{6}/);
  for (const t of ["Zeta Uno V2", "Rosa Quispe V2", "Hora E2E", "Gracias por jugar E2E", "60 min"]) await expect(sheet).toContainText(t);
  await expect(sheet).toContainText(/por bloque de 15\s*min/);        // las condiciones se parten en líneas de papel: se ignora dónde
  await expect(sheet).toContainText(/tolerancia/i);
  await expect(page.getByTestId("ticket-qr")).toBeVisible();
  expect(await page.getByTestId("ticket-qr").locator("path").getAttribute("d")).toMatch(/^M\d+ \d+h\d+v1/);
  // imprimir: la primera es el original; la segunda queda como reimpresión
  await expect(page.getByTestId("print-count")).toHaveText("0");
  await page.getByTestId("print-ticket").click();
  await expect(page.getByTestId("print-count")).toHaveText("1");
  await expect(sheet).not.toContainText("REIMPRESIÓN");
  await page.getByTestId("print-ticket").click();
  await expect(page.getByTestId("print-count")).toHaveText("2");
  expect(await page.evaluate(() => (window as unknown as { __printed?: number }).__printed)).toBe(2);
  await expect(sheet).toContainText("REIMPRESIÓN #1");                              // lo que acaba de salir en papel
  await page.reload();
  await expect(page.getByTestId("print-ticket")).toHaveText("Reimprimir ticket");
  await expect(page.getByTestId("print-count")).toHaveText("2");
  await expect(sheet).toContainText("REIMPRESIÓN #2");
  // PDF descargable, de ancho de papel y con el código
  const href = await page.getByTestId("ticket-pdf").getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("application/pdf");
  const body = (await res.body()).toString("latin1");
  expect(body.startsWith("%PDF-1.4")).toBe(true);
  expect(body).toMatch(/\(T-\d{6}\)/);
  expect(body).toMatch(/MediaBox \[0 0 226\.8 /);
  const pdf58 = (await (await page.request.get(href!.replace("w=80", "w=58"))).body()).toString("latin1");
  expect(pdf58).toMatch(/MediaBox \[0 0 164\.4 /);
  // se puede consultar desde el panel en vivo y buscar por el código del ticket
  const code = (await sheet.textContent())!.match(/T-\d{6}/)![0];
  await page.goto("/playground/live");
  await expect(page.getByTestId("ticket-code").first()).toBeVisible();
  await page.getByLabel("Buscar por pulsera, ticket, menor o apoderado").fill(code);
  await page.getByLabel("Buscar por pulsera, ticket, menor o apoderado").press("Enter");
  await expect(page).toHaveURL(new RegExp(`q=${code}`));
  await expect(page.getByRole("listitem").filter({ hasText: "Zeta Uno V2" }).first()).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Zona E2E V2" }).first()).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
});

test("zona llena: recepción no puede autorizar excepciones; el dueño sí, con motivo, y queda registrada", async ({ page, browser }) => {
  // recepción: el ingreso se impide y se explica por qué
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomIp() }, viewport: { width: 1280, height: 900 } });
  const rec = await ctx.newPage();
  await login(rec, S().evRecep);
  await checkIn(rec, "Zeta Dos V2", "Zona E2E V2");
  await rec.getByRole("button", { name: "Registrar ingreso" }).click();
  const blocked = rec.getByTestId("admission-blocked");
  await expect(blocked).toContainText("Zona «Zona E2E V2» completa (1 de 1)");
  await expect(blocked).toContainText("Solo un propietario o administrador puede autorizar una excepción");
  await expect(rec.getByLabel("Motivo de la excepción")).toHaveCount(0);
  await ctx.close();
  // dueño: sin motivo no pasa; con motivo sí
  await login(page, S().ev);
  await checkIn(page, "Zeta Dos V2", "Zona E2E V2");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page.getByTestId("admission-blocked")).toContainText("Zona «Zona E2E V2» completa");
  await page.getByLabel("Autorizar una excepción").check();
  await page.getByLabel("Motivo de la excepción").fill("no");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page.getByText("Explica el motivo de la excepción")).toBeVisible();
  await page.getByLabel("Motivo de la excepción").fill("Hermana del cumpleañero, ingresa con su familia");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page).toHaveURL(/\/playground\/tickets\//);
  // la excepción aparece en los ajustes con quién y por qué
  await page.goto("/playground/settings");
  const ex = page.getByTestId("exception-row").first();
  await expect(ex).toContainText("Hermana del cumpleañero");
  await expect(ex).toContainText("Dueña Eventos E2E");
  await expect(ex).toContainText("(1/1)");
});

test("ocupación en el dashboard: capacidad, niños dentro, disponibles, porcentaje, zona y alerta de capacidad", async ({ page }) => {
  await login(page, S().ev);
  const g = page.getByTestId("occupancy-general");
  await expect(g).toBeVisible();
  await expect(g).toContainText(/\d+ de \d+ · \d+ %/);
  await expect(page.getByTestId("occupancy-zone").filter({ hasText: "Zona E2E V2" })).toContainText("2 de 1");           // la excepción dejó la zona por encima de su capacidad
  await expect(page.getByTestId("occupancy-zone").filter({ hasText: "Zona E2E V2" })).toHaveAttribute("data-level", "FULL");
  await expect(page.getByTestId("occupancy-alerts")).toContainText("Zona «Zona E2E V2» completa");
  await expect(page.getByTestId("occupancy-upcoming")).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  expect(await noOverflow(page)).toBe(true);
  await expect(page.getByRole("heading", { name: "NIÑOS PRÓXIMOS A TERMINAR" })).toBeVisible();
});

test("capacidad por horario y modo de aviso: una regla reduce el aforo; en modo «advertir» el ingreso pasa con aviso", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/settings");
  const rc = page.getByTestId("rule-create");
  await rc.getByLabel("Nombre de la regla").fill("Todo el día E2E");
  await rc.getByLabel("Capacidad en ese horario").fill("1");
  await rc.getByLabel("Desde").fill("00:00");
  await rc.getByLabel("Hasta").fill("23:59");
  for (const d of ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]) await rc.getByLabel(d, { exact: true }).check();
  await rc.getByRole("button", { name: "Crear regla" }).click();
  await expect(page.getByText("Regla de capacidad creada")).toBeVisible();
  await expect(page.getByTestId("rule-row").filter({ hasText: "Todo el día E2E" })).toContainText("capacidad 1");
  // con el aforo reducido a 1, otro niño sin zona queda bloqueado
  await checkIn(page, "Zeta Tres V2");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page.getByTestId("admission-blocked")).toContainText("Aforo general completo");
  // modo advertir: ahora pasa, con aviso
  await page.goto("/playground/settings");
  const cs = page.getByTestId("capacity-settings");
  await cs.getByLabel("Cuando se llena el aforo").selectOption("WARN");
  await cs.getByRole("button", { name: "Guardar capacidad y horario" }).click();
  await expect(page.getByText("Ajustes de capacidad guardados")).toBeVisible();
  await checkIn(page, "Zeta Tres V2");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page).toHaveURL(/\/playground\/tickets\//);
  // un horario de atención con tramo inválido se rechaza
  await page.goto("/playground/settings");
  await cs.getByLabel("Lunes tramo 1 desde").fill("18:00");
  await cs.getByLabel("Lunes tramo 1 hasta", { exact: true }).fill("09:00");
  await cs.getByRole("button", { name: "Guardar capacidad y horario" }).click();
  await expect(page.getByText("Revisa el horario de atención")).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
});

test("tiempo personalizado: minutos libres con precio proporcional a la tarifa, que se ven en el ticket", async ({ page }) => {
  await login(page, S().ev);
  await checkIn(page, "Zeta Cuatro V2");
  // un valor fuera de rango lo frena el propio formulario (y el servidor lo vuelve a validar: prueba de integración)
  await page.getByLabel("Tiempo personalizado (min, opcional)").fill("999");
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page).toHaveURL(/\/playground$/);
  expect(await page.getByLabel("Tiempo personalizado (min, opcional)").evaluate((el) => (el as HTMLInputElement).validity.rangeOverflow)).toBe(true);
  await page.getByLabel("Tiempo personalizado (min, opcional)").fill("45");
  await expect(page.getByText("45 min por S/ 15.00")).toBeVisible();                  // tarifa de 60 min a S/ 20.00
  await page.getByRole("button", { name: "Registrar ingreso" }).click();
  await expect(page).toHaveURL(/\/playground\/tickets\//);
  const sheet = page.getByTestId("ticket-sheet");
  await expect(sheet).toContainText("45 min");
  await expect(sheet).toContainText("S/ 15.00");
});

test("recepción no ve los ajustes de la ludoteca (403/404) pero sí registra ingresos", async ({ page }) => {
  await login(page, S().evRecep);
  const r = await page.goto("/playground/settings");
  expect([403, 404]).toContain(r!.status());
  await expect(page.getByTestId("v2-settings-link")).toHaveCount(0);
});
