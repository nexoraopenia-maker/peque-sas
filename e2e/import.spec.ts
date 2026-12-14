import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// Fase 6c: importación de familias desde CSV: vista previa con errores, confirmar, historial y deshacer; permisos.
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
const file = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });
const CSV = [
  "apoderado,dni,telefono,correo,menor,fecha_nacimiento,alergias",
  "Carmen Importada,41222333,987000321,carmen@example.com,Mateo Importado,2020-04-10,Nueces",
  "Carmen Importada,41222333,987000321,carmen@example.com,Lucía Importada,12/09/2018,",
  "Pedro Importado,123,,,Sin DNI válido,2019-01-01,",
  ",,,,Sin apoderado,,",
].join("\n");

test("subir un archivo muestra la vista previa con los errores por fila SIN crear nada; descartar no deja rastro", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/families/import");
  await expect(page.getByTestId("import-migration-warning")).toHaveCount(0);
  await expect(page.getByTestId("template-link")).toHaveAttribute("href", /^data:text\/csv/);
  await page.locator('input[type="file"]').setInputFiles(file("familias.csv", CSV));
  await page.getByRole("button", { name: "Revisar archivo" }).click();
  const pv = page.getByTestId("import-preview");
  await expect(pv).toBeVisible();
  await expect(pv.getByTestId("pv-total")).toHaveText("4"); await expect(pv.getByTestId("pv-valid")).toHaveText("2"); await expect(pv.getByTestId("pv-errors")).toHaveText("2");
  await expect(pv.getByTestId("pv-children")).toHaveText("2"); await expect(pv.getByTestId("pv-guardians")).toHaveText("1");
  const errs = pv.getByTestId("import-errors");
  await expect(errs).toContainText("dni: 8 dígitos"); await expect(errs).toContainText("apoderado: de 2 a 120 caracteres");
  await expect(pv.getByTestId("import-sample")).toContainText("Mateo Importado");
  // nada se creó todavía
  await page.goto("/families?q=Importad");
  await expect(page.getByText("Mateo Importado")).toHaveCount(0);
  // descartar
  await page.goto("/families/import");
  await page.getByTestId("batch-list").getByRole("link", { name: "Abrir" }).first().click();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(page.getByText("Vista previa descartada. No se creó nada.")).toBeVisible();
});

test("archivos inválidos se rechazan con un mensaje claro", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/families/import");
  await page.locator('input[type="file"]').setInputFiles(file("x.xlsx", "x"));
  await page.getByRole("button", { name: "Revisar archivo" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "debe ser .csv" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(file("sin-menor.csv", "apoderado,dni\nAna,12345678"));
  await page.getByRole("button", { name: "Revisar archivo" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Faltan columnas obligatorias" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(file("comillas.csv", 'apoderado,menor\n"abierta,Beto'));
  await page.getByRole("button", { name: "Revisar archivo" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "comillas sin cerrar" })).toBeVisible();
});

test("confirmar crea las familias (con confirmación previa), quedan en Familias y en el historial; deshacer las elimina", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/families/import");
  await page.locator('input[type="file"]').setInputFiles(file("familias.csv", CSV));
  await page.getByRole("button", { name: "Revisar archivo" }).click();
  page.once("dialog", (d) => { expect(d.message()).toContain("Se crearán 2 menores y 1 apoderados"); void d.accept(); });
  await page.getByRole("button", { name: "Confirmar importación" }).click();
  await expect(page.getByText(/Importación aplicada: 2 menores y 1 apoderados nuevos/)).toBeVisible();
  await expect(page.getByTestId("batch-APPLIED")).toContainText("familias.csv");
  await page.goto("/families?q=Importad");
  await expect(page.getByText("Mateo Importado")).toBeVisible(); await expect(page.getByText("Lucía Importada")).toBeVisible();
  await expect(page.getByText("Pedro Importado")).toHaveCount(0);                         // la fila con error no se importó
  // volver a subir el mismo archivo: no duplica (todo existente se omite)
  await page.goto("/families/import");
  await page.locator('input[type="file"]').setInputFiles(file("familias.csv", CSV));
  await page.getByRole("button", { name: "Revisar archivo" }).click();
  await expect(page.getByTestId("pv-children")).toHaveText("0"); await expect(page.getByTestId("pv-linked")).toHaveText("0"); await expect(page.getByTestId("pv-skipped")).toHaveText("2");   // todo ya existe: no se vincula ni se crea nada
  await expect(page.getByRole("button", { name: "Confirmar importación" })).toBeDisabled();
  await page.getByRole("button", { name: "Descartar" }).click();
  // deshacer
  page.once("dialog", (d) => { expect(d.message()).toContain("Se eliminarán"); void d.accept(); });
  await page.getByTestId("batch-APPLIED").getByRole("button", { name: "Deshacer importación" }).click();
  await expect(page.getByText(/Importación deshecha: se eliminaron 2 menores y 1 apoderados/)).toBeVisible();
  await expect(page.getByTestId("batch-UNDONE")).toBeVisible();
  await page.goto("/families?q=Importad");
  await expect(page.getByText("Mateo Importado")).toHaveCount(0);
});

test("permisos y alcance: el docente no puede importar (403) y la importación es del establecimiento", async ({ page }) => {
  await login(page, S().teacher);
  expect((await page.goto("/families/import"))?.status()).toBe(403);
  await page.goto("/families");
  await expect(page.getByRole("link", { name: "Importar familias (CSV)" })).toHaveCount(0);
  await page.context().clearCookies();
  await login(page, S().lud);                                                              // otro establecimiento: su historial está vacío
  await page.goto("/families/import");
  await expect(page.getByTestId("no-batches")).toBeVisible();
});
