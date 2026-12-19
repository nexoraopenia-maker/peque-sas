import { expect, test, type Page } from "@playwright/test";
import { seedEventsScenario, type Seed } from "./support/db";

// Fase 6b: catálogo de paquetes y extras, reserva con total calculado por el servidor, adelanto sugerido, cobro, edición y reprogramación, descuento,
// devolución (solo propietario/administrador), personal, kits (descuento de inventario al completar), hoja de producción y aislamiento entre clientes.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedEventsScenario(S().tag); });

const inDays = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() + n * 86_400_000));
const DATE = inDays(12);
let reservationUrl = "";

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("catálogo: el propietario crea un paquete y dos extras (uno con kit de inventario); recepción no administra el catálogo", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/reservations/catalog");
  await expect(page.getByTestId("catalog-migration-warning")).toHaveCount(0);
  const pk = page.getByTestId("new-package");
  await pk.getByLabel("Nombre").fill("Fiesta E2E");
  await pk.getByLabel("Precio base (S/)").fill("250.00");
  await pk.getByLabel(/Adelanto sugerido/).fill("50");
  await pk.getByLabel(/Checklist de preparación/).fill("Decorar el salón\nPreparar mesa de torta");
  await pk.getByRole("button", { name: "Crear paquete" }).click();
  await expect(page.getByText("Paquete guardado.")).toBeVisible();
  await expect(page.getByTestId("package-list")).toContainText("Fiesta E2E");
  await expect(page.getByTestId("package-list")).toContainText("adelanto sugerido 50 %");
  const ex = page.getByTestId("new-extra");
  await ex.getByLabel("Nombre").fill("Piñata E2E"); await ex.getByLabel("Precio (S/)").fill("3.50"); await ex.getByLabel("Se cobra").selectOption("PER_GUEST");
  await ex.getByRole("button", { name: "Crear extra" }).click();
  await expect(page.getByText("Extra guardado.")).toBeVisible();
  const ex2 = page.getByTestId("new-extra");
  await ex2.getByLabel("Nombre").fill("Kit globos E2E"); await ex2.getByLabel("Precio (S/)").fill("5.00"); await ex2.getByLabel("Se cobra").selectOption("PER_GUEST");
  await ex2.getByLabel("Insumo 1").selectOption({ label: "Globos E2E" }); await ex2.getByLabel("Cantidad 1").fill("2");
  await ex2.getByRole("button", { name: "Crear extra" }).click();
  await expect(page.getByTestId("extra-list")).toContainText("Kit globos E2E");
  await expect(page.getByTestId("extra-list")).toContainText("kit: 2 × Globos E2E");
  // un nombre repetido se rechaza con un mensaje claro
  await page.getByTestId("new-extra").getByLabel("Nombre").fill("Piñata E2E");
  await page.getByTestId("new-extra").getByRole("button", { name: "Crear extra" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Ya existe un extra con ese nombre" })).toBeVisible();
  await page.context().clearCookies();
  await login(page, S().evRecep);
  expect((await page.goto("/reservations/catalog"))?.status()).toBe(403);
});

test("nueva reserva: el servidor calcula el total con el catálogo, sugiere el adelanto y copia el checklist", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/reservations/new");
  await page.locator('select[name="serviceType"]').selectOption("CUMPLEANOS");
  await page.locator('select[name="spaceId"]').selectOption({ label: "Salón E2E (hasta 40)" });
  await page.locator('input[name="contactName"]').fill("María Prueba");
  await page.locator('input[name="contactPhone"]').fill("987654321");
  await page.locator('input[name="attendees"]').fill("20");
  await page.locator('input[name="date"]').fill(DATE);
  await page.locator('input[name="startTime"]').fill("15:00"); await page.locator('input[name="endTime"]').fill("17:00");
  await page.locator('select[name="packageId"]').selectOption({ index: 1 });
  await page.getByTestId("extras-picker").getByLabel(/Piñata E2E/).fill("1");
  await page.getByTestId("extras-picker").getByLabel(/Kit globos E2E/).fill("1");
  await page.getByRole("button", { name: /Reservar/ }).click();
  // 250.00 + 20 × 3.50 + 20 × 5.00 = 420.00; adelanto 50 % = 210.00
  await expect(page.getByTestId("totals")).toContainText("Total: S/ 420.00");
  await expect(page.getByTestId("totals")).toContainText("Adelanto requerido: S/ 210.00");
  reservationUrl = new URL(page.url()).pathname;
  const lines = page.getByTestId("lines-section");
  await expect(lines).toContainText("Fiesta E2E"); await expect(lines).toContainText("Piñata E2E"); await expect(lines).toContainText("Kit globos E2E");
  await expect(lines).toContainText("por invitado");
  await expect(page.getByText("Decorar el salón")).toBeVisible(); await expect(page.getByText("Preparar mesa de torta")).toBeVisible();
  // el kit avisa de lo que se necesitará del inventario
  await expect(page.getByTestId("kits-section")).toContainText("Globos E2E"); await expect(page.getByTestId("kits-section")).toContainText("necesita 40 · hay 100");
});

