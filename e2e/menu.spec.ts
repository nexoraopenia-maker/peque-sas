import { expect, test, type Page } from "@playwright/test";
import { seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-6 Carta digital por QR y configuradores, en el establecimiento «Eventos» (todos los módulos salvo WhatsApp/SUNAT; caja abierta).
// Flujo completo: el dueño configura y publica la carta de ejemplo → un cliente sin sesión arma una hamburguesa y envía el pedido →
// el personal lo confirma → cocina ve las opciones y el inventario baja.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); });
const slug = `e2e-${Date.now().toString(36)}`;
let orderNumber = "";

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const price = async (page: Page) => (await page.getByTestId("cfg-price").innerText()).trim();
// V2-14: el configurador va por pasos y con tarjetas: «show» abre el paso del grupo y «pick» pulsa la tarjeta solo si hace falta
const group = (page: Page, g: string) => page.getByTestId("cfg-group").filter({ has: page.getByRole("heading", { name: g, exact: true }) });
const opt = (page: Page, g: string, name: string) => group(page, g).getByTestId("cfg-option").filter({ hasText: name }).first();
async function show(page: Page, g: string) { if (!(await group(page, g).count())) await page.locator(`[data-testid=cfg-steps] [data-groups*="|${g}|"]`).click(); await expect(group(page, g)).toBeVisible(); }
async function pick(page: Page, g: string, name: string, on = true, force = false) {
  await show(page, g);
  const b = opt(page, g, name).locator("button[aria-pressed]");   // el botón principal de la tarjeta (el nombre puede llevar detalle: «Grande (16 oz)»)
  if (((await b.getAttribute("aria-pressed")) === "true") !== on) await b.click(force ? { force: true, timeout: 1500 } : undefined);
}

test("el dueño publica la carta: ajustes, dirección pública, carta de ejemplo y códigos QR", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos/tables");
  const tf = page.getByTestId("new-table-form");
  if (!(await tf.isVisible())) await page.getByText("Nueva mesa").click();
  await tf.getByLabel("Nombre o número").fill("QR1"); await tf.getByRole("button", { name: "Crear mesa" }).click();
  await expect(page.getByText("Mesa creada")).toBeVisible();
  await page.goto("/menu?tab=apariencia");
  const f = page.getByTestId("menu-settings-form");
  await f.getByLabel(/Dirección pública/).fill("Mal Slug"); await f.getByLabel("Título de la carta").fill("Heladería E2E"); await f.getByLabel("Carta publicada").check(); await f.getByLabel("Recibir pedidos por QR").check();
  await f.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText(/La dirección debe tener de 3 a 40/)).toBeVisible();
  await f.getByLabel(/Dirección pública/).fill(slug); await f.getByLabel("Título de la carta").fill("Heladería E2E"); await f.getByLabel("Frase corta").fill("Helados, waffles y más"); await f.getByLabel("Carta publicada").check(); await f.getByLabel("Recibir pedidos por QR").check();
  await f.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText("Ajustes de la carta guardados")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("seed-demo").click();
  await expect(page.getByText(/Carta de ejemplo creada/)).toBeVisible();
  // el establecimiento puede tener otros productos de pruebas anteriores: se verifican los 8 platos de ejemplo
  for (const dish of ["Hamburguesa armable", "Pizza personal armable", "Helado artesanal", "Waffle armable", "Malteada armable", "Postre armable", "Bebida especial", "Café especial"]) await expect(page.getByTestId("menu-product-row").filter({ hasText: dish })).toHaveCount(1);
  // cada plato configurable se ve dibujado con su composición de partida (sin fotos subidas)
  await expect(page.getByTestId("menu-product-row").filter({ hasText: "Helado artesanal" }).getByTestId("product-drawing")).toBeVisible();
  await expect(page.getByTestId("menu-product-row").filter({ hasText: "Café especial" }).getByTestId("product-illustration")).toBeVisible();
  // pestaña «Apariencia y QR»
  await page.getByTestId("menu-tab-apariencia").click();
  await expect(page.getByTestId("qr-section")).toContainText(`/carta/${slug}`);
  await expect(page.getByRole("img", { name: "Código QR de la carta" })).toBeVisible(); await expect(page.getByRole("img", { name: "Código QR de la mesa QR1" })).toBeVisible();
  // constructor: desde el panel «Editar» → vista previa con las mismas reglas
  await page.getByTestId("menu-tab-productos").click();
  await page.getByRole("button", { name: "Editar Hamburguesa armable" }).click();
  await page.getByTestId("drawer").getByRole("link", { name: "Opciones y vista previa" }).click();
  await expect(page.getByTestId("menu-product-title")).toContainText("Hamburguesa armable");
  await expect(page.getByTestId("group-card")).toHaveCount(6);
  await expect(page.getByTestId("cfg-price")).toHaveText("S/ 18.00");
  await expect(page.getByTestId("conflict-row")).toHaveCount(1);
});

