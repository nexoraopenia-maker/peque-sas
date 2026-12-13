import { expect, test, type Page } from "@playwright/test";
import { tenantIdByName, type Seed } from "./support/db";

// Fase 3: módulos habilitables por cliente. (g) Un cliente sin guardería no ve ni puede abrir Guardería, Pizarra ni Mensualidades; el
// SuperAdmin cambia los módulos con dependencias y mensajes claros; todo queda en el historial; el bloqueo es 403 real en el servidor.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });

async function login(page: Page, who: { email: string; password: string }, expectUrl: RegExp = /\/dashboard/) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(expectUrl);
}
const status = async (page: Page, path: string) => (await page.goto(path))?.status();
const nav = (page: Page) => page.getByRole("complementary", { name: "Navegación principal" });

const DAYCARE_PAGES = ["/daycare", "/daycare/attendance", "/daycare/enrollments", "/daycare/incidents", "/daycare/report", "/teachers/board", "/subscriptions"];

test("(g) un cliente SIN guardería no ve ni puede abrir Guardería, Pizarra ni Mensualidades", async ({ page }) => {
  await login(page, S().lud);
  // No aparecen en el menú…
  for (const l of ["Guardería", "Pizarra", "Mensualidades"]) await expect(nav(page).getByRole("link", { name: l })).toHaveCount(0);
  // …ni en el dashboard (ni indicadores, ni accesos rápidos)
  const kpis = page.getByRole("region", { name: "Indicadores" });
  await expect(kpis.getByText("Niños en ludoteca")).toBeVisible();
  for (const t of ["Niños en guardería", "Mensualidades vencidas"]) await expect(kpis.getByText(t)).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Acciones rápidas" }).getByRole("link", { name: /Asistencia/ })).toHaveCount(0);
  // …y escribir la dirección a mano da 403 REAL del servidor (no solo una pantalla vacía)
  for (const path of DAYCARE_PAGES) expect(await status(page, path), path).toBe(403);
  // Lo que sí tiene sigue funcionando
  for (const path of ["/playground", "/playground/live", "/products", "/expenses", "/reports", "/settings/users", "/cash-register", "/families"]) expect(await status(page, path), path).toBe(200);
});

test("(g) tampoco ve ni abre los demás módulos que no contrató: reservas, marketing, portal, WhatsApp y SUNAT", async ({ page }) => {
  await login(page, S().lud);
  for (const l of ["Reservas", "Marketing", "Portal de padres", "Bandeja WhatsApp", "WhatsApp", "Chatbot", "Facturación SUNAT", "Comprobantes"]) await expect(nav(page).getByRole("link", { name: l, exact: true })).toHaveCount(0);
  for (const path of ["/reservations", "/reservations/new", "/reservations/settings", "/marketing", "/marketing/coupons", "/marketing/loyalty", "/marketing/campaigns", "/settings/portal", "/settings/whatsapp", "/settings/whatsapp/bot", "/whatsapp/inbox", "/settings/sunat", "/reports/invoices"]) expect(await status(page, path), path).toBe(403);
  // Los que sí tiene aparecen
  for (const l of ["Ludoteca", "Caja", "Inventario", "Gastos", "Reportes", "Familias", "Trabajadores"]) await expect(nav(page).getByRole("link", { name: l, exact: true })).toBeVisible();
  // Rutas de datos: la exportación de reportes (módulo Reportes sí contratado) responde; la descarga de comprobantes (SUNAT no contratado) no
  const exp = await page.request.get(`/reports/export?type=summary&format=csv&from=2026-01-01&to=2026-12-31`);
  expect(exp.status()).toBe(200);
  const file = await page.request.get(`/reports/invoices/x/file?kind=pdf`);
  expect(file.status()).toBe(403);
  // Sin «Marketing» la caja no pide cupones ni puntos; con «Inventario» sí ofrece vender productos
  await page.goto("/cash-register");
  await expect(page.getByLabel("Código de cupón")).toHaveCount(0);
  await expect(page.getByLabel("Puntos a canjear")).toHaveCount(0);
});

