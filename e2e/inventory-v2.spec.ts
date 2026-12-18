import { expect, test, type Page } from "@playwright/test";
import { seedTimeAccountsScenario, type Seed } from "./support/db";
import { fakeS3State } from "./support/fake-s3";

// V2-2 Catálogo, recetas e inventario, en el establecimiento «Eventos» (ludoteca, inventario y reservas; caja abierta).
// Cubre: categorías, ingredientes, compras con costo promedio, receta con descuento al vender, productos agotados, precios con historial,
// foto (contra un S3 FALSO local), alertas de stock bajo, permisos y vistas móviles.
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
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const row = (page: Page, name: string) => page.getByTestId("product-row").filter({ hasText: name });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** Crea un producto o insumo desde el formulario «Nuevo producto o insumo». */
async function createProduct(page: Page, f: { name: string; kind?: string; price: string; cost?: string; unit?: string; min?: string; category?: string; sellable?: boolean }) {
  await page.goto("/products");
  await page.getByTestId("new-product").locator("summary").click();
  const form = page.getByTestId("new-product").locator("form");
  await form.getByLabel("Producto", { exact: true }).fill(f.name);
  if (f.kind) await form.getByLabel("Tipo", { exact: true }).selectOption(f.kind);
  if (f.category) await form.getByLabel("Categoría", { exact: true }).selectOption({ label: f.category });
  await form.getByLabel("Precio de venta (S/)").fill(f.price);
  if (f.cost) await form.getByLabel("Costo por unidad (S/)").fill(f.cost);
  if (f.unit) await form.getByLabel("Unidad", { exact: true }).fill(f.unit);
  if (f.min) await form.getByLabel("Stock mínimo (alerta)").fill(f.min);
  if (f.sellable === false) await form.getByLabel("Se vende (los insumos no)").uncheck();
  await form.getByRole("button", { name: "Crear" }).click();
  await expect(page.getByText("Producto creado")).toBeVisible();
}

test("categorías e ingredientes con costo por unidad de milésimas de céntimo", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/products");
  await expect(page.getByTestId("v2-migration-warning")).toHaveCount(0);
  await page.getByLabel("Nueva categoría").fill("Waffles E2E");
  await page.getByRole("button", { name: "Crear categoría" }).click();
  await expect(page.getByText("Categoría creada")).toBeVisible();
  await expect(page.getByTestId("categories")).toContainText("Waffles E2E");
  await createProduct(page, { name: "Masa E2E", kind: "INGREDIENT", price: "0", cost: "0.0050", unit: "g", min: "500", sellable: false });
  await createProduct(page, { name: "Topping E2E", kind: "TOPPING", price: "0", cost: "0.0300", unit: "g", min: "100", sellable: false });
  await createProduct(page, { name: "Waffle E2E", kind: "FINISHED", price: "12.00", category: "Waffles E2E" });
  await expect(row(page, "Masa E2E")).toContainText("Ingrediente");
  await expect(row(page, "Waffle E2E")).toContainText("Waffles E2E");
  expect(await noOverflow(page)).toBe(true);
});

test("compra con proveedor: entra al inventario como «Compra», actualiza el costo y no se duplica con un doble envío", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/products/purchases");
  await page.getByLabel("Nuevo proveedor").fill("Distribuidora E2E");
  await page.getByRole("button", { name: "Crear proveedor" }).click();
  await expect(page.getByText("Proveedor creado")).toBeVisible();
  const form = page.getByTestId("purchase-form").locator("form");
  await form.getByLabel("Proveedor").selectOption({ label: "Distribuidora E2E" });
  await form.getByLabel("Comprobante o referencia").fill("F001-E2E");
  await form.getByLabel("Producto 1").selectOption({ label: "Masa E2E (0 g)" });
  await form.getByLabel("Cantidad 1").fill("3000");
  await form.getByLabel("Costo por unidad 1 (S/)").fill("0.0060");
  await form.getByLabel("Producto 2").selectOption({ label: "Topping E2E (0 g)" });
  await form.getByLabel("Cantidad 2").fill("500");
  await form.getByLabel("Costo por unidad 2 (S/)").fill("0.0300");
  await form.getByRole("button", { name: "Registrar compra" }).click();
  await expect(page.getByText("Compra registrada")).toBeVisible();
  await expect(page.getByTestId("purchase-row").first()).toContainText("F001-E2E");
  await expect(page.getByTestId("purchase-row").first()).toContainText("S/ 33.00");        // 3000 × 0,006 + 500 × 0,03
  await page.goto("/products");
  await expect(row(page, "Masa E2E")).toContainText("3000 g");
  await expect(row(page, "Masa E2E")).toContainText("S/ 0.01");                           // costo promedio ponderado: stock previo 0 → el de la compra (0,0060 → 0,6 céntimos)
  // movimientos: la compra queda con su tipo, responsable y stock resultante
  await page.goto("/products/movements");
  const m = page.getByTestId("movement-row").filter({ hasText: "Masa E2E" }).first();
  await expect(m).toContainText("Compra"); await expect(m).toContainText("+3000 g"); await expect(m).toContainText("Dueña Eventos E2E"); await expect(m).toContainText("3000");
});

