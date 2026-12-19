import { expect, test, type Locator, type Page } from "@playwright/test";
import { reservationIdFor, seedTimeAccountsScenario, setSessionMinutesIn, type Seed } from "./support/db";

// Fase 7: control de tiempo en recepción (estados, ventana de aviso, margen de gracia, alertas y sonido) y cuentas de consumo
// (sesión, apoderado/grupo y cumpleaños/evento). Se prueba en el establecimiento «Eventos» con su propia caja.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
/** Las sesiones se siembran una vez; cada prueba las vuelve a poner en su punto de partida (los 79,5 min dejan el cobro estable a mitad de minuto). */
const resetTimes = async () => { const t = S().tag; await setSessionMinutesIn(t, "Ana Tiempo E2E", 52); await setSessionMinutesIn(t, "Beto Tiempo E2E", 62); await setSessionMinutesIn(t, "Carla Tiempo E2E", 79.5); };
/** Elige un producto por su nombre (los textos de las opciones llevan precio y stock, que cambian). */
const pick = async (select: Locator, name: string) => { const v = await select.locator("option", { hasText: name }).first().getAttribute("value"); await select.selectOption(v!); };
const card = (page: Page, name: string) => page.getByRole("listitem").filter({ hasText: name }).filter({ has: page.getByTestId("session-clock") }).first();
const state = (page: Page, name: string) => card(page, name).getByTestId("session-clock").getAttribute("data-state");

test("estados por menor con los valores por defecto (aviso 5 min, tolerancia 5 min) y el orden pone lo urgente primero", async ({ page }) => {
  await resetTimes();
  await login(page, S().ev);
  await page.goto("/playground/live");
  await expect.poll(() => state(page, "Ana Tiempo E2E")).toBe("ACTIVE");          // quedan 8 min > 5
  await expect.poll(() => state(page, "Beto Tiempo E2E")).toBe("TIME_UP");         // V2-16: 2 min pasados quedan dentro de la tolerancia por defecto de 5 min (aún no se cobran)
  await expect.poll(() => state(page, "Carla Tiempo E2E")).toBe("EXCEEDED");
  await expect(card(page, "Carla Tiempo E2E")).toContainText("Excedido");
  await expect(page.getByTestId("alert-row")).toHaveCount(2);                      // Ana (activa) no genera alerta
  // el que venció primero (Carla) aparece antes que el que está en curso (Ana)
  const names = await page.locator("ul.grid > li").evaluateAll((els) => els.map((e) => (e.textContent ?? "").match(/(Ana|Beto|Carla) Tiempo E2E/)?.[0]));
  expect(names).toEqual(["Carla Tiempo E2E", "Beto Tiempo E2E", "Ana Tiempo E2E"]);
});

test("el propietario configura el aviso (10 min) y el margen de gracia (5 min): cambian estados y alertas", async ({ page }) => {
  await resetTimes();
  await login(page, S().ev);
  await page.goto("/playground");
  await page.locator("details#ajustes").evaluate((d: HTMLDetailsElement) => { d.open = true; });
  const form = page.getByTestId("time-settings");
  await expect(form.getByLabel("Avisar cuando falten (min)")).toHaveValue("5");
  await form.getByLabel("Avisar cuando falten (min)").fill("10");
  await form.getByLabel("Margen de gracia (min)").fill("5");
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Ajustes de tiempo guardados")).toBeVisible();
  await page.goto("/playground/live");
  await expect.poll(() => state(page, "Ana Tiempo E2E")).toBe("DUE_SOON");         // quedan 8 min ≤ 10
  await expect.poll(() => state(page, "Beto Tiempo E2E")).toBe("TIME_UP");          // 2 min pasados, dentro de los 5 de gracia
  await expect.poll(() => state(page, "Carla Tiempo E2E")).toBe("EXCEEDED");
  await expect(card(page, "Ana Tiempo E2E")).toContainText("Por vencer");
  await expect(card(page, "Beto Tiempo E2E")).toContainText("Tiempo agotado");
  await expect(page.getByTestId("alert-row")).toHaveCount(3);
  // el cobro de Carla usa la gracia: 20 min pasados − 5 de gracia = 15 min × S/0.50 + S/20.00 = S/27.50
  await expect(card(page, "Carla Tiempo E2E")).toContainText("S/ 27.50");
  // validación en servidor: valores fuera de rango se rechazan
  await page.goto("/playground");
  await page.locator("details#ajustes").evaluate((d: HTMLDetailsElement) => { d.open = true; });
  await page.getByTestId("time-settings").getByLabel("Margen de gracia (min)").evaluate((el: HTMLInputElement) => { el.removeAttribute("max"); el.value = "99"; });
  await page.getByTestId("time-settings").getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText(/margen de gracia debe ser de 0 a 60/i)).toBeVisible();
});

