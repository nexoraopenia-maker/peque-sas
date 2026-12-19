import { expect, test, type Page } from "@playwright/test";
import { seedMembershipScenario, seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-5 Talleres, en el establecimiento «Eventos» (todos los módulos salvo WhatsApp/SUNAT; caja abierta). Se reutiliza la familia sembrada de las membresías
// («Familia Membresía E2E» con «Hijo Mem E2E» y «Hija Mem E2E») y los menores con sesión abierta («Ana Tiempo E2E»).
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); await seedMembershipScenario(S().tag); });
let detailUrl = "", sessionUrl = "";

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/(dashboard|pos)(\/|\?|$)/);   // el mozo (recepción sin caja) entra directo a /pos (V2-17: /inicio)
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const search = async (page: Page, q: string) => { const f = page.getByTestId("enroll-panel").locator("form").first(); await f.getByLabel(/Buscar niño/).fill(q); await f.getByRole("button", { name: "Buscar niño" }).click(); };

test("crear un taller con edad, cupos, precio y responsable; define su horario y genera las sesiones del calendario", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/workshops/new");
  const f = page.getByTestId("workshop-form");
  await f.getByLabel("Nombre del taller").fill("Pintura creativa E2E");
  await f.getByLabel("Categoría").selectOption("PINTURA");
  await f.getByLabel("Edad mínima recomendada (años)").fill("4"); await f.getByLabel("Edad máxima recomendada (años)").fill("8");
  await f.getByLabel("Cupos").fill("2"); await f.getByLabel("Precio de la inscripción (S/)").fill("60"); await f.getByLabel("Precio de visita suelta (S/, vacío = no admite)").fill("20");
  await f.getByLabel("Objetivos educativos").fill("Coordinación y creatividad");
  await f.getByRole("button", { name: "Crear taller" }).click();
  await expect(page.getByText(/Taller creado/)).toBeVisible();
  await expect(page.getByTestId("workshop-title")).toHaveText("Pintura creativa E2E");
  await expect(page.getByTestId("seats")).toHaveText("0/2");
  detailUrl = page.url();
  const today = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Lima" }));
  await page.getByLabel("Día", { exact: true }).selectOption(String(today.getDay())); await page.getByLabel("Hora de inicio").fill("16:00");
  await page.getByRole("button", { name: "Agregar horario" }).click();
  await expect(page.getByTestId("slot")).toHaveCount(1);
  await page.getByTestId("generate-form").getByLabel("Generar sesiones de las próximas (semanas)").fill("3");
  await page.getByTestId("generate-form").getByRole("button", { name: "Generar sesiones" }).click();
  await expect(page.getByText(/sesión\(es\) programada\(s\)/)).toBeVisible();
  expect(await page.getByTestId("session-row").count()).toBeGreaterThanOrEqual(3);
  await page.getByTestId("generate-form").getByRole("button", { name: "Generar sesiones" }).click();                       // repetir no duplica
  await expect(page.getByText(/ya existían/)).toBeVisible();
  // sesión extra de hoy para tomar asistencia
  await page.getByLabel("Sesión extra: hora").fill("06:00"); await page.getByRole("button", { name: "Agregar sesión" }).click();
  await expect(page.getByText("Sesión agregada al calendario")).toBeVisible();
  // duplicado de nombre
  await page.goto("/workshops/new");
  await f.getByLabel("Nombre del taller").fill("Pintura creativa E2E"); await f.getByLabel("Cupos").fill("3"); await f.getByLabel("Duración de cada sesión (min)").fill("60");
  await f.getByRole("button", { name: "Crear taller" }).click();
  await expect(page.getByText("Ya existe un taller llamado «Pintura creativa E2E»")).toBeVisible();
  await page.goto("/workshops");
  await expect(page.getByTestId("workshop-card").filter({ hasText: "Pintura creativa E2E" })).toContainText("Cupos: 0/2");
});