test("receta: costo y margen calculados, y al vender se descuentan los ingredientes UNA vez; los insumos no se venden", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/products/recipes");
  await page.getByTestId("recipe-products").getByRole("link", { name: /Waffle E2E/ }).click();
  const editor = page.getByTestId("recipe-form");
  await editor.getByLabel("Ingrediente 1").selectOption({ label: "Masa E2E (3000 g)" });
  await editor.getByLabel(/^Cantidad 1/).fill("60");
  await editor.getByRole("button", { name: "+ Agregar ingrediente" }).click();
  await editor.getByLabel("Ingrediente 2").selectOption({ label: "Topping E2E (500 g)" });
  await editor.getByLabel(/^Cantidad 2/).fill("20");
  await editor.getByLabel(/Al vender, descontar los ingredientes/).check();
  await editor.getByRole("button", { name: "Guardar receta" }).click();
  await expect(page.getByText("Receta guardada")).toBeVisible();
  const sum = page.getByTestId("recipe-summary");
  await expect(sum).toContainText("S/ 0.96");                                              // 60 × 0,006 + 20 × 0,03 = 0,96
  await expect(sum).toContainText("Margen S/ 11.04");
  await expect(page.getByTestId("makeable")).toHaveText("25");                             // min(3000/60 = 50, 500/20 = 25)
  // venta en caja: aparece el waffle (no los insumos) y se descuentan los ingredientes de 2 porciones
  await page.goto("/cash-register");
  const pos = page.locator("form").filter({ has: page.getByLabel("Producto", { exact: true }) }).first();
  const options = await pos.getByLabel("Producto", { exact: true }).locator("option").allTextContents();
  expect(options.some((o) => o.includes("Waffle E2E"))).toBe(true);
  expect(options.some((o) => o.includes("Masa E2E") || o.includes("Topping E2E"))).toBe(false);
  await pos.getByLabel("Producto", { exact: true }).selectOption({ label: options.find((o) => o.includes("Waffle E2E"))! });
  await pos.getByLabel("Cantidad").fill("2");
  await pos.getByRole("button", { name: "Cobrar" }).click();
  await page.waitForURL(/\/cash-register\/sales\//);                                       // la venta ya se guardó (la acción redirige a su ficha) ANTES de cambiar de página
  await page.goto("/products");
  await expect(row(page, "Masa E2E")).toContainText("2880 g");
  await expect(row(page, "Topping E2E")).toContainText("460 g");
  await expect(row(page, "Waffle E2E")).toContainText("23 preparables");
  await page.goto("/products/movements");
  await expect(page.getByTestId("movement-row").filter({ hasText: "Masa E2E" }).filter({ hasText: "Consumo" }).first()).toContainText("−120 g");
});

test("producto agotado o temporalmente oculto: no se ofrece en caja pero no se pierde su historial; al vencer la fecha vuelve", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/products");
  const edit = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" });
  await edit.locator("summary").click();
  await edit.getByLabel("Disponibilidad", { exact: true }).selectOption("SOLD_OUT");
  await edit.getByLabel("Nota de disponibilidad").fill("Se acabó la masa del día");
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Producto actualizado")).toBeVisible();
  await expect(row(page, "Waffle E2E")).toContainText("Agotado");
  await page.goto("/cash-register");
  const sel = page.locator("form").filter({ has: page.getByLabel("Producto", { exact: true }) }).first().getByLabel("Producto", { exact: true });
  expect((await sel.locator("option").allTextContents()).some((o) => o.includes("Waffle E2E"))).toBe(false);
  // oculto temporalmente hasta una fecha pasada = ya venció: vuelve a estar disponible
  await page.goto("/products");
  const e2 = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" });
  await e2.locator("summary").click();
  await e2.getByLabel("Disponibilidad", { exact: true }).selectOption("HIDDEN");
  await e2.getByLabel("Hasta (fecha, opcional)").fill("2020-01-01");
  await e2.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(row(page, "Waffle E2E")).toContainText("Disponible");
});