test("el reloj sale de los instantes guardados (recargar da lo mismo) y el sonido pide un clic", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/live");
  await expect(page.getByTestId("sound-on")).toBeVisible();
  await page.getByTestId("sound-on").click();
  await expect(page.getByTestId("sound-off")).toBeVisible();
  // Se mueve la entrada de Ana a 63 min (ya pasó el tiempo contratado): tras recargar, el reloj la muestra «Tiempo agotado» (con gracia 5 min)
  await setSessionMinutesIn(S().tag, "Ana Tiempo E2E", 63);
  await page.reload();
  await expect.poll(() => state(page, "Ana Tiempo E2E")).toBe("TIME_UP");
  // El navegador no deja sonar sin un clic: tras recargar pide tocar de nuevo (se recuerda que el usuario quería sonido)
  await expect(page.getByTestId("sound-on")).toContainText("Toca para activar el sonido");
  await page.getByTestId("sound-on").click();
  await expect(page.getByTestId("sound-off")).toBeVisible();
  await page.getByTestId("sound-off").click();
  await expect(page.getByTestId("sound-on")).toContainText("Activar sonido");
  await setSessionMinutesIn(S().tag, "Ana Tiempo E2E", 52);
});

test("buscar por pulsera o por nombre filtra la lista en vivo", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/live");
  const finder = page.locator("form").filter({ has: page.getByLabel("Buscar por pulsera, ticket, menor o apoderado") });
  await finder.getByLabel("Buscar por pulsera, ticket, menor o apoderado").fill("T2");
  await finder.getByRole("button", { name: "Buscar" }).click();
  await expect(card(page, "Beto Tiempo E2E")).toBeVisible();
  await expect(page.locator("ul.grid").getByText("Ana Tiempo E2E")).toHaveCount(0);           // las alertas de arriba siguen mostrando a TODOS los que requieren atención
  await page.goto("/playground/live?q=carla");
  await expect(card(page, "Carla Tiempo E2E")).toBeVisible();
  await expect(page.locator("ul.grid").getByText("Beto Tiempo E2E")).toHaveCount(0);
  await page.goto("/playground/live?q=zzzz");
  await expect(page.getByText("Ningún menor presente coincide con la búsqueda.")).toBeVisible();
});