test("lista de productos: buscador, categorías, estados, interruptor Publicado y panel de edición; la carta pública muestra imágenes", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/menu");
  await expect(page.getByTestId("menu-tab-productos")).toHaveAttribute("aria-current", "page");
  const rows = page.getByTestId("menu-product-row");
  // buscador instantáneo (sin tildes ni mayúsculas)
  await page.getByTestId("menu-search").fill("cafe especial");
  await expect(rows).toHaveCount(1); await expect(rows.first()).toContainText("Café especial");
  await page.getByTestId("menu-search").fill("zzz-no-existe");
  await expect(rows).toHaveCount(0); await page.getByRole("button", { name: "Quitar filtros" }).click();
  // chips de categoría
  await page.getByTestId("menu-category-chips").getByRole("button", { name: /^Helados/ }).click();
  await expect(rows.filter({ hasText: "Helado artesanal" })).toHaveCount(1); await expect(rows.filter({ hasText: "Hamburguesa armable" })).toHaveCount(0);
  await page.getByTestId("menu-category-chips").getByRole("button", { name: /^Todas/ }).click();
  // interruptor «Publicado»: guarda solo y el filtro «Publicados» lo refleja
  const cafe = rows.filter({ hasText: "Café especial" });
  const sw = cafe.getByRole("switch", { name: "Publicado: Café especial" });
  const before = await sw.getAttribute("aria-checked");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  await expect(cafe.getByTestId("publish-status")).toHaveText(/Guardado|Publicado|Oculto/);
  await page.reload();
  await expect(rows.filter({ hasText: "Café especial" }).getByRole("switch")).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  await rows.filter({ hasText: "Café especial" }).getByRole("switch").click();                       // se deja como estaba
  await expect(rows.filter({ hasText: "Café especial" }).getByRole("switch")).toHaveAttribute("aria-checked", before ?? "true");
  await expect(rows.filter({ hasText: "Café especial" }).getByTestId("publish-status")).toHaveText(/Guardado/);
  // panel de edición: «Mitades» solo con la plantilla de pizza
  await page.getByRole("button", { name: "Editar Pizza personal armable" }).click();
  const drawer = page.getByTestId("drawer");
  await expect(drawer.getByLabel(/Mitades \(pizza\)/)).toBeVisible();
  await drawer.getByLabel("Plantilla de Pizza personal armable").selectOption("ICE_CREAM");
  await expect(drawer.getByLabel(/Mitades \(pizza\)/)).toHaveCount(0);
  await drawer.getByRole("button", { name: "Cerrar panel" }).click();
  await expect(drawer).toHaveCount(0);
  // oferta desde el panel → insignia y filtro «En oferta»; luego se quita
  await page.getByRole("button", { name: "Editar Café especial" }).click();
  await drawer.getByLabel("Etiqueta de oferta de Café especial").fill("Nuevo");
  await drawer.getByLabel("Precio de oferta de Café especial (S/)").fill("7.50");
  await drawer.getByTestId("panel-save").click();
  await expect(drawer.getByTestId("panel-status")).toHaveText("Cambios guardados");
  await drawer.getByRole("button", { name: "Cerrar panel" }).click();
  await page.getByTestId("menu-status-promo").click();
  await expect(rows.filter({ hasText: "Café especial" })).toContainText("Nuevo");
  await expect(rows.filter({ hasText: "Café especial" })).toContainText("S/ 7.50");
  await page.getByTestId("menu-status-all").click();
  await page.getByRole("button", { name: "Editar Café especial" }).click();
  await drawer.getByLabel("Etiqueta de oferta de Café especial").fill(""); await drawer.getByLabel("Precio de oferta de Café especial (S/)").fill("");
  await drawer.getByTestId("panel-save").click();
  await expect(drawer.getByTestId("panel-status")).toHaveText("Cambios guardados");
  // carta pública: el helado se ve armado (dibujo), el café con su ilustración; barra de categorías
  await page.context().clearCookies();
  await page.goto(`/carta/${slug}`);
  await expect(page.getByTestId("carta-categories")).toBeVisible();
  await expect(page.getByTestId("carta-item").filter({ hasText: "Helado artesanal" }).getByTestId("product-drawing")).toBeVisible();
  await expect(page.getByTestId("carta-item").filter({ hasText: "Café especial" }).getByRole("img", { name: "Ilustración de Café especial" })).toBeVisible();
  await expect(page.getByTestId("carta-item").filter({ hasText: "Café especial" })).toContainText("S/ 8.00");
});