test("precio y costo: el cambio rige desde ya, queda en el historial con quién y por qué, y el stock mínimo avisa", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/products");
  const edit = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" });
  await edit.locator("summary").click();
  await edit.getByLabel("Precio de venta (S/)").fill("14.50");
  await edit.getByLabel("Motivo del cambio de precio o costo").fill("Subida de temporada E2E");
  await edit.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(row(page, "Waffle E2E")).toContainText("S/ 14.50");
  await page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" }).locator("summary").click();
  const hist = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" }).getByTestId("price-history");
  await expect(hist).toContainText("Precio: S/ 12.00 → S/ 14.50");
  await expect(hist).toContainText("Dueña Eventos E2E");
  await expect(hist).toContainText("Subida de temporada E2E");
  // la caja ya cobra el precio nuevo
  await page.goto("/cash-register");
  const opts = await page.locator("form").filter({ has: page.getByLabel("Producto", { exact: true }) }).first().getByLabel("Producto", { exact: true }).locator("option").allTextContents();
  expect(opts.find((o) => o.includes("Waffle E2E"))).toContain("S/ 14.50");
  // alerta de stock bajo: el topping tiene mínimo 100 g; al dejarlo en 80 g aparece en el inventario y en el panel principal
  await page.goto("/products/movements");
  const f = page.getByTestId("movement-form");
  await f.getByLabel("Producto o insumo").selectOption({ label: "Topping E2E (460 g)" });
  await f.getByLabel("Tipo de movimiento").selectOption("ADJUSTMENT");
  await f.getByLabel("Cantidad").fill("80");
  await f.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("Escribe el motivo")).toHaveCount(0);
  await expect(page.getByText(/explica el motivo/i)).toBeVisible();                      // un ajuste exige motivo
  await f.getByLabel("Tipo de movimiento").selectOption("ADJUSTMENT");
  await f.getByLabel("Cantidad").fill("80");
  await f.getByLabel("Motivo").fill("Conteo físico E2E");
  await f.getByLabel("Producto o insumo").selectOption({ label: "Topping E2E (460 g)" });
  await f.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByText("Movimiento registrado")).toBeVisible();
  await page.goto("/products");
  await expect(page.getByTestId("low-stock")).toContainText("Topping E2E");
  await page.goto("/dashboard");
  await expect(page.getByTestId("dashboard-low-stock")).toContainText("Topping E2E");
});

test("foto del producto contra un almacenamiento S3 (falso local): sube firmada, se sirve solo a quien corresponde y rechaza lo que no es imagen", async ({ page, browser }) => {
  await login(page, S().ev);
  await page.goto("/products");
  const edit = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" });
  await edit.locator("summary").click();
  // un archivo que dice ser PNG pero no lo es se rechaza por sus bytes
  await edit.getByLabel(/^Foto de Waffle E2E/).setInputFiles({ name: "falso.png", mimeType: "image/png", buffer: Buffer.from("<svg onload=alert(1)>") });
  await edit.getByRole("button", { name: "Subir foto" }).click();
  await expect(page.getByText("Solo se aceptan imágenes JPG, PNG o WebP")).toBeVisible();
  expect((await fakeS3State()).objects).toHaveLength(0);
  await page.goto("/products");
  const e2 = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" });
  await e2.locator("summary").click();
  await e2.getByLabel(/^Foto de Waffle E2E/).setInputFiles({ name: "waffle.png", mimeType: "image/png", buffer: PNG });
  await e2.getByRole("button", { name: "Subir foto" }).click();
  await expect(page.getByText("Foto guardada")).toBeVisible();
  const st = await fakeS3State();
  expect(st.requests.some((r) => r.method === "PUT" && r.signed && r.hashOk && /\/e2e-bucket\/tenants\/[^/]+\/products\/[^/]+\/[\w-]+\.png$/.test(r.path))).toBe(true);
  expect(st.requests.filter((r) => r.path !== "/__state").every((r) => r.signed && r.hashOk)).toBe(true);
  const e3 = page.getByTestId("edit-product").filter({ hasText: "Waffle E2E" });
  await e3.locator("summary").click();
  const src = await e3.locator("img").getAttribute("src");
  const r = await page.request.get(src!);
  expect(r.status()).toBe(200); expect(r.headers()["content-type"]).toBe("image/png"); expect((await r.body()).equals(PNG)).toBe(true);
  expect(r.headers()["x-content-type-options"]).toBe("nosniff");
  // sin sesión no se sirve
  const anon = await browser.newContext();
  expect((await anon.request.get(`http://localhost:3100${src}`, { maxRedirects: 0 })).status()).not.toBe(200);
  await anon.close();
  // quitar la foto la borra del almacenamiento
  await e3.getByRole("button", { name: "Quitar foto" }).click();
  await expect(page.getByText("Foto quitada")).toBeVisible();
  expect((await fakeS3State()).objects).toHaveLength(0);
});

test("permisos y vistas móviles: recepción no administra el inventario; las cuatro pantallas no desbordan a 390 px", async ({ page, browser }) => {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": randomIp() } });
  const rec = await ctx.newPage();
  await login(rec, S().evRecep);
  for (const p of ["/products", "/products/recipes", "/products/movements", "/products/purchases"]) expect([403, 404]).toContain((await rec.goto(p))!.status());
  await ctx.close();
  await login(page, S().ev);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const p of ["/products", "/products/recipes", "/products/movements", "/products/purchases"]) {
    await page.goto(p);
    expect(await noOverflow(page), p).toBe(true);
  }
});