test("cuenta de la sesión: producto y cargo libre se suman al cobro, se puede anular con motivo y la salida lo cobra todo junto", async ({ page }) => {
  await resetTimes();
  await login(page, S().ev);
  await page.goto("/playground/live");
  const c = card(page, "Carla Tiempo E2E");
  await c.getByRole("group").filter({ hasText: "Cuenta de consumos" }).locator("summary").click();
  const panel = c.getByTestId("account-panel");
  await panel.getByLabel("Cargo libre").fill("Foto instantánea");
  await panel.getByLabel("Importe (S/)").fill("8.00");
  await panel.getByRole("button", { name: "Cargar" }).click();
  await expect(c).toContainText("Foto instantánea");
  // producto del inventario (consumo de siempre): va a la misma cuenta
  await pick(c.getByLabel("Producto", { exact: true }), "Gaseosa E2E");
  await c.getByLabel("Cantidad").fill("2");
  await c.getByRole("button", { name: "Agregar consumo" }).click();
  await expect(c).toContainText("S/ 42.50");                                       // 20.00 + 7.50 (gracia) + 8.00 + 7.00
  await expect(c.getByTestId("account-panel")).toContainText("2 cargos");
  // anular el cargo libre exige motivo y descuenta del total
  await c.getByTestId("account-panel").locator("summary").click();
  const row = c.getByTestId("account-panel").getByRole("listitem").filter({ hasText: "Foto instantánea" });
  await row.getByLabel("Motivo").fill("Cargado por error");
  await row.getByRole("button", { name: "Anular" }).click();
  await expect(page.getByText(/Cargo anulado/)).toBeVisible();
  await expect(card(page, "Carla Tiempo E2E")).toContainText("S/ 34.50");
  await expect(card(page, "Carla Tiempo E2E")).not.toContainText("Foto instantánea");
});

test("cuenta de apoderado o grupo: abrir (colapsado), cargar producto y cargo libre en el cajón, ver el total, cobrar en Caja en una venta", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground/accounts");
  await expect(page.getByTestId("accounts-migration-warning")).toHaveCount(0);
  // «Abrir cuenta» está colapsado: primero se despliega
  await expect(page.getByTestId("open-account-form")).toBeHidden();
  await page.getByTestId("open-account-details").locator("summary").click();
  const open = page.getByTestId("open-account-form");
  await open.getByLabel("Tipo").selectOption("GROUP");
  await open.getByLabel("Nombre de la cuenta").fill("Mesa Cumple E2E");
  await open.getByRole("button", { name: "Abrir cuenta" }).click();
  await expect(page.getByText("Cuenta abierta")).toBeVisible();
  const acc = page.getByTestId("account-card").filter({ hasText: "Mesa Cumple E2E" });
  await expect(acc.getByTestId("account-origin")).toHaveText("Grupo");
  // «Cargar consumo»: cajón con los productos como botones (cantidad 2) y un cargo libre
  await acc.getByTestId("charge-open").click();
  const drawer = page.getByRole("dialog", { name: "Cargar consumo" });
  await drawer.getByLabel("Cantidad").fill("2");
  await drawer.getByTestId("charge-product").filter({ hasText: "Gaseosa E2E" }).click();
  await expect(page.getByText("Consumo cargado a la cuenta")).toBeVisible();
  await expect(acc.getByTestId("account-total")).toHaveText(/S\/\s*7\.00/);
  await acc.getByTestId("charge-open").click();
  const drawer2 = page.getByRole("dialog", { name: "Cargar consumo" });
  await drawer2.getByLabel("Concepto").fill("Alquiler de mesa");
  await drawer2.getByLabel("Importe (S/)").fill("10.00");
  await drawer2.getByRole("button", { name: "Cargar", exact: true }).click();
  await expect(acc.getByTestId("account-total")).toHaveText(/S\/\s*17\.00/);
  // «Cerrar sin cobro» no está a la vista (la cuenta tiene cargos) y «Ir a cobrar en Caja» lleva a su fila
  await expect(acc.getByRole("button", { name: "Cerrar sin cobro" })).toHaveCount(0);
  await acc.getByTestId("go-cash").click();
  await expect(page).toHaveURL(/\/cash-register\?cuenta=/);
  const row = page.getByTestId("cash-account").filter({ hasText: "Mesa Cumple E2E" });
  await expect(row.getByTestId("cash-total")).toHaveText(/S\/\s*17\.00/);
  await row.getByTestId("cash-settle").click();
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await expect(page.getByText(/17\.00/).first()).toBeVisible();
  await page.goto("/playground/accounts");
  await expect(page.getByText("Mesa Cumple E2E")).toBeVisible();                   // en «Cerradas recientemente»
  await expect(page.getByTestId("account-card").filter({ hasText: "Mesa Cumple E2E" })).toHaveCount(0);
});

