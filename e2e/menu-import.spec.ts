import { expect, test, type Page } from "@playwright/test";
import * as XLSX from "xlsx";
import type { Seed } from "./support/db";

// V2-19: importación masiva de la carta por Excel/CSV y por foto (IA), en VISTA TABLET (iPad vertical), con el dueño del establecimiento «Automatizaciones»
// (todos los módulos salvo SUNAT, sin otras cartas) y recepción (sin permiso de carta). La lectura por foto no se ejercita contra la IA real
// (el servidor de pruebas no lleva clave): se comprueba el aviso claro y la accesibilidad del selector/cámara; la interpretación de la respuesta
// se prueba en las pruebas unitarias con un doble.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true });

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
// "" si la página no se desborda; si no, los elementos que sobresalen y no quedan recortados por un contenedor con scroll propio
const noOverflow = (page: Page) => page.evaluate(() => {
  const w = window.innerWidth;
  if (document.documentElement.scrollWidth <= w + 1) return "";
  const bad = [document.documentElement, ...document.querySelectorAll("body *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).slice(0, 8).map((e) => `${e.tagName}.${String(e.className).slice(0, 50)} sw${e.scrollWidth}/cw${e.clientWidth} ox:${getComputedStyle(e).overflowX} x${window.scrollX}`);
  return `${bad.join(" | ")}`;
});
const xlsx = (rows: unknown[][]) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Hoja1"); return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer); };
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

test("la plantilla se descarga (Excel y CSV) y recepción no puede importar", async ({ page }) => {
  await login(page, S().auto);
  const x = await page.request.get("/menu/import/plantilla");
  expect(x.status()).toBe(200); expect(x.headers()["content-type"]).toContain("spreadsheetml");
  const wb = XLSX.read(await x.body(), { type: "buffer" });
  expect(XLSX.utils.sheet_to_json<string[]>(wb.Sheets[wb.SheetNames[0]!]!, { header: 1 })[0]).toEqual(["Nombre", "Categoría", "Precio", "Descripción", "Disponible"]);
  const c = await page.request.get("/menu/import/plantilla?f=csv");
  expect(c.status()).toBe(200); expect(await c.text()).toContain("Nombre,Categoría,Precio,Descripción,Disponible");
  await page.context().clearCookies();
  expect((await page.request.get("/menu/import/plantilla")).status()).toBe(403);       // sin sesión
  await login(page, S().evRecep);
  expect((await page.request.get("/menu/import/plantilla")).status()).toBe(403);       // recepción: sin menu:manage
  const r = await page.goto("/menu/import");
  expect(r?.status()).toBe(403);
});

test("Excel propio: columnas distintas, vista previa con errores, corregir en la tabla y guardar sin duplicar", async ({ page }) => {
  const t = S().tag.slice(-6);
  await login(page, S().auto);
  await page.goto("/menu");
  await page.getByTestId("menu-import-link").click();
  await expect(page).toHaveURL(/\/menu\/import$/);
  expect(await noOverflow(page)).toBe("");
  // el selector de archivos acepta Excel/CSV (iPad/Safari muestra el selector de Archivos)
  await expect(page.getByTestId("sheet-input")).toHaveAttribute("accept", /\.xlsx.*\.xls.*\.csv/);
  await page.getByTestId("sheet-input").setInputFiles({ name: "mi-carta.xlsx", mimeType: XLSX_MIME, buffer: xlsx([
    ["PLATO", "Precio (S/)", "Sección", "Notas"],
    ["BEBIDAS", "", "", ""],
    [`Chicha ${t}`, "S/ 5", "", "Vaso de 12 oz"],
    [`Limonada ${t}`, "6,50", "", ""],
    [`Café ${t}`, "gratis", "Calientes", ""],            // precio inválido
    [`CAFE ${t}`, 7, "Calientes", ""],                    // duplicado del anterior (sin tildes ni mayúsculas)
    ["", 3, "Calientes", ""],                             // sin nombre
  ]) });
  await expect(page.getByTestId("mapping")).toBeVisible();
  await expect(page.getByTestId("map-name")).toHaveValue("0"); await expect(page.getByTestId("map-price")).toHaveValue("1"); await expect(page.getByTestId("map-category")).toHaveValue("2"); await expect(page.getByTestId("map-description")).toHaveValue("3");
  await expect(page.getByTestId("import-row")).toHaveCount(5);
  await expect(page.getByTestId("count-new")).toHaveText("2 nuevos");
  await expect(page.getByTestId("count-blocked")).toHaveText("3 con errores");
  await expect(page.getByTestId("import-save")).toBeDisabled();
  const msgs = page.getByTestId("row-messages");
  await expect(msgs.filter({ hasText: "Precio inválido" })).toBeVisible();
  await expect(msgs.filter({ hasText: `Duplicado: «CAFE ${t}» ya está en la fila 3` })).toBeVisible();
  // «Solo filas con problemas»
  await page.getByLabel("Solo filas con problemas").check();
  await expect(page.getByTestId("import-row")).toHaveCount(3);
  await page.getByLabel("Solo filas con problemas").uncheck();
  // corregir en la tabla: precio, nombre repetido y borrar la fila sin nombre
  await page.getByLabel("Precio, fila 3").fill("6.00");
  await page.getByLabel("Nombre, fila 4").fill(`Café doble ${t}`);
  await page.getByRole("button", { name: "Borrar fila 5" }).click();
  await expect(page.getByTestId("count-blocked")).toHaveCount(0);
  await expect(page.getByTestId("count-new")).toHaveText("4 nuevos");
  expect(await noOverflow(page)).toBe("");
  await page.getByTestId("import-save").click();
  await expect(page.getByTestId("import-result")).toContainText("4 productos nuevos, 0 actualizados");
  await expect(page.getByTestId("import-result")).toContainText("2 categorías nuevas");
  // en la carta aparecen, publicados, y con su categoría
  await page.goto("/menu");
  for (const n of [`Chicha ${t}`, `Limonada ${t}`, `Café ${t}`, `Café doble ${t}`]) await expect(page.getByTestId("menu-product-row").filter({ hasText: n }).first()).toBeVisible();
  // importar otra vez el mismo archivo: no duplica, actualiza
  await page.goto("/menu/import");
  await page.getByTestId("sheet-input").setInputFiles({ name: "otra.csv", mimeType: "text/csv", buffer: Buffer.from(`Nombre;Precio\n${`Chicha ${t}`};5,50\n${`Limonada ${t}`};6,50\n`, "utf8") });
  await expect(page.getByTestId("count-update")).toHaveText("2 actualizan");
  await expect(page.getByTestId("row-messages").first()).toContainText("Ya existe: se actualizará");
  await page.getByTestId("import-save").click();
  await expect(page.getByTestId("import-result")).toContainText("0 productos nuevos, 1 actualizados, 1 sin cambios");
  await page.goto("/products");
  await expect(page.getByTestId("product-row").filter({ hasText: `Chicha ${t}` })).toHaveCount(1);
});

test("Reemplazar carta completa: doble confirmación, lista de lo que se retira y nada se borra", async ({ page }) => {
  const t = S().tag.slice(-6);
  await login(page, S().auto);
  await page.goto("/menu/import");
  await page.getByTestId("sheet-input").setInputFiles({ name: "nueva.csv", mimeType: "text/csv", buffer: Buffer.from(`Nombre,Categoría,Precio\nSopa ${t},Entradas,9\nChicha ${t},Bebidas,5.75\n`, "utf8") });
  await expect(page.getByTestId("import-row")).toHaveCount(2);
  await page.getByTestId("mode-replace").check();
  const box = page.getByTestId("replace-confirm");
  await expect(box).toBeVisible();
  await expect(page.getByTestId("retire-count")).toHaveText("3");                    // Limonada, Café y Café doble quedan fuera de la lista
  await expect(box).toContainText(`Limonada ${t}`);
  await expect(page.getByTestId("import-save")).toBeDisabled();                       // falta la casilla y la palabra
  await page.getByTestId("replace-ack").check();
  await page.getByTestId("replace-word").fill("reemplazo");
  await expect(page.getByTestId("import-save")).toBeDisabled();
  await page.getByTestId("replace-word").fill("reemplazar");
  await expect(page.getByTestId("import-save")).toBeEnabled();
  let asked = "";
  page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });             // segunda confirmación: cancelar no guarda
  await page.getByTestId("import-save").click();
  await expect.poll(() => asked).toContain("se retirarán 3 platos");
  await expect(page.getByTestId("import-result")).toHaveCount(0);
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("import-save").click();
  await expect(page.getByTestId("import-result")).toContainText("1 productos nuevos, 1 actualizados");
  await expect(page.getByTestId("import-result")).toContainText("3 platos retirados");
  await page.goto("/menu");
  await expect(page.getByTestId("menu-product-row").filter({ hasText: `Sopa ${t}` }).first()).toBeVisible();
  await expect(page.getByTestId("menu-product-row").filter({ hasText: `Limonada ${t}` })).toHaveCount(0);   // fuera de la carta…
  await page.goto("/products?all=1");                                                                         // …pero NO borrada: sigue en Inventario, desactivada
  await expect(page.getByTestId("product-row").filter({ hasText: `Limonada ${t}` })).toHaveCount(1);
});

test("archivos no válidos dan mensajes claros; la foto sin IA configurada avisa y ofrece cámara y galería", async ({ page }) => {
  await login(page, S().auto);
  await page.goto("/menu/import");
  await page.getByTestId("sheet-input").setInputFiles({ name: "foto.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]) });
  await expect(page.getByTestId("import-error")).toContainText("no es un Excel válido");
  await page.getByTestId("sheet-input").setInputFiles({ name: "vacio.csv", mimeType: "text/csv", buffer: Buffer.from("Nombre,Precio\n", "utf8") });
  await expect(page.getByTestId("import-error")).toContainText("al menos una fila de datos");
  await page.getByTestId("import-tab-photo").click();
  await expect(page.getByTestId("ai-disabled")).toContainText("usa la importación por Excel");
  expect(await noOverflow(page)).toBe("");
});
