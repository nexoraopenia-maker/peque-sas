import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedPickupScenario, type Seed } from "./support/db";

// Fase 6a: control de retiro (verificación del documento, retiro denegado, bitácora, vigencia, quién puede recoger) e incidencias unificadas.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedPickupScenario(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
/** Elige a una persona por su nombre dentro de «¿Quién retira?» (el valor interno cambia en cada siembra). */
async function pick(form: Locator, name: string) {
  const value = await form.locator('select[name="pickup"] option', { hasText: name }).first().getAttribute("value");
  await form.locator('select[name="pickup"]').selectOption(value!);
}
const alertText = (page: Page) => page.getByRole("alert");

test("ludoteca: a una persona autorizada con DNI se le exige el documento; un DNI que no coincide se deniega y queda en la bitácora", async ({ page }) => {
  await login(page, S().autoAdmin);
  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Luis Retiro" });
  const form = card.locator("form").filter({ has: page.getByRole("button", { name: "Cobrar y dar salida" }) });
  await pick(form, "Tía Rosa");
  // sin dígitos: no se entrega
  await form.getByRole("button", { name: "Cobrar y dar salida" }).click();
  await expect(alertText(page).filter({ hasText: "teclea los últimos dígitos" })).toBeVisible();
  await expect(card).toBeVisible();                                                           // sigue dentro
  // dígitos equivocados: se deniega y se registra
  await pick(card.locator("form").filter({ has: page.getByRole("button", { name: "Cobrar y dar salida" }) }), "Tía Rosa");
  await card.getByLabel(/DNI de quien retira/).fill("999");
  await card.getByRole("button", { name: "Cobrar y dar salida" }).click();
  await expect(alertText(page).filter({ hasText: "no coinciden" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Luis Retiro" })).toBeVisible();   // el menor NO salió
  await page.goto("/incidents");
  const log = page.getByTestId("pickup-log");
  const denied = log.getByRole("row").filter({ hasText: "Luis Retiro" }).filter({ hasText: "Denegado" });
  await expect(denied).toHaveCount(1);
  await expect(denied).toContainText("Tía Rosa"); await expect(denied).toContainText("El DNI no coincide con el registrado");
  await expect(page.content()).resolves.not.toContain("999");                                  // los dígitos tecleados no se guardan
});

test("familias: cambiar quién puede recoger y la vigencia de una persona autorizada, y el cambio llega a la pantalla de salida", async ({ page }) => {
  await login(page, S().autoAdmin);
  await page.goto("/families?q=Luis%20Retiro");
  const pedro = page.locator('[data-testid^="guardian-pickup-"]', { hasText: "Pedro Soto Retiro" });
  await expect(pedro).toContainText("no puede recoger");
  await pedro.getByRole("button", { name: "Permitir recoger" }).click();
  await expect(page.getByText("El apoderado puede recoger al menor.")).toBeVisible();
  await expect(page.locator('[data-testid^="guardian-pickup-"]', { hasText: "Pedro Soto Retiro" })).toContainText("puede recoger");
  await page.locator('[data-testid^="guardian-pickup-"]', { hasText: "Pedro Soto Retiro" }).getByRole("button", { name: "Quitar permiso de recoger" }).click();
  await expect(page.locator('[data-testid^="guardian-pickup-"]', { hasText: "Pedro Soto Retiro" })).toContainText("no puede recoger");
  // vigencia: una fecha pasada deja a Tía Rosa fuera de la lista de salida
  const tia = () => page.locator('[data-testid^="authorized-"]', { hasText: "Tía Rosa" });
  await tia().getByLabel("Vigente hasta").fill("2020-01-01");
  await tia().getByRole("button", { name: "Guardar" }).click();
  await expect(tia()).toContainText("venció el 2020-01-01: no puede recoger");
  await page.goto("/daycare");                                                                  // (Luis no está en guardería; la lista de ludoteca es la que importa)
  await page.goto("/playground/live");
  const luis = page.getByRole("listitem").filter({ hasText: "Luis Retiro" });
  await expect(luis.locator('select[name="pickup"] option', { hasText: "Tía Rosa" })).toHaveCount(0);
  await expect(luis.locator('select[name="pickup"] option', { hasText: "María Pérez Retiro" })).toHaveCount(1);
  // quitar la vigencia la devuelve
  await page.goto("/families?q=Luis%20Retiro");
  await tia().getByLabel("Vigente hasta").fill("");
  await tia().getByRole("button", { name: "Guardar" }).click();
  await expect(tia()).toContainText("sin vencimiento");
});

test("ludoteca: con los últimos dígitos correctos se entrega, se cobra y la bitácora lo registra como verificado", async ({ page }) => {
  await login(page, S().autoAdmin);
  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Luis Retiro" });
  await pick(card.locator("form").filter({ has: page.getByRole("button", { name: "Cobrar y dar salida" }) }), "Tía Rosa");
  await card.getByLabel(/DNI de quien retira/).fill("8901");
  await card.getByRole("button", { name: "Cobrar y dar salida" }).click();
  await expect(page.getByRole("heading", { name: "Comprobante interno" })).toBeVisible();
  await page.goto("/incidents");
  const row = page.getByTestId("pickup-log").getByRole("row").filter({ hasText: "Luis Retiro" }).filter({ hasText: "Entregado" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Tía Rosa (persona autorizada)"); await expect(row).toContainText("DNI verificado");
  await expect(page.locator("body")).not.toContainText("8901");                   // el texto visible (el HTML incluye nombres de archivos de desarrollo con letras y números al azar)
});

test("«Retiro no autorizado»: el personal registra el intento y el menor sigue en el centro", async ({ page }) => {
  await login(page, S().autoAdmin);
  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Teo Denegado" });
  await card.getByText("Retiro no autorizado").click();
  await card.getByLabel("Quién intentó retirar (opcional)").fill("Carlos Desconocido");
  await card.getByLabel("Qué ocurrió").fill("no figura en la lista");
  await card.getByRole("button", { name: "Registrar retiro denegado" }).click();
  await expect(page.getByText("Retiro denegado registrado")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Teo Denegado" })).toBeVisible();   // sigue dentro
  await page.goto("/incidents");
  const row = page.getByTestId("pickup-log").getByRole("row").filter({ hasText: "Teo Denegado" });
  await expect(row).toContainText("Denegado"); await expect(row).toContainText("Carlos Desconocido (no identificada)"); await expect(row).toContainText("no figura en la lista");
});

test("guardería: sin DNI registrado solo vale la confirmación del documento por el personal", async ({ page }) => {
  await login(page, S().autoAdmin);
  await page.goto("/daycare");
  const row = page.getByRole("listitem").filter({ hasText: "Ana Guardería" });
  await pick(row.locator("form").filter({ has: page.getByRole("button", { name: "Salida" }) }), "Vecina Ana");
  await row.getByRole("button", { name: "Salida" }).click();
  await expect(alertText(page).filter({ hasText: "Verifica el documento" })).toBeVisible();
  await pick(page.getByRole("listitem").filter({ hasText: "Ana Guardería" }).locator("form").filter({ has: page.getByRole("button", { name: "Salida" }) }), "Vecina Ana");
  await page.getByRole("listitem").filter({ hasText: "Ana Guardería" }).getByLabel(/Verifiqué su documento/).check();
  await page.getByRole("listitem").filter({ hasText: "Ana Guardería" }).getByRole("button", { name: "Salida" }).click();
  // esperar a que la salida se guarde (la acción redirige y la ficha ya no ofrece «Salida») ANTES de cambiar de página: si no, con una base remota lenta la navegación cancela la acción en curso
  await expect(page.getByRole("listitem").filter({ hasText: "Ana Guardería" }).getByRole("button", { name: "Salida" })).toHaveCount(0);
  await page.goto("/incidents");
  const log = page.getByTestId("pickup-log").getByRole("row").filter({ hasText: "Ana Guardería" });
  await expect(log).toHaveCount(1);
  await expect(log).toContainText("Entregado"); await expect(log).toContainText("documento verificado por el personal"); await expect(log).toContainText("Guardería");
});

test("incidencias: una sola vista, gravedad, aviso registrado (quién y cuándo), edición con historial y filtros", async ({ page }) => {
  await login(page, S().autoAdmin);
  await page.goto("/incidents");
  const item = page.getByTestId("incident-list").getByRole("listitem").filter({ hasText: "se cayó del tobogán" });
  await expect(item).toContainText("Luis Retiro"); await expect(item).toContainText("Ludoteca"); await expect(item).toContainText("Leve");
  await expect(item).toContainText("Apoderado sin avisar");
  await expect(page.getByText(/«Avisar por WhatsApp» aparece cuando el propietario enciende/)).toBeVisible();   // regla apagada por defecto
  await expect(item.getByRole("button", { name: "Avisar por WhatsApp" })).toHaveCount(0);
  await item.getByRole("button", { name: "Ya avisé al apoderado" }).click();
  await expect(page.getByText("Aviso al apoderado registrado.")).toBeVisible();
  const item2 = () => page.getByTestId("incident-list").getByRole("listitem").filter({ hasText: "se cayó del tobogán" });
  await expect(item2()).toContainText("Apoderado avisado (llamada o en persona)");
  await expect(item2().getByRole("button", { name: "Ya avisé al apoderado" })).toHaveCount(0);
  // edición: la gravedad sube y se conserva la versión anterior
  await item2().getByText("Editar", { exact: true }).click();
  await item2().getByLabel(/Descripción/).fill("se cayó del tobogán y se raspó la rodilla");
  await item2().getByLabel("Gravedad").selectOption("HIGH");
  await item2().getByLabel(/Seguimiento/).fill("llamar al pediatra");
  await item2().getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Incidencia actualizada.")).toBeVisible();
  const edited = page.getByTestId("incident-list").getByRole("listitem").filter({ hasText: "se raspó la rodilla" });
  await expect(edited).toContainText("Grave"); await expect(edited).toContainText("editada 1 vez(es)"); await expect(edited).toContainText("Seguimiento: llamar al pediatra");
  // filtros
  await page.getByRole("navigation", { name: "Filtros" }).getByRole("link", { name: "Grave" }).click();
  await expect(page.getByTestId("incident-list").getByRole("listitem")).toHaveCount(1);
  await page.getByRole("navigation", { name: "Filtros" }).getByRole("link", { name: "Leve" }).click();
  await expect(page.getByTestId("no-incidents")).toBeVisible();
  await page.goto("/incidents?pend=1");
  await expect(page.getByTestId("no-incidents")).toBeVisible();                                 // la única ya tiene aviso
});

test("aislamiento y alcance: otro cliente no ve estas incidencias ni retiros; un cliente solo de ludoteca no ve nada de guardería; el docente puede ver pero no cambiar permisos", async ({ page }) => {
  await login(page, S().teacher);                                                               // establecimiento principal (ludoteca + guardería)
  await page.goto("/incidents");
  await expect(page.getByRole("heading", { name: "Incidencias y retiros" })).toBeVisible();
  const html = await page.content();
  for (const t of ["se cayó del tobogán", "Luis Retiro", "Tía Rosa", "Teo Denegado", "Carlos Desconocido"]) expect(html, t).not.toContain(t);
  await page.goto("/families");
  await expect(page.getByRole("button", { name: /Quitar permiso de recoger|Permitir recoger/ })).toHaveCount(0);
  await page.context().clearCookies();
  await login(page, S().lud);                                                                   // solo ludoteca
  await page.goto("/incidents");
  await expect(page.getByRole("heading", { name: "Incidencias y retiros" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Guardería" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Filtros" }).getByRole("link", { name: "Guardería" })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Navegación principal" }).getByRole("link", { name: "Incidencias y retiros" })).toBeVisible();
});