test("cumpleaños: cuenta maestra con lo incluido en el paquete y consumos extra; se cierra, se consolida y se cobra todo el saldo junto", async ({ page }) => {
  await login(page, S().ev);
  await page.goto(`/reservations/${await reservationIdFor(S().tag, "Anfitrión Cuenta E2E")}`);
  await expect(page.getByTestId("event-account")).toBeVisible();
  const eventUrl = page.url();
  const form = page.getByTestId("add-event-line");
  // incluido en el paquete (sin costo): la torta
  await pick(form.locator('select[name="productId"]'), "Torta E2E");
  await form.getByLabel("Incluido en el paquete (sin costo)").check();
  await form.getByRole("button", { name: "Cargar a la cuenta" }).click();
  await expect(page.getByText("Registrado como incluido en el paquete")).toBeVisible();
  // consumo adicional: 6 gaseosas
  const f2 = page.getByTestId("add-event-line");
  await pick(f2.locator('select[name="productId"]'), "Gaseosa E2E");
  await f2.getByLabel("Cant.").fill("6");
  await f2.getByRole("button", { name: "Cargar a la cuenta" }).click();
  await expect(page.getByText("Consumo cargado a la cuenta del evento")).toBeVisible();
  // cargo libre: hora extra
  const f3 = page.getByTestId("add-event-line");
  await f3.getByLabel("Tipo de cargo").selectOption("extra");
  await f3.getByLabel("Cargo libre (concepto)").fill("Hora extra");
  await f3.getByLabel("Importe del consumo (S/)").fill("30.00");
  await f3.getByRole("button", { name: "Cargar a la cuenta" }).click();
  await expect(page.getByTestId("acct-extra")).toHaveCount(2);
  await expect(page.getByTestId("acct-pending")).toHaveText(/S\/\s*51\.00/);
  await expect(page.getByTestId("acct-included")).toHaveCount(1);
  await expect(page.getByTestId("acct-extra")).toHaveCount(2);
  // consolidado: total 300.00 + 51.00 − adelanto 100.00 = saldo 251.00
  await expect(page.getByTestId("acct-consolidated")).toContainText("S/ 251.00");
  // no se puede completar mientras la cuenta esté abierta
  page.on("dialog", (d) => d.accept());
  const close = page.getByTestId("close-account-form");
  await close.getByLabel(/Cobrar ahora todo el saldo consolidado/).check();
  await close.getByRole("button", { name: "Cerrar cuenta y consolidar" }).click();
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await page.goto(eventUrl);
  await expect(page.getByTestId("totals")).toContainText("S/ 351.00");
  await expect(page.getByText(/Saldo: S\/\s*0\.00/)).toBeVisible();
  await expect(page.getByTestId("lines-section")).toContainText("Consumo: Gaseosa E2E");
  await expect(page.getByTestId("lines-section")).toContainText("Consumo: Hora extra");
  await expect(page.getByTestId("lines-section")).not.toContainText("Torta");       // lo incluido no se cobra
  await page.getByRole("button", { name: /Completar/ }).click();
  await expect(page.getByText("Completada")).toBeVisible();
});

test("recepción de otro establecimiento no ve las cuentas ni las sesiones de este", async ({ page }) => {
  await login(page, S().victim);                                                    // establecimiento principal
  await page.goto("/playground/live");
  await expect(page.locator("ul.grid").getByText("Ana Tiempo E2E")).toHaveCount(0);           // las alertas de arriba siguen mostrando a TODOS los que requieren atención
  await page.goto("/playground/accounts");
  await expect(page.getByText("Mesa Cumple E2E")).toHaveCount(0);
});

test("el menú lateral lleva a Cuentas, justo debajo de Ludoteca, y marca la página activa", async ({ page }) => {
  await login(page, S().ev);
  const nav = page.getByRole("navigation").first();
  const link = nav.getByRole("link", { name: "Cuentas", exact: true });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/playground\/accounts$/);
  await expect(nav.getByRole("link", { name: "Cuentas", exact: true })).toHaveAttribute("aria-current", "page");
});