test("cobrar el adelanto sugerido confirma la reserva; editar invitados recalcula los extras por invitado; un descuento baja el total", async ({ page }) => {
  await login(page, S().ev);
  await page.goto(reservationUrl);
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();                         // el monto por omisión es el adelanto pendiente (210.00)
  await expect(page.getByRole("heading", { name: "Comprobante interno" })).toBeVisible();
  await page.goto(reservationUrl);
  await expect(page.getByText("Estado: Confirmada")).toBeVisible();
  await expect(page.getByText(/Pagado: S\/\s*210\.00/)).toBeVisible();
  // 30 invitados: piñata 30 × 3.50 = 105.00 y kit 30 × 5.00 = 150.00 → total 250 + 105 + 150 = 505.00
  await page.getByTestId("edit-section").getByText("Editar o reprogramar").click();
  await page.getByTestId("edit-section").getByLabel("Asistentes").fill("30");
  await page.getByTestId("edit-section").getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Reserva actualizada.")).toBeVisible();
  await expect(page.getByTestId("totals")).toContainText("Total: S/ 505.00");
  // descuento de S/ 20.00
  await page.getByLabel("Cargo o descuento").fill("Descuento por fidelidad");
  await page.getByLabel("Importe (S/)").fill("20.00");
  await page.locator('select[name="kind"]').selectOption("discount");
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByText("Descuento aplicado.")).toBeVisible();
  await expect(page.getByTestId("totals")).toContainText("Total: S/ 485.00");
  await expect(page.getByTestId("lines-section")).toContainText("Descuento por fidelidad");
  // no se puede dejar el total por debajo de lo cobrado
  await page.getByLabel("Cargo o descuento").fill("Descuento imposible");
  await page.getByLabel("Importe (S/)").fill("400.00");
  await page.locator('select[name="kind"]').selectOption("discount");
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "devuelve primero la diferencia" })).toBeVisible();
  await expect(page.getByTestId("totals")).toContainText("Total: S/ 485.00");
});

test("reprogramar: el choque con otra reserva del mismo espacio se rechaza y un horario libre se acepta (el recordatorio vuelve a quedar pendiente)", async ({ page }) => {
  await login(page, S().ev);
  // una segunda reserva en el mismo espacio, más tarde
  await page.goto("/reservations/new");
  await page.locator('select[name="serviceType"]').selectOption("CUMPLEANOS");
  await page.locator('select[name="spaceId"]').selectOption({ label: "Salón E2E (hasta 40)" });
  await page.locator('input[name="contactName"]').fill("Segundo Cliente");
  await page.locator('input[name="attendees"]').fill("10");
  await page.locator('input[name="date"]').fill(DATE); await page.locator('input[name="startTime"]').fill("18:00"); await page.locator('input[name="endTime"]').fill("19:00");
  await page.getByRole("button", { name: /Reservar/ }).click();
  await page.waitForURL(/\/reservations\/(?!new)[^/]+$/);
  const other = new URL(page.url()).pathname;
  await page.getByTestId("edit-section").getByText("Editar o reprogramar").click();
  await page.getByTestId("edit-section").getByLabel("Inicio").fill("16:00");           // se solapa con la primera (15:00–17:00)
  await page.getByTestId("edit-section").getByLabel("Fin").fill("17:30");
  await page.getByTestId("edit-section").getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "ya está reservado" })).toBeVisible();
  await page.goto(other);
  await expect(page.getByText("18:00–19:00").first()).toBeVisible();                   // no cambió nada
  await page.getByTestId("edit-section").getByText("Editar o reprogramar").click();
  await page.getByTestId("edit-section").getByLabel("Inicio").fill("19:30"); await page.getByTestId("edit-section").getByLabel("Fin").fill("20:30");
  await page.getByTestId("edit-section").getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Reserva actualizada y reprogramada.")).toBeVisible();
  await expect(page.getByText("19:30–20:30").first()).toBeVisible();
  await expect(page.getByText("Recordatorio: pendiente")).toBeVisible();
});

