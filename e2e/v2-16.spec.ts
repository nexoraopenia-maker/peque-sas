import { expect, test, type Locator, type Page } from "@playwright/test";
import { type Seed } from "./support/db";

// V2-16: alta de cuentas reales sin bloqueo (plan a medida), módulos por cuenta (Cuentas, Carta y Cocina por separado) y borrado del catálogo de ejemplo.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1366, height: 900 } });

async function login(page: Page, who: { email: string; password: string }, home: RegExp) {
  await page.context().clearCookies(); await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email); await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click(); await expect(page).toHaveURL(home);
}
// En una página larga, un clic antes de que React termine de hidratar no abre el diálogo: se reintenta hasta verlo
async function openDialog(button: Locator, dialog: Locator) {
  await expect(async () => { await button.click(); await expect(dialog).toBeVisible({ timeout: 2_000 }); }).toPass({ timeout: 30_000 });
}
const next = (page: Page) => page.getByRole("button", { name: "Siguiente" }).click();
const panel = (page: Page) => page.getByRole("region", { name: "Módulos del cliente" });
const box = (scope: ReturnType<Page["locator"]> | Page, name: string) => scope.getByRole("checkbox", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}( |$)`) });

test("alta de un cliente real con PLAN A MEDIDA: módulos por interruptor (Cocina apagada), solo el propietario", async ({ page }) => {
  const s = S();
  await login(page, s.sa, /\/superadmin/);
  await page.goto("/superadmin/clients/new");
  const name = `${s.tag} A Medida`;
  await page.getByLabel("Nombre comercial").fill(name); await next(page);
  await page.getByLabel("Nombre del propietario").fill("Rosa Real");
  await page.getByLabel("Correo del propietario").fill(`${s.tag}-amedida@example.test`); await next(page);
  // Paso 3: plan a medida (no hace falta tener planes comerciales)
  await page.getByRole("radio", { name: /Plan a medida para este cliente/ }).check();
  await page.getByLabel("Precio del plan a medida (S/ por periodo)").fill("150");
  await page.getByLabel("Usuarios máximos").fill("4");
  await expect(page.getByTestId("trial-end")).toBeVisible();                          // es de pago: hay prueba
  await next(page);
  // Paso 4: interruptores agrupados; «Operación diaria» con Ludoteca, Cuentas, Reservas, Cafetería, Carta, Cocina e Inventario
  const ops = page.getByTestId("module-group").filter({ hasText: "Operación diaria" });
  await expect(ops.getByRole("checkbox")).toHaveCount(7);
  await page.getByLabel("Plantilla").selectOption({ label: "Ludoteca + cafetería" });
  for (const m of ["Ludoteca", "Cuentas", "Cafetería y comandas", "Carta digital (QR)", "Cocina", "Inventario y ventas"]) await expect(box(ops, m)).toBeChecked();
  await box(ops, "Cocina").uncheck();
  await box(ops, "Cafetería y comandas").uncheck();
  await expect(page.getByText(/«Carta digital \(QR\)» requiere «Cafetería y comandas»/)).toBeVisible();   // dependencia en vivo
  await box(ops, "Cafetería y comandas").check();
  await next(page); await next(page);
  // Paso 6: resumen
  await expect(page.getByTestId("sum-Plan")).toContainText("A medida · S/ 150.00");
  await expect(page.getByTestId("sum-Usuarios")).toContainText("Solo el propietario");
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByText(`Cliente creado: ${name}`)).toBeVisible();
  await page.getByRole("link", { name: "Ver establecimiento" }).click();
  await expect(page.getByText(/Estado:\s*Activo/)).toBeVisible();
  await expect(box(panel(page), "Cocina")).not.toBeChecked();
  await expect(box(panel(page), "Carta digital (QR)")).toBeChecked();
  await expect(box(panel(page), "Cuentas")).toBeChecked();
  expect(await page.getByRole("heading", { name: "Usuarios" }).locator("..").locator("p").count()).toBe(1);   // sin usuarios demo
});

test("convertir una demo SIN elegir un plan comercial: plan a medida y limpieza del catálogo de ejemplo en un solo paso", async ({ page }) => {
  const s = S();
  await login(page, s.sa, /\/superadmin/);
  await page.goto("/superadmin/demos/new");
  const name = `${s.tag} Demo AMedida`;
  await page.getByLabel("Nombre comercial").fill(name);
  await page.getByLabel("Correo empresarial del administrador").fill(`${s.tag}-demoam@example.test`);
  await page.getByLabel("Nombre del administrador").fill("Admin Demo");
  await page.getByTestId("demo-extra-users").getByLabel("Recepción").check();
  await page.getByRole("button", { name: "Crear demo" }).click();
  await expect(page.getByText(/Demo creada/)).toBeVisible();
  await page.getByRole("link", { name: "Ver establecimiento" }).click();
  const conv = page.getByRole("region", { name: "Convertir en cuenta real" });
  await conv.getByLabel("Plan de la cuenta real").selectOption({ label: "Plan a medida (con los módulos actuales de la demo)" });
  await conv.getByLabel("Precio del plan a medida (S/ por periodo)").fill("80");
  await expect(conv.getByRole("checkbox", { name: /Borrar también el catálogo de ejemplo/ })).toBeChecked();
  await conv.getByRole("button", { name: "Revisar conversión" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toContainText("Plan a medida (S/ 80.00");
  await expect(dlg.getByRole("region", { name: "Se borrará" })).toContainText("catálogo de ejemplo");
  await dlg.getByRole("checkbox", { name: /Entiendo que se borrarán/ }).check();
  await dlg.getByRole("button", { name: "Convertir en cuenta real" }).click();
  await expect(page.getByText(/Demo convertida en cuenta real \(plan A medida · /)).toBeVisible();
  await expect(page.getByText(/Estado:\s*Activo/)).toBeVisible();
  expect(await page.getByRole("heading", { name: "Usuarios" }).locator("..").locator("p").count()).toBe(1);   // solo el propietario
});

test("catálogo: borrar definitivamente un producto sin historia desde su fila (con confirmación) y limpiar el catálogo de ejemplo de golpe", async ({ page }) => {
  const s = S();
  await login(page, s.ev, /\/dashboard$/);                                        // propietario del establecimiento de eventos (todos los módulos)
  await page.goto("/products");
  // un producto nuevo, sin historia → «Borrar» en su fila
  const name = `${s.tag} Borrable`;
  await page.getByTestId("new-product").locator("summary").click();
  await page.getByTestId("new-product").getByLabel("Producto").fill(name);
  await page.getByTestId("new-product").getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Producto creado")).toBeVisible();
  const row = page.getByTestId("product-row").filter({ hasText: name });
  const dlg = page.getByTestId("product-delete-dialog");
  await openDialog(row.getByRole("button", { name: `Borrar ${name}` }), dlg);
  await expect(dlg.getByRole("button", { name: "Borrar definitivamente" })).toBeDisabled();   // exige confirmar
  await dlg.getByRole("checkbox", { name: /se borrará definitivamente/ }).check();
  await dlg.getByRole("button", { name: "Borrar definitivamente" }).click();
  await expect(page.getByText(`«${name}» se borró definitivamente`)).toBeVisible();
  await expect(page.getByTestId("product-row").filter({ hasText: name })).toHaveCount(0);

  // catálogo de ejemplo: se carga la «Carta de ejemplo» (la sección aparece tras guardar los ajustes de la carta) y luego se limpia de golpe
  await page.goto("/menu?tab=apariencia");
  if (!(await page.getByTestId("seed-demo").count())) {
    const f = page.getByTestId("menu-settings-form");
    await f.getByLabel(/Dirección pública/).fill(`v216-${Date.now().toString(36)}`); await f.getByLabel("Título de la carta").fill("Carta V2-16");
    await f.getByRole("button", { name: "Guardar ajustes" }).click();
    await expect(page.getByText("Ajustes de la carta guardados")).toBeVisible();
  }
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("seed-demo").click();
  await expect(page.getByText(/carta de ejemplo (creada|ya existía)/i)).toBeVisible();
  await page.goto("/products");
  const sample = page.getByTestId("sample-catalog");
  await expect(sample).toBeVisible();
  const sd = page.getByTestId("sample-catalog-dialog");
  await openDialog(sample.getByRole("button", { name: "Limpiar catálogo de ejemplo" }), sd);
  await sd.getByRole("checkbox", { name: /se borrará el catálogo de ejemplo/ }).check();
  await sd.getByRole("button", { name: "Borrar catálogo de ejemplo" }).click();
  await expect(page.getByText(/Catálogo de ejemplo limpio: se borraron \d+ productos e insumos/)).toBeVisible();
  await expect(page.getByTestId("sample-catalog")).toHaveCount(0);
});