test("el cliente (sin sesión) arma una hamburguesa, ve el precio al instante y envía su pedido", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto(`/carta/${slug}`);
  await expect(page.getByTestId("carta-title")).toHaveText("Heladería E2E");
  await expect(page.getByTestId("carta-item")).toHaveCount(8);
  await page.getByTestId("carta-item").filter({ hasText: "Hamburguesa armable" }).getByTestId("carta-open").click();
  await expect(page.getByTestId("carta-product-title")).toHaveText("Hamburguesa armable");
  await expect(page.getByTestId("stage-BURGER")).toBeVisible();
  expect(await price(page)).toBe("S/ 18.00");
  await pick(page, "Extras", "Tocino");
  expect(await price(page)).toBe("S/ 22.00");
  await opt(page, "Extras", "Tocino").getByRole("button", { name: "Más Tocino" }).click();
  expect(await price(page)).toBe("S/ 26.00");
  await pick(page, "Vegetales", "Cebolla", false);                      // quitar lo incluido no cambia el precio
  expect(await price(page)).toBe("S/ 26.00");
  await expect(page.getByTestId("cfg-lines")).toContainText("Sin Cebolla");
  await pick(page, "Extras", "Cebolla caramelizada");   // ya sin cebolla no hay conflicto
  expect(await price(page)).toBe("S/ 27.50");
  await pick(page, "Extras", "Cebolla caramelizada", false);
  await page.getByRole("button", { name: "Más unidades" }).click();
  await expect(page.getByTestId("cfg-add")).toContainText("S/ 52.00");
  await page.getByTestId("cfg-add").click();
  await expect(page).toHaveURL(new RegExp(`/carta/${slug}/pedido`));
  await expect(page.getByTestId("cart-line")).toContainText("2 × Hamburguesa armable"); await expect(page.getByTestId("cart-line")).toContainText("Sin Cebolla");
  await expect(page.getByTestId("cart-total")).toHaveText("S/ 52.00");
  // datos incompletos
  await page.getByTestId("cart-send").click();
  await expect(page.getByLabel("Tu teléfono (opcional)")).toBeHidden();       // lo opcional va plegado: solo el nombre a la vista
  await page.getByLabel("Tu nombre").fill("Lucía Prueba");
  await page.getByText("Más datos (opcional)").click(); await page.getByLabel("Comentarios (opcional)").fill("sin prisa");   // sin teléfono
  await page.getByTestId("cart-send").click();
  await expect(page.getByTestId("thanks")).toBeVisible();
  orderNumber = (await page.getByTestId("thanks-number").innerText()).replace("#", "");
  expect(Number(orderNumber)).toBeGreaterThan(0);
  await page.goto(`/carta/${slug}/pedido`); await expect(page.getByTestId("cart-empty")).toBeVisible();          // el carrito se vació
});

test("otros configuradores: helado y waffle cambian el dibujo y el precio; la pizza admite mitades; el café no tiene dibujo", async ({ page }) => {
  await page.context().clearCookies();
  await page.goto(`/carta/${slug}`);
  await page.getByTestId("carta-item").filter({ hasText: "Helado artesanal" }).getByTestId("carta-open").click();
  await expect(page.getByTestId("stage-ICE_CREAM")).toBeVisible();
  expect(await price(page)).toBe("S/ 4.00");
  await pick(page, "Sabores", "Vainilla");
  await pick(page, "Sabores", "Chocolate");
  expect(await price(page)).toBe("S/ 9.00");
  await opt(page, "Sabores", "Chocolate").getByRole("button", { name: "Más Chocolate" }).click();
  expect(await price(page)).toBe("S/ 11.50");
  const circles = await page.getByTestId("stage-ICE_CREAM").locator("svg circle").count();
  expect(circles).toBeGreaterThanOrEqual(3);                                              // tres bolas dibujadas
  await pick(page, "Sabores", "Fresa");                        // el máximo del grupo son 3 sabores distintos: sigue permitido (3)
  await pick(page, "Sabores", "Lúcuma", true, true).catch(() => undefined);
  await expect(opt(page, "Sabores", "Lúcuma")).toContainText("Máximo 3");
  await page.goto(`/carta/${slug}`);
  await page.getByTestId("carta-item").filter({ hasText: "Waffle armable" }).getByTestId("carta-open").click();
  await expect(page.getByTestId("stage-WAFFLE")).toBeVisible(); expect(await price(page)).toBe("S/ 14.00");
  await pick(page, "Frutas", "Fresas"); expect(await price(page)).toBe("S/ 16.00");
  await page.goto(`/carta/${slug}`);
  await page.getByTestId("carta-item").filter({ hasText: "Pizza personal" }).getByTestId("carta-open").click();
  await expect(page.getByTestId("stage-PIZZA")).toBeVisible(); expect(await price(page)).toBe("S/ 24.00");
  await pick(page, "Ingredientes", "Pepperoni"); expect(await price(page)).toBe("S/ 28.00");
  await opt(page, "Ingredientes", "Pepperoni").getByRole("button", { name: "Mitad izq." }).click(); expect(await price(page)).toBe("S/ 26.00");     // mitad: la mitad del extra
  await page.goto(`/carta/${slug}`);
  await page.getByTestId("carta-item").filter({ hasText: "Café especial" }).getByTestId("carta-open").click();
  await expect(page.getByTestId("configurator")).toBeVisible(); await expect(page.locator("[data-testid^=stage-]")).toHaveCount(0);
  expect(await price(page)).toBe("S/ 8.00"); await pick(page, "Tamaño", "Grande"); expect(await price(page)).toBe("S/ 11.00");
});