test("devolución: solo propietario y administrador, con motivo; resta de lo cobrado, queda en el historial y el reporte la descuenta de los ingresos", async ({ page }) => {
  await login(page, S().evRecep);
  await page.goto(reservationUrl);
  await expect(page.getByTestId("refund-form")).toHaveCount(0);                         // recepción puede cobrar pero no devolver
  await page.context().clearCookies();
  await login(page, S().ev);
  await page.goto(reservationUrl);
  const f = page.getByTestId("refund-form");
  await expect(f).toBeVisible();
  await expect(f).toContainText("Se puede devolver hasta S/ 210.00");
  await f.getByLabel("Devolver (S/)").fill("50.00");
  await f.getByLabel("Método").selectOption("EFECTIVO");
  await f.getByLabel("Motivo").fill("no ] corto".slice(0, 3));
  await f.getByRole("button", { name: "Registrar devolución" }).click();                // el motivo mínimo de 5 caracteres lo frena el navegador
  await expect(page.getByTestId("refund-row")).toHaveCount(0);
  await f.getByLabel("Motivo").fill("El cliente redujo el servicio");
  page.once("dialog", (d) => { expect(d.message()).toContain("Se devolverá dinero"); void d.accept(); });
  await f.getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page.getByText("Devolución registrada.")).toBeVisible();
  await expect(page.getByTestId("refund-row")).toContainText("El cliente redujo el servicio");
  await expect(page.getByTestId("refund-row")).toContainText("− S/ 50.00");
  await expect(page.getByText(/Pagado: S\/\s*160\.00/)).toBeVisible();
  await expect(page.getByTestId("refund-form")).toContainText("Se puede devolver hasta S/ 160.00");
  // más de lo devolvible se rechaza
  await page.getByTestId("refund-form").getByLabel("Devolver (S/)").fill("500.00");
  await page.getByTestId("refund-form").getByLabel("Motivo").fill("Intento de devolver de más");
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("refund-form").getByRole("button", { name: "Registrar devolución" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Solo se pueden devolver S/ 160.00" })).toBeVisible();
  // el reporte descuenta la devolución
  await page.goto("/reports");
  await expect(page.getByTestId("report-refunds")).toContainText("− S/ 50.00");
  // y la caja la refleja como efectivo que salió del cajón
  await page.goto("/cash-register?vista=resumen");
  await expect(page.getByText(/Efectivo esperado/)).toBeVisible();
});

test("personal, hoja de producción y cierre: se asigna personal, se imprime la hoja, y al completar se descuentan los insumos del kit", async ({ page }) => {
  await login(page, S().ev);
  await page.goto(reservationUrl);
  const staff = page.getByTestId("staff-section");
  await staff.getByLabel("Trabajador").selectOption({ label: "Recepción Eventos E2E" });
  await staff.getByLabel(/Función/).fill("animación");
  await staff.getByRole("button", { name: "Asignar" }).click();
  await expect(page.getByText("Trabajador asignado.")).toBeVisible();
  await expect(page.getByTestId("staff-section")).toContainText("Recepción Eventos E2E — animación");
  await page.getByRole("link", { name: "Hoja de producción" }).click();
  const sheet = page.getByTestId("production-sheet");
  await expect(sheet).toContainText("Hoja de producción"); await expect(sheet).toContainText("30 asistentes");
  await expect(sheet).toContainText("Kit globos E2E"); await expect(sheet).toContainText("Globos E2E: 60");
  await expect(sheet).toContainText("Recepción Eventos E2E — animación"); await expect(sheet).toContainText("Decorar el salón");
  await expect(page.getByRole("button", { name: "Imprimir hoja" })).toBeVisible();
  // cobrar el saldo y completar
  await page.goto(reservationUrl);
  const balance = await page.getByText(/Saldo: S\/\s*[\d.]+/).first().innerText();
  const amount = /S\/\s*([\d.]+)/.exec(balance)![1]!;
  await page.getByLabel("Monto a cobrar (S/)").fill(amount);
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Comprobante interno" })).toBeVisible();
  await page.goto(reservationUrl);
  await expect(page.getByText("Saldo: S/ 0.00")).toBeVisible();
  await page.getByRole("button", { name: /Completar/ }).click();
  await expect(page.getByText("Estado: Completada")).toBeVisible();
  await expect(page.getByTestId("kits-section")).toContainText("descontado 60");         // 2 globos × 30 invitados
  await page.goto("/products");
  await expect(page.getByRole("row", { name: /Globos E2E/ })).toContainText("40");         // 100 − 60
  // una reserva completada ya no se edita ni admite devoluciones
  await page.goto(reservationUrl);
  await expect(page.getByTestId("edit-section")).toHaveCount(0);
  await expect(page.getByTestId("refund-form")).toHaveCount(0);
});

test("aislamiento: otro establecimiento no ve la reserva ni su hoja (404) y no puede usar el catálogo de este", async ({ page }) => {
  await login(page, S().auto);
  expect((await page.goto(reservationUrl))?.status()).toBe(404);
  expect((await page.goto(`${reservationUrl}/sheet`))?.status()).toBe(404);
  await page.goto("/reservations/catalog");
  await expect(page.getByTestId("package-list")).toHaveCount(0);                         // su catálogo está vacío: no ve «Fiesta E2E»
  expect(await page.content()).not.toContain("Fiesta E2E");
});
