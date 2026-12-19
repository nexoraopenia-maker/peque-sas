import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Seed } from "./support/db";
import { createClientViaWizard } from "./support/wizard";
import { DEMO_PACKAGES, DEMO_RATES, DEMO_SPACES } from "../lib/superadmin/pure";

// Fase 4: asistente de nuevo cliente (a), conversión de demo en cuenta real (c), lista con filtros y buscador (d), exportar/suspender/reactivar (e)
// y vista previa del cambio de plan. Todo como SuperAdmin, sobre la base de pruebas.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 1000 } });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });

async function loginSA(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(S().sa.email);
  await page.getByLabel("Contraseña").fill(S().sa.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/superadmin\/dashboard/);
}
const stepNow = (page: Page) => page.getByRole("list", { name: "Pasos" }).locator('[aria-current="step"]');
const panel = (page: Page) => page.getByRole("region", { name: "Módulos del cliente" });
const box = (page: Page, name: string) => panel(page).getByRole("checkbox", { name: new RegExp(`^${name}( |$)`) });
const future = (days: number) => new Date(Date.now() - 5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const fmt = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

test("(a) asistente de 6 pasos: negocio, propietario, plan con prueba y vencimiento, plantillas y switches con dependencias, datos de ejemplo y revisión", async ({ page }) => {
  const s = S();
  await loginSA(page);
  await page.goto("/superadmin/clients/new");
  const steps = page.getByRole("list", { name: "Pasos" }).getByRole("listitem");
  await expect(steps).toHaveText(["1. Negocio", "2. Propietario", "3. Plan y prueba", "4. Módulos", "5. Datos de ejemplo", "6. Revisar y crear"]);
  await expect(stepNow(page)).toHaveText("1. Negocio");

  // Paso 1: no avanza con campos obligatorios vacíos
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByText("Revisa los campos marcados.")).toBeVisible();
  await expect(stepNow(page)).toHaveText("1. Negocio");
  const name = `${s.tag} Asistente`;
  await page.getByLabel("Nombre comercial").fill(name);
  await page.getByRole("button", { name: "Siguiente" }).click();
  // Paso 2
  await expect(stepNow(page)).toHaveText("2. Propietario");
  await page.getByLabel("Nombre del propietario").fill("Ana Quispe");
  await page.getByLabel("Correo del propietario").fill("esto-no-es-un-correo");
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(stepNow(page)).toHaveText("2. Propietario");                       // correo inválido: se queda
  await page.getByLabel("Correo del propietario").fill(`${s.tag}-asist@example.test`);
  await page.getByRole("button", { name: "Siguiente" }).click();
  // Paso 3: plan, prueba y vencimiento (la fecha y los días van de la mano)
  await expect(stepNow(page)).toHaveText("3. Plan y prueba");
  const planValue = await page.locator('select[name="planId"] option', { hasText: new RegExp(`^${s.planName} ·`) }).getAttribute("value");
  await page.getByLabel("Plan", { exact: true }).selectOption(planValue!);
  await expect(page.getByTestId("trial-end")).toHaveText(fmt(future(7)));
  await page.getByLabel("Días de prueba").fill("14");
  await expect(page.getByTestId("trial-end")).toHaveText(fmt(future(14)));
  await page.getByLabel("La prueba vence el").fill(future(20));
  await expect(page.getByLabel("Días de prueba")).toHaveValue("20");
  await page.getByRole("button", { name: "Siguiente" }).click();
  // Paso 4: parte de los módulos del plan; plantilla y switches con las dependencias de la Fase 3
  await expect(stepNow(page)).toHaveText("4. Módulos");
  const mbox = (n: string) => page.getByRole("checkbox", { name: new RegExp(`^${n}( |$)`) });
  await expect(mbox("Guardería")).toBeChecked();
  await expect(mbox("WhatsApp")).not.toBeChecked();                                // el plan de prueba no lo incluye
  await page.getByLabel("Plantilla").selectOption({ label: "Solo ludoteca" });
  await expect(mbox("Ludoteca")).toBeChecked(); await expect(mbox("Guardería")).not.toBeChecked(); await expect(mbox("Reportes")).toBeChecked();
  await mbox("Mensualidades").check();
  await expect(page.getByText("«Mensualidades» requiere «Guardería». Activa «Guardería» primero.")).toBeVisible();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(stepNow(page)).toHaveText("4. Módulos");                            // las dependencias frenan el avance
  await mbox("Mensualidades").uncheck();
  await mbox("WhatsApp").check();
  await expect(page.getByText("Fuera del plan").first()).toBeVisible();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByText(/«WhatsApp» no está incluido en el plan/)).toBeVisible();   // lo que el plan no incluye también frena
  await mbox("WhatsApp").uncheck();
  await page.getByRole("button", { name: "Siguiente" }).click();
  // Paso 5: datos de ejemplo, DESACTIVADOS por defecto
  await expect(stepNow(page)).toHaveText("5. Datos de ejemplo");
  const sample = page.getByRole("checkbox", { name: /^Cargar datos de ejemplo/ });
  await expect(sample).not.toBeChecked();
  await sample.check();
  await page.getByRole("button", { name: "Siguiente" }).click();
  // Paso 6: resumen fiel a lo elegido
  await expect(stepNow(page)).toHaveText("6. Revisar y crear");
  await expect(page.getByTestId("sum-Negocio")).toContainText(name);
  await expect(page.getByTestId("sum-Propietario")).toContainText(`${s.tag}-asist@example.test`);
  await expect(page.getByTestId("sum-Plan")).toContainText(s.planName);
  await expect(page.getByTestId("sum-Prueba y vencimiento")).toContainText(`20 días · vence el ${fmt(future(20))}`);
  await expect(page.getByTestId("sum-Módulos")).toContainText("(plantilla: Solo ludoteca)");
  await expect(page.getByTestId("sum-Módulos")).not.toContainText("Guardería");
  await expect(page.getByTestId("sum-Datos de ejemplo")).toContainText(`Sí: ${DEMO_RATES.length} tarifas, ${DEMO_PACKAGES.length} paquetes de cuponera, 0 espacios`);   // sin Reservas no hay espacios
  // «Atrás» conserva todo lo escrito
  await page.getByRole("button", { name: "Atrás" }).click();
  await expect(sample).toBeChecked();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByText(`Cliente creado: ${name}`)).toBeVisible();
  await expect(page.getByTestId("sample-result")).toContainText(`${DEMO_RATES.length} tarifas, ${DEMO_PACKAGES.length} paquetes de cuponera y 0 espacios`);
  await expect(page.getByLabel("Enlace de activación")).toHaveValue(/\/activate\//);

  // La ficha refleja exactamente lo elegido
  await page.getByRole("link", { name: "Ver establecimiento" }).click();
  await expect(panel(page).getByLabel("Plantilla")).toHaveValue("LUDOTECA");
  await expect(box(page, "Ludoteca")).toBeChecked(); await expect(box(page, "Guardería")).not.toBeChecked();
  await expect(page.getByTestId("config-counts")).toHaveText(`${DEMO_RATES.length} tarifas, ${DEMO_PACKAGES.length} paquetes de cuponera, 0 espacios`);
  await expect(page.getByText(new RegExp(`Plan: ${s.planName}`))).toBeVisible();

  // Sin marcar los datos de ejemplo, la configuración queda vacía
  const plain = await createClientViaWizard(page, { name: `${s.tag} Asistente Vacío`, ownerEmail: `${s.tag}-vacio@example.test`, planName: s.planName });
  expect(plain.tenantId).toBeTruthy();
  await expect(page.getByTestId("config-counts")).toHaveText("0 tarifas, 0 paquetes de cuponera, 0 espacios");
});