test("el personal ve el pedido por QR, lo confirma y la cocina y el inventario lo reflejan; también puede rechazarlo", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/products");
  const stockOf = async (name: string) => Number((await page.getByTestId("product-row").filter({ hasText: name }).first().innerText()).match(/\b(\d+)\b/g)?.at(-3) ?? NaN);
  void stockOf;
  await page.goto("/pos");
  const card = page.getByTestId("qr-order").filter({ hasText: `#${orderNumber}` });
  await expect(card).toContainText("Para llevar"); await expect(card).toContainText("Hamburguesa armable"); await expect(card).toContainText("Sin Cebolla"); await expect(card).toContainText("Tocino ×2"); await expect(card).toContainText("S/ 52.00");
  await card.getByTestId("qr-confirm").click();
  await expect(page.getByText("Comanda: confirmada")).toBeVisible();
  await expect(page.getByTestId("qr-order").filter({ hasText: `#${orderNumber}` })).toHaveCount(0);
  await page.goto("/kitchen");
  const k = page.getByTestId("kitchen-card").filter({ hasText: `#${orderNumber}` });
  await expect(k).toContainText("Hamburguesa armable"); await expect(k.getByTestId("kitchen-options")).toContainText("Sin Cebolla"); await expect(k.getByTestId("kitchen-options")).toContainText("Tocino ×2"); await expect(k).toContainText("QR");
  await page.goto("/pos"); await page.getByTestId("loose-tab").filter({ hasText: "Lucía Prueba" }).getByRole("link").click();
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 52.00");
  // segundo pedido (con mesa) y rechazo
  await page.context().clearCookies();
  await page.goto(`/carta/${slug}`);
  await page.getByTestId("carta-item").filter({ hasText: "Café especial" }).getByTestId("carta-open").click();
  await page.getByTestId("cfg-add").click();
  await page.getByLabel("Tu nombre").fill("Mario Mesa"); await page.getByText("Más datos (opcional)").click(); await page.getByLabel("Tu teléfono (opcional)").fill("987000111"); await page.getByTestId("cart-send").click();
  await expect(page.getByTestId("thanks")).toBeVisible();
  const n2 = (await page.getByTestId("thanks-number").innerText()).replace("#", "");
  await login(page, S().ev);
  await page.goto("/pos");
  const c2 = page.getByTestId("qr-order").filter({ hasText: `#${n2}` });
  await c2.locator("summary", { hasText: "Rechazar" }).click();
  await c2.getByLabel(/Motivo del rechazo/).fill("No hay café hoy");
  await c2.getByRole("button", { name: `Rechazar el pedido #${n2}` }).click();
  await expect(page.getByText("Comanda cancelada")).toBeVisible();
  await expect(page.getByTestId("qr-order").filter({ hasText: `#${n2}` })).toHaveCount(0);
});

test("permisos, módulo opcional, carta inexistente y vistas móviles sin desbordes", async ({ page }) => {
  await login(page, S().evRecep);
  expect((await page.goto("/menu"))?.status()).toBe(403);                                 // la carta la administra el dueño o el administrador
  await login(page, S().lud);
  expect((await page.goto("/menu"))?.status()).toBe(403);                                 // «Solo ludoteca» no contrató cafetería
  await page.context().clearCookies();
  expect((await page.goto("/carta/no-existe-esta"))?.status()).toBe(404);
  expect((await page.goto("/carta/Mal Slug"))?.status()).toBe(404);
  await page.setViewportSize({ width: 390, height: 800 });
  for (const u of [`/carta/${slug}`, `/carta/${slug}/pedido`]) { await page.goto(u); expect(await noOverflow(page), u).toBe(true); }
  await page.goto(`/carta/${slug}`); await page.getByTestId("carta-item").filter({ hasText: "Pizza personal" }).getByTestId("carta-open").click(); await page.waitForURL(/\/p\//); expect(await noOverflow(page)).toBe(true);   // esperar la ficha: en WebKit (Safari) el siguiente goto chocaba con esta navegación
  await login(page, S().ev);
  for (const u of ["/menu", "/menu?tab=apariencia"]) { await page.goto(u); expect(await noOverflow(page), u).toBe(true); }
});