test("inscribir: cobra en caja, avisa si la edad no coincide y, sin cupo, deja en lista de espera sin cobrar", async ({ page }) => {
  await login(page, S().ev);
  await page.goto(detailUrl);
  await search(page, "40999111");                                                           // apoderado sembrado
  await page.getByRole("radio", { name: /Hija Mem E2E/ }).check();
  await page.getByTestId("enroll-submit").click();
  await expect(page.getByText(/Inscrito y cobrado/)).toBeVisible();
  await expect(page.getByTestId("seats")).toHaveText("1/2");
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Hija Mem E2E" })).toContainText("Pagado");
  await search(page, "40999111");
  await page.getByRole("radio", { name: /Hijo Mem E2E/ }).check();
  await page.getByLabel("Dejar el pago pendiente").check();
  await page.getByTestId("enroll-submit").click();
  await expect(page.getByText(/Inscrito con pago pendiente/)).toBeVisible();
  await expect(page.getByTestId("seats")).toHaveText("2/2");
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Hijo Mem E2E" })).toContainText("Pago pendiente");
  await search(page, "Ana Tiempo");
  await page.getByTestId("enroll-submit").click();
  await expect(page.getByText(/Sin cupo: quedó en la lista de espera/)).toBeVisible();
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Ana Tiempo E2E" })).toContainText("En lista de espera");
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Ana Tiempo E2E" }).getByRole("button", { name: /Cobrar/ })).toHaveCount(0);
  // el mismo niño no se inscribe dos veces
  await search(page, "40999111"); await page.getByRole("radio", { name: /Hija Mem E2E/ }).check(); await page.getByTestId("enroll-submit").click();
  await expect(page.getByText("Ese niño ya está inscrito (o en lista de espera) en este taller")).toBeVisible();
  // cobrar el pago pendiente
  await page.getByTestId("enrollment-row").filter({ hasText: "Hijo Mem E2E" }).getByRole("button", { name: /Cobrar S\/ 60.00 a Hijo Mem E2E/ }).click();
  await expect(page.getByText("Pago registrado")).toBeVisible();
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Hijo Mem E2E" })).toContainText("Pagado");
  // la venta quedó en el área Talleres
  await page.getByTestId("enrollment-row").filter({ hasText: "Hija Mem E2E" }).getByRole("link", { name: "ver cobro" }).click();
  await expect(page.getByTestId("sale-areas")).toContainText("Talleres S/ 60.00");
});