test("cambio de plan: antes de confirmar muestra qué módulos se agregan y cuáles se quitan; «Volver» no cambia nada", async ({ page }) => {
  const s = S();
  await loginSA(page);
  await createClientViaWizard(page, { name: `${s.tag} Plan Cambio`, ownerEmail: `${s.tag}-plan@example.test`, planName: s.planName });
  await expect(page.getByText(new RegExp(`Plan: ${s.planName} `))).toBeVisible();
  const select = page.getByLabel("Cambiar de plan");
  const lud = await page.locator('select option', { hasText: new RegExp(`^${s.planName}-lud`) }).first().getAttribute("value");
  await expect(page.getByRole("button", { name: "Revisar cambio" })).toBeDisabled();
  await select.selectOption(lud!);
  await page.getByRole("button", { name: "Revisar cambio" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("heading", { name: "Confirmar cambio de plan" })).toBeVisible();
  const quita = dlg.getByRole("region", { name: "Módulos que se quitan" });
  await expect(quita).toContainText("Guardería"); await expect(quita).toContainText("Reservas y eventos"); await expect(quita).toContainText("Portal de padres");
  await expect(dlg.getByRole("region", { name: "Módulos que se agregan" })).toContainText("Ninguno");
  await expect(dlg.getByText(/se conservan/).first()).toBeVisible();
  // «Volver»: no cambia nada
  await dlg.getByRole("button", { name: "Volver" }).click();
  await expect(page.getByText(new RegExp(`Plan: ${s.planName} `))).toBeVisible();
  await expect(box(page, "Guardería")).toBeChecked();
  // Confirmar: el plan nuevo reemplaza los módulos, y queda en el historial como cambio de plan
  await page.getByRole("button", { name: "Revisar cambio" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar cambio de plan" }).click();
  await expect(page.getByText(/Plan actualizado/)).toBeVisible();
  await expect(box(page, "Guardería")).not.toBeChecked(); await expect(box(page, "Ludoteca")).toBeChecked();
  await expect(page.getByRole("list", { name: "Historial de módulos" }).getByRole("listitem").filter({ hasText: "Guardería" }).first()).toContainText("por cambio de plan");
});

test("(c) convertir una demo en cuenta real: confirmación con cifras, borra solo lo ficticio y conserva la configuración", async ({ page }) => {
  const s = S();
  await loginSA(page);
  await page.goto("/superadmin/demos/new");
  const name = `${s.tag} Demo Conv`;
  await page.getByLabel("Nombre comercial").fill(name);
  await page.getByLabel("Correo empresarial del administrador").fill(`${s.tag}-democonv@example.test`);
  await page.getByLabel("Nombre del administrador").fill("Admin Demo");
  // V2-12: los usuarios de ejemplo se eligen explícitamente (por defecto ninguno)
  const extra = page.getByTestId("demo-extra-users");
  for (const r of ["Recepción", "Docente", "Administración"]) { await expect(extra.getByLabel(r)).not.toBeChecked(); await extra.getByLabel(r).check(); }
  await page.getByRole("button", { name: "Crear demo" }).click();
  await expect(page.getByText(/Demo creada/)).toBeVisible();
  await page.getByRole("link", { name: "Ver establecimiento" }).click();

  // Estado antes: demo con familias, productos y usuarios de ejemplo, y su configuración
  await expect(page.getByText(/Estado:\s*Demo/)).toBeVisible();
  await expect(page.getByText(/8 menores y 8 apoderados/)).toBeVisible();
  const config = page.getByTestId("config-counts");
  await expect(config).toHaveText(`${DEMO_RATES.length} tarifas, ${DEMO_PACKAGES.length} paquetes de cuponera, 0 espacios`);   // la plantilla de la demo no incluye Reservas
  const usersBefore = await page.getByRole("heading", { name: "Usuarios" }).locator("..").locator("p").count();
  expect(usersBefore).toBe(4);                                                 // propietario + 3 de ejemplo
  const modulesTemplate = await panel(page).getByLabel("Plantilla").inputValue();

  const conv = page.getByRole("region", { name: "Convertir en cuenta real" });
  const planValue = await conv.locator("select option", { hasText: new RegExp(`^${s.planName} ·`) }).getAttribute("value");
  await conv.getByLabel("Plan de la cuenta real").selectOption(planValue!);
  await conv.getByRole("button", { name: "Revisar conversión" }).click();
  const dlg = page.getByRole("dialog");
  // La confirmación muestra qué se borra (con cifras) y qué se conserva
  const borra = dlg.getByRole("region", { name: "Se borrará" });
  await expect(borra).toContainText("Familias de ejemplo");
  expect(await borra.getByTestId("purge-count").allTextContents()).toEqual(expect.arrayContaining(["8", "3"]));
  await expect(dlg.getByRole("region", { name: "Se conserva" })).toContainText(`${DEMO_RATES.length} tarifas, ${DEMO_PACKAGES.length} paquetes de cuponera y 0 espacios`);
  const go = dlg.getByRole("button", { name: "Convertir en cuenta real" });
  await expect(go).toBeDisabled();                                             // exige confirmar
  // «Volver» no cambia nada
  await dlg.getByRole("button", { name: "Volver" }).click();
  await expect(page.getByText(/8 menores y 8 apoderados/)).toBeVisible();
  // Confirmar
  await conv.getByRole("button", { name: "Revisar conversión" }).click();
  await page.getByRole("dialog").getByRole("checkbox", { name: /Entiendo que se borrarán/ }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Convertir en cuenta real" }).click();
  await expect(page.getByText(/Demo convertida en cuenta real/)).toBeVisible();
  await expect(page.getByText(/Se borraron 8 familias de ejemplo, 8 menores, 8 productos de ejemplo, 0 platos e insumos del catálogo de ejemplo y 3 usuarios de ejemplo/)).toBeVisible();

  // Después: cuenta real, sin datos ficticios y con la configuración y los módulos intactos
  await expect(page.getByText(/Estado:\s*Activo/)).toBeVisible();
  await expect(page.getByText(new RegExp(`Plan: ${s.planName} `))).toBeVisible();
  await expect(page.getByText(/0 menores y 0 apoderados/)).toBeVisible();
  await expect(page.getByTestId("config-counts")).toHaveText(`${DEMO_RATES.length} tarifas, ${DEMO_PACKAGES.length} paquetes de cuponera, 0 espacios`);
  expect(await page.getByRole("heading", { name: "Usuarios" }).locator("..").locator("p").count()).toBe(1);   // solo el propietario
  await expect(panel(page).getByLabel("Plantilla")).toHaveValue(modulesTemplate);
  await expect(page.getByRole("region", { name: "Convertir en cuenta real" })).toHaveCount(0);
  void DEMO_SPACES;
});

test("(d)(e) lista de clientes con estado, plan, vencimiento y uso; filtros y buscador; suspender, reactivar y exportar", async ({ page }) => {
  const s = S();
  await loginSA(page);
  const arbol = `${s.tag} Árbol Lista`;
  const { tenantId } = await createClientViaWizard(page, { name: arbol, ownerEmail: `${s.tag}-lista@example.test`, planName: s.planName, ruc: "20131312955" });

  await page.goto(`/superadmin/clients?q=${encodeURIComponent(s.tag)}`);
  const rows = page.getByTestId("client-row");
  const mine = rows.filter({ hasText: arbol });
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText("Prueba");                                  // plan de pago sin cobros: periodo de prueba
  await expect(mine).toContainText(s.planName);
  await expect(mine).toContainText("RUC 20131312955");
  await expect(mine).toContainText(/1\/10 usuarios/);                          // uso
  await expect(mine).toContainText(/0 menores · 0 ventas este mes/);
  expect(await mine.locator("td").nth(3).textContent()).toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);   // vencimiento
  // Buscador: sin tildes ni mayúsculas, por razón social/RUC/propietario
  await page.getByLabel("Buscar cliente").fill("ARBOL lista");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(rows).toHaveCount(1);
  await page.getByLabel("Buscar cliente").fill("20131312955");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(rows.filter({ hasText: arbol })).toHaveCount(1);
  await page.getByLabel("Buscar cliente").fill("zzz-no-existe");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByText("Ningún cliente coincide")).toBeVisible();
  await page.getByRole("link", { name: "Quitar filtros" }).first().click();
  // Filtro por estado con los totales a la vista
  await page.goto(`/superadmin/clients?q=${encodeURIComponent(arbol)}`);
  await expect(page.getByRole("navigation", { name: "Estados" })).toContainText("Prueba 1");
  await page.getByLabel("Estado", { exact: true }).selectOption("SUSPENDED");
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.getByText("Ningún cliente coincide")).toBeVisible();

  // Suspender desde la ficha (con motivo) → «Suspendido» en la lista con botón Reactivar
  await page.goto(`/superadmin/tenants/${tenantId}`);
  await page.getByLabel("Motivo de la suspensión").fill("Falta de pago de prueba");
  await page.getByRole("button", { name: "Suspender acceso" }).click();
  await expect(page.getByText(/Establecimiento suspendido/)).toBeVisible();
  await page.goto(`/superadmin/clients?q=${encodeURIComponent(arbol)}&state=SUSPENDED`);
  const susp = page.getByTestId("client-row").filter({ hasText: arbol });
  await expect(susp).toContainText("Suspendido");
  await susp.getByRole("button", { name: "Reactivar" }).click();
  await expect(page.getByText(/Establecimiento reactivado/)).toBeVisible();
  await page.goto(`/superadmin/clients?q=${encodeURIComponent(arbol)}`);
  await expect(page.getByTestId("client-row").filter({ hasText: arbol })).toContainText("Prueba");

  // Exportar: motivo obligatorio, descarga un JSON sin credenciales
  await page.goto(`/superadmin/tenants/${tenantId}`);
  const exp = page.getByRole("region", { name: "Exportar datos del cliente" });
  await exp.getByLabel("Motivo (queda registrado)").fill("Solicitud del titular para portabilidad");
  const [download] = await Promise.all([page.waitForEvent("download"), exp.getByRole("button", { name: "Descargar datos (JSON)" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^datos-.*\.json$/);
  const body = readFileSync(await download.path()!, "utf8");
  const doc = JSON.parse(body);
  expect(doc.format).toBe("peques-export-v1");
  expect(doc.establecimiento.nombre).toBe(arbol);
  expect(doc.motivo).toBe("Solicitud del titular para portabilidad");
  for (const secret of ["passwordHash", "codeHash", "$2b$", "accessToken", "tokenEnc"]) expect(body, secret).not.toContain(secret);
  expect(doc.usuarios[0]).toMatchObject({ email: `${s.tag}-lista@example.test`, role: "OWNER" });
});