test("(b)(e) el SuperAdmin ve los interruptores, la plantilla actual y las dependencias con mensajes claros", async ({ page }) => {
  const id = await tenantIdByName(S().ludTenantName);
  await login(page, S().sa, /\/superadmin\/dashboard/);
  await page.goto(`/superadmin/tenants/${id}`);
  const panel = page.getByRole("region", { name: "Módulos del cliente" });
  await expect(panel.getByLabel("Plantilla")).toHaveValue("LUDOTECA");   // coincide exactamente con «Solo ludoteca»
  // El nombre accesible empieza por la etiqueta del módulo (después vienen su descripción y sus requisitos): se ancla al inicio
  const box = (name: string) => panel.getByRole("checkbox", { name: new RegExp(`^${name}( |$)`) });
  for (const on of ["Ludoteca", "Inventario y ventas", "Gastos", "Reportes", "Trabajadores"]) await expect(box(on)).toBeChecked();
  for (const off of ["Guardería", "Pizarra", "Mensualidades", "Reservas y eventos", "Marketing y fidelización", "WhatsApp", "Portal de padres", "Comprobantes electrónicos"]) await expect(box(off)).not.toBeChecked();
  const save = panel.getByRole("button", { name: "Guardar módulos" });
  await expect(save).toBeDisabled();                                     // sin cambios
  // Dependencia: Mensualidades sin Guardería → error claro y no se puede guardar
  await box("Mensualidades").check();
  await expect(panel.getByText("«Mensualidades» requiere «Guardería». Activa «Guardería» primero.")).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(panel.getByLabel("Plantilla")).toHaveValue("CUSTOM");
  // Pizarra y Automatizaciones: lo mismo con sus requeridos
  await box("Pizarra").check();
  await expect(panel.getByText("«Pizarra» requiere «Guardería». Activa «Guardería» primero.")).toBeVisible();
  await box("Pizarra").uncheck();
  await box("Automatizaciones").check();
  await expect(panel.getByText(/«Automatizaciones \(chatbot y avisos\)» requiere «WhatsApp»/)).toBeVisible();
  await box("Automatizaciones").uncheck();
  // Activando también Guardería queda válido
  await box("Guardería").check();
  await expect(panel.getByText(/No se puede guardar así/)).toHaveCount(0);
  await expect(save).toBeEnabled();
  // Una plantilla marca de una vez sus módulos
  await panel.getByLabel("Plantilla").selectOption("GUARDERIA");
  await expect(box("Guardería")).toBeChecked(); await expect(box("Pizarra")).toBeChecked(); await expect(box("Mensualidades")).toBeChecked(); await expect(box("Ludoteca")).not.toBeChecked();
  await panel.getByLabel("Plantilla").selectOption("LUDOTECA_EVENTOS");
  await expect(box("Reservas y eventos")).toBeChecked(); await expect(box("Marketing y fidelización")).toBeChecked(); await expect(box("Guardería")).not.toBeChecked();
  // Sin guardar nada: la página recargada vuelve al estado real
  await page.reload();
  await expect(page.getByRole("region", { name: "Módulos del cliente" }).getByLabel("Plantilla")).toHaveValue("LUDOTECA");
});

test("(b)(d)(e) activar Guardería y Mensualidades: el cliente las ve al instante, la Pizarra sigue bloqueada, queda en el historial; luego se desactivan", async ({ page, browser }) => {
  const id = await tenantIdByName(S().ludTenantName);
  await login(page, S().sa, /\/superadmin\/dashboard/);
  await page.goto(`/superadmin/tenants/${id}`);
  const panel = page.getByRole("region", { name: "Módulos del cliente" });
  // El nombre accesible empieza por la etiqueta del módulo (después vienen su descripción y sus requisitos): se ancla al inicio
  const box = (name: string) => panel.getByRole("checkbox", { name: new RegExp(`^${name}( |$)`) });
  await box("Guardería").check(); await box("Mensualidades").check();
  await panel.getByRole("button", { name: "Guardar módulos" }).click();
  await expect(page.getByText(/Módulos actualizados\. Activados: Guardería, Mensualidades\./)).toBeVisible();
  // Historial: quién y qué
  const hist = page.getByRole("list", { name: "Historial de módulos" });
  await expect(hist.getByRole("listitem").filter({ hasText: "Guardería" })).toContainText("Activó");
  await expect(hist.getByRole("listitem").filter({ hasText: "Guardería" })).toContainText("SuperAdmin E2E");
  await expect(hist.getByRole("listitem").filter({ hasText: "Mensualidades" })).toContainText("desde el panel");

  // El dueño del cliente (otra sesión) lo ve en su siguiente petición, sin volver a entrar
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomIp() }, viewport: { width: 1280, height: 900 } });
  const owner = await ctx.newPage();
  await login(owner, S().lud);
  for (const l of ["Guardería", "Mensualidades"]) await expect(nav(owner).getByRole("link", { name: l, exact: true })).toBeVisible();
  await expect(nav(owner).getByRole("link", { name: "Pizarra", exact: true })).toHaveCount(0);
  expect(await status(owner, "/daycare")).toBe(200);
  expect(await status(owner, "/subscriptions")).toBe(200);
  expect(await status(owner, "/teachers/board")).toBe(403);          // Pizarra no se activó
  await owner.goto("/dashboard");
  await expect(owner.getByRole("region", { name: "Indicadores" }).getByText("Niños en guardería")).toBeVisible();

  // Desactivar Guardería con Mensualidades activa: el servidor y la pantalla lo impiden con un mensaje claro
  await box("Guardería").uncheck();
  await expect(panel.getByText("No se puede desactivar «Guardería» mientras «Mensualidades» esté activo. Desactívalo primero.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Guardar módulos" })).toBeDisabled();
  // Desactivando ambos sí
  await box("Mensualidades").uncheck();
  await panel.getByRole("button", { name: "Guardar módulos" }).click();
  await expect(page.getByText(/Módulos actualizados\. Desactivados: Guardería, Mensualidades\./)).toBeVisible();
  await expect(page.getByRole("list", { name: "Historial de módulos" }).getByRole("listitem").filter({ hasText: "Guardería" }).first()).toContainText("Desactivó");

  // El cliente vuelve a quedar bloqueado en el servidor
  for (const path of DAYCARE_PAGES) expect(await status(owner, path), path).toBe(403);
  await owner.goto("/dashboard");
  await expect(nav(owner).getByRole("link", { name: "Guardería", exact: true })).toHaveCount(0);
  await ctx.close();
});

test("el dueño de un cliente NO puede abrir el panel de módulos del SuperAdmin ni la ficha de su establecimiento", async ({ page }) => {
  const id = await tenantIdByName(S().ludTenantName);
  await login(page, S().lud);
  expect(await status(page, `/superadmin/tenants/${id}`)).toBe(404);
  expect(await status(page, "/superadmin/dashboard")).toBe(404);
});