test("asistencia, actividades, observaciones y progreso; el historial del niño; el calendario", async ({ page }) => {
  await login(page, S().ev);
  await page.goto(detailUrl);
  await page.getByTestId("session-row").filter({ hasText: "06:00" }).getByRole("link").click();
  sessionUrl = page.url();
  await expect(page.getByTestId("session-status")).toHaveText("Programada");
  const row = page.getByTestId("roster-row").filter({ hasText: "Hija Mem E2E" });
  await row.getByRole("button", { name: "Asistió Hija Mem E2E" }).click();
  await expect(page.getByText("Asistencia registrada")).toBeVisible();
  await expect(page.getByTestId("roster-row").filter({ hasText: "Hija Mem E2E" }).getByTestId("att-status")).toHaveText("Asistió");
  await page.getByTestId("roster-row").filter({ hasText: "Hijo Mem E2E" }).getByRole("button", { name: "Justificada Hijo Mem E2E" }).click();
  await expect(page.getByTestId("roster-row").filter({ hasText: "Hijo Mem E2E" }).getByTestId("att-status")).toHaveText("Justificada");
  await page.getByTestId("roster-row").filter({ hasText: "Hijo Mem E2E" }).getByRole("button", { name: "Faltó Hijo Mem E2E" }).click();             // se corrige
  await expect(page.getByTestId("roster-row").filter({ hasText: "Hijo Mem E2E" }).getByTestId("att-status")).toHaveText("Faltó");
  // progreso
  const pf = page.getByTestId("progress-form");
  await pf.getByLabel("Niño").selectOption({ label: "Hija Mem E2E" }); await pf.getByLabel("Calificación (1 a 5, opcional)").fill("5"); await pf.getByLabel("Nota de progreso").fill("Mezcló colores con mucha curiosidad");
  await pf.getByLabel("Visible para los padres").check(); await pf.getByRole("button", { name: "Guardar nota" }).click();
  await expect(page.getByText("Nota de progreso guardada")).toBeVisible();
  await expect(page.getByTestId("progress-list")).toContainText("★5 · Mezcló colores con mucha curiosidad (visible para los padres)");
  // terminar
  const c = page.getByTestId("complete-form");
  await c.getByLabel("Actividades realizadas").fill("Pintura con los dedos"); await c.getByLabel("Observaciones").fill("Todos participaron");
  await c.getByRole("button", { name: "Terminar la sesión" }).click();
  await expect(page.getByText("Sesión terminada: actividades y observaciones guardadas")).toBeVisible();
  await expect(page.getByTestId("session-status")).toHaveText("Terminada");
  await expect(page.getByTestId("complete-form")).toHaveCount(0);
  // historial del niño
  await page.getByTestId("roster-row").filter({ hasText: "Hija Mem E2E" }).getByRole("link", { name: "Hija Mem E2E" }).click();
  await expect(page.getByTestId("child-title")).toHaveText("Talleres de Hija Mem E2E");
  await expect(page.getByTestId("history-table")).toContainText("Pintura creativa E2E"); await expect(page.getByTestId("history-table")).toContainText("Asistió"); await expect(page.getByTestId("history-table")).toContainText("Pintura con los dedos");
  await expect(page.getByText("Mezcló colores con mucha curiosidad")).toBeVisible();
  // calendario
  await page.goto("/workshops/calendar");
  await expect(page.getByTestId("calendar-session").filter({ hasText: "Pintura creativa E2E" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Mes siguiente" }).click();
  await expect(page.getByTestId("calendar-grid")).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
});

test("visita suelta con cobro y cancelación de una inscripción que promueve a la lista de espera", async ({ page }) => {
  await login(page, S().ev);
  // visita suelta en una sesión futura de hoy+: se usa la primera sesión programada
  await page.goto(detailUrl);
  await page.getByTestId("session-row").filter({ hasText: "Programada" }).first().getByRole("link").click();
  await expect(page.getByTestId("seats-left")).toHaveText("0");                            // 2 inscritos de 2: sin cupo
  await page.getByTestId("dropin-panel").getByLabel(/Buscar niño/).fill("Beto Tiempo"); await page.getByTestId("dropin-panel").getByRole("button", { name: "Buscar niño" }).click();
  await page.getByTestId("dropin-panel").getByLabel("Sin cobro (cortesía)").check();
  await page.getByRole("button", { name: "Agregar visita suelta" }).click();
  await expect(page.getByText("La sesión no tiene cupo")).toBeVisible();
  // cancelar una inscripción: avanza la lista de espera
  await page.goto(detailUrl);
  await page.getByTestId("enrollment-row").filter({ hasText: "Hijo Mem E2E" }).getByLabel("Motivo").fill("La familia se mudó");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancelar inscripción de Hijo Mem E2E" }).click();
  await expect(page.getByText(/Inscripción cancelada/)).toBeVisible();
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Ana Tiempo E2E" })).toContainText("Inscrito");
  await expect(page.getByTestId("enrollment-row").filter({ hasText: "Hijo Mem E2E" })).toHaveCount(0);
  // cancelar una sesión con motivo
  await page.getByTestId("session-row").filter({ hasText: "Programada" }).first().getByRole("link").click();
  await page.getByTestId("cancel-session-form").getByLabel("Motivo de la cancelación").fill("Feriado");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancelar sesión" }).click();
  await expect(page.getByTestId("session-status")).toHaveText("Cancelada");
});

test("permisos, módulo opcional y vistas móviles", async ({ page }) => {
  await login(page, S().evRecep);
  expect((await page.goto("/workshops/new"))?.status()).toBe(403);                         // crear talleres es del administrador
  expect((await page.goto("/workshops"))?.status()).toBe(200);
  await page.goto(detailUrl);
  await expect(page.getByTestId("enroll-panel")).toBeVisible();                              // recepción sí inscribe
  await expect(page.getByRole("button", { name: "Generar sesiones" })).toHaveCount(0);
  await login(page, S().lud);
  expect((await page.goto("/workshops"))?.status()).toBe(403);                              // «Solo ludoteca» no contrató talleres
  await login(page, S().ev);
  await page.setViewportSize({ width: 390, height: 800 });
  for (const u of ["/workshops", "/workshops/new", detailUrl, sessionUrl, "/workshops/calendar"]) { await page.goto(u); expect(await noOverflow(page), u).toBe(true); }
});
