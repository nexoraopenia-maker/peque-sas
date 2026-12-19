import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { seedTimeAccountsScenario, type Seed } from "./support/db";

// NOTA DE ORDEN: este archivo se llama «v2-6-…» para que Playwright lo ejecute DESPUÉS de menu.spec.ts (ambos usan el mismo establecimiento y
// menu.spec.ts espera encontrar la carta de ejemplo sin crear).
// Food Experience 5D, en el establecimiento «Eventos» (todos los módulos salvo WhatsApp/SUNAT; caja abierta):
// plantillas nuevas (malteada, postre, bebida) con tamaño visual, vista 3D de hamburguesa y pizza, armado de platos en el POS del personal
// hasta cocina y comanda impresa, estadísticas y permisos. Las capturas se guardan en E2E_SHOTS (si está definida) para revisarlas a ojo.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1280, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); });
const slug = `fx-${Date.now().toString(36)}`;

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/(dashboard|pos)(\/|\?|$)/);   // el mozo (recepción sin caja) entra directo a /pos (V2-17: /inicio)
}
/** Captura el escenario del plato (el dibujo) y la página completa, para revisarlos a ojo. */
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  const stage = page.locator(".food-stage").first();
  if (await stage.count()) await stage.screenshot({ path: `${SHOTS}/${name}-plato.png` });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};
const price = async (page: Page) => (await page.getByTestId("cfg-price").innerText()).trim();
// V2-14: el configurador va por pasos y con tarjetas: «show» abre el paso del grupo y «pick» pulsa la tarjeta solo si hace falta
const group = (page: Page, g: string) => page.getByTestId("cfg-group").filter({ has: page.getByRole("heading", { name: g, exact: true }) });
const opt = (page: Page, g: string, name: string) => group(page, g).getByTestId("cfg-option").filter({ hasText: name }).first();
// El POS conserva el configurador compacto (lista con casillas): para el personal es más rápido
const optPos = (page: Page, g: string, name: string) => page.getByTestId("cfg-group").filter({ hasText: g }).getByTestId("cfg-option").filter({ hasText: name }).first();
async function show(page: Page, g: string) { if (!(await group(page, g).count())) await page.locator(`[data-testid=cfg-steps] [data-groups*="|${g}|"]`).click(); await expect(group(page, g)).toBeVisible(); }
async function pick(page: Page, g: string, name: string, on = true, force = false) {
  await show(page, g);
  const b = opt(page, g, name).locator("button[aria-pressed]");   // el botón principal de la tarjeta (el nombre puede llevar detalle: «Grande (16 oz)»)
  if (((await b.getAttribute("aria-pressed")) === "true") !== on) await b.click(force ? { force: true, timeout: 1500 } : undefined);
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const scale = async (page: Page) => Number(await page.getByTestId("stage-size").getAttribute("data-scale"));

async function openDish(page: Page, name: string) {
  await page.goto(`/carta/${slug}`);
  await page.getByTestId("carta-item").filter({ hasText: name }).getByRole("link").first().click();
  await expect(page.getByTestId("carta-product-title")).toHaveText(name);
}

test("el dueño publica la carta con las tres plantillas nuevas", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/menu?tab=apariencia");
  const f = page.getByTestId("menu-settings-form");
  await f.getByLabel(/Dirección pública/).fill(slug); await f.getByLabel("Título de la carta").fill("Food Experience E2E");
  await f.getByLabel("Carta publicada").check(); await f.getByLabel("Recibir pedidos por QR").check();
  await f.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText("Ajustes de la carta guardados")).toBeVisible();
  await expect(page.getByTestId("menu-templates-warning")).toHaveCount(0);                        // con la 0032 aplicada no hay aviso
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("seed-demo").click();
  await expect(page.getByText(/carta de ejemplo (creada|ya existía)/i)).toBeVisible();
  // la plantilla se ve y se cambia en el panel «Editar» de cada producto
  const drawer = page.getByTestId("drawer");
  const templateOf = async (dish: string) => {
    await page.getByRole("button", { name: `Editar ${dish}` }).click();
    const sel = drawer.getByLabel(`Plantilla de ${dish}`);
    const value = await sel.inputValue(); const options = await sel.locator("option").allTextContents();
    await drawer.getByRole("button", { name: "Cerrar panel" }).click(); await expect(drawer).toHaveCount(0);
    return { value, options };
  };
  const shake = await templateOf("Malteada armable");
  expect(shake.value).toBe("SHAKE");
  expect(shake.options).toEqual(expect.arrayContaining([expect.stringMatching(/Malteada/), expect.stringMatching(/Postre/), expect.stringMatching(/Bebida/)]));
  expect((await templateOf("Postre armable")).value).toBe("DESSERT");
  expect((await templateOf("Bebida especial")).value).toBe("DRINK");
});

test("malteada: el dibujo y el precio cambian con cada elección y el tamaño escala el vaso", async ({ page }) => {
  await openDish(page, "Malteada armable");
  await expect(page.getByTestId("stage-SHAKE")).toBeVisible();
  await expect(page.getByTestId("view-3D")).toHaveCount(0);                                         // sin modelo 3D para esta plantilla: solo 2.5D
  expect(await price(page)).toBe("S/ 9.00"); expect(await scale(page)).toBe(0.8);                     // chica
  const svgBefore = await page.getByTestId("stage-SHAKE").innerHTML();
  await pick(page, "Tamaño", "Grande");
  expect(await price(page)).toBe("S/ 13.00"); expect(await scale(page)).toBe(1);
  await pick(page, "Sabor", "Chocolate");
  expect(await price(page)).toBe("S/ 14.00");
  await pick(page, "Crema", "Chantilly");
  await pick(page, "Salsa", "Caramelo");
  await pick(page, "Toppings", "Grageas");
  await pick(page, "Extra", "Cereza");
  expect(await price(page)).toBe("S/ 18.50");
  expect(await page.getByTestId("stage-SHAKE").innerHTML()).not.toBe(svgBefore);                    // el dibujo cambió
  await expect(page.getByTestId("stage-SHAKE").locator("path[fill='#ffffff']").first()).toBeVisible();   // la crema chantilly
  await pick(page, "Sabor", "Fresa", true, true).catch(() => undefined);
  await expect(page.getByTestId("cfg-lines")).toContainText("Chocolate");
  await shot(page, "malteada"); expect(await noOverflow(page)).toBe(true);
});

test("postre y bebida: base, helado, frutas y la incompatibilidad Hielo/Caliente", async ({ page }) => {
  await openDish(page, "Postre armable");
  await expect(page.getByTestId("stage-DESSERT")).toBeVisible();
  expect(await price(page)).toBe("S/ 10.00");
  await pick(page, "Base", "Cheesecake"); expect(await price(page)).toBe("S/ 12.00");
  await pick(page, "Helado", "Vainilla");
  await page.getByRole("button", { name: "Más Vainilla" }).click();                                 // 2 bolas = 2 × 2.50
  expect(await price(page)).toBe("S/ 17.00");
  await pick(page, "Salsas", "Caramelo"); await pick(page, "Frutas", "Fresas"); await pick(page, "Toppings", "Crema chantilly");
  expect(await price(page)).toBe("S/ 21.50");
  await pick(page, "Porción", "Para compartir"); expect(await price(page)).toBe("S/ 27.50"); expect(await scale(page)).toBe(1);
  await shot(page, "postre");
  await openDish(page, "Bebida especial");
  await expect(page.getByTestId("stage-DRINK")).toBeVisible();
  expect(await price(page)).toBe("S/ 6.00");
  await show(page, "Servicio");
  await expect(opt(page, "Servicio", "Caliente")).toContainText("No va con Hielo");              // el hielo viene de serie
  await pick(page, "Extras", "Hielo", false);                                   // «Sin Hielo»
  await expect(page.getByTestId("cfg-lines")).toContainText("Sin Hielo");
  await pick(page, "Servicio", "Caliente");
  await pick(page, "Bebida", "Chocolate caliente"); expect(await price(page)).toBe("S/ 7.50");
  await pick(page, "Extras", "Crema chantilly"); await pick(page, "Jarabe", "Caramelo");
  expect(await price(page)).toBe("S/ 10.50");
  await shot(page, "bebida-caliente");
  await pick(page, "Servicio", "Frío"); await pick(page, "Extras", "Hielo", true, true).catch(() => undefined);
  await pick(page, "Bebida", "Maracuyá"); await pick(page, "Adornos", "Rodaja de limón");
  await shot(page, "bebida-fria"); expect(await noOverflow(page)).toBe(true);
});

test("hamburguesa y pizza: la vista 3D se ofrece, se carga bajo demanda, cambia con la elección y se puede volver a 2.5D", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openDish(page, "Hamburguesa armable");
  await expect(page.getByTestId("stage-BURGER")).toBeVisible();
  const toggle = page.getByTestId("view-3D");
  test.skip((await toggle.count()) === 0, "Este navegador no ofrece WebGL 2: la vista 3D no se ofrece (queda 2.5D), como está previsto");
  const requests: string[] = [];
  page.on("request", (r) => { if (/three|stage-3d/i.test(r.url())) requests.push(r.url()); });
  await toggle.click();
  await expect(page.getByTestId("stage-3d")).toBeVisible();
  await expect(page.getByTestId("stage-BURGER")).toHaveCount(0);
  await expect(page.locator("[data-testid=stage-3d] canvas")).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, "hamburguesa-3d-base");
  await pick(page, "Proteína", "Carne de res", true, true);
  await page.getByRole("button", { name: "Más Carne de res" }).click();
  await pick(page, "Extras", "Tocino");
  await page.waitForTimeout(800);
  await shot(page, "hamburguesa-3d-doble");
  expect(await price(page)).toBe("S/ 28.00");
  await page.getByRole("button", { name: "Acercar" }).click();
  await page.getByTestId("view-2D").click();
  await expect(page.getByTestId("stage-BURGER")).toBeVisible();
  // pizza: 3D con mitades
  await openDish(page, "Pizza personal armable");
  await page.getByTestId("view-3D").click();
  await expect(page.locator("[data-testid=stage-3d] canvas")).toBeVisible();
  await pick(page, "Ingredientes", "Pepperoni");
  await page.getByRole("button", { name: "Mitad izq." }).first().click();
  await page.waitForTimeout(1500);
  await shot(page, "pizza-3d-mitad");
  expect(errors).toEqual([]);
  expect(requests.length).toBeGreaterThan(0);                                                       // el 3D se pidió recién al tocar «3D»
});

test("POS del personal: arma una hamburguesa, la envía, cocina ve las opciones y la nota, la comanda impresa las lleva y la cuenta suma el precio del servidor", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos?nuevo=COUNTER");
  const builder = page.getByTestId("order-builder");
  await builder.getByRole("button", { name: "Armar Hamburguesa armable" }).click();
  const dialog = page.getByTestId("arm-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("cfg-price")).toHaveText("S/ 18.00");
  await optPos(dialog.page(), "Extras", "Tocino").locator("input").check();
  await dialog.getByRole("button", { name: "Más Tocino" }).click();                               // 2 tocinos = +8.00
  await optPos(dialog.page(), "Vegetales", "Cebolla").locator("input").uncheck();                    // «Sin Cebolla»
  await expect(dialog.getByTestId("cfg-price")).toHaveText("S/ 26.00");
  await shot(page, "pos-armar");
  await dialog.getByTestId("cfg-add").click();
  await expect(dialog).toHaveCount(0);
  const armed = page.getByTestId("armed-item");
  await expect(armed).toHaveCount(1); await expect(armed).toContainText("Tocino ×2"); await expect(armed).toContainText("Sin Cebolla");
  await armed.getByLabel("Nota de Hamburguesa armable armado").fill("bien cocida");
  await expect(page.getByTestId("builder-total")).toHaveText("S/ 26.00");
  await builder.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  await expect(page.getByTestId("queue-card").filter({ hasText: "bien cocida" }).first()).toContainText("1 × Hamburguesa armable");
  // cocina: solo la tarjeta de ESTE pedido (en la suite completa la cocina tiene también pedidos de otras pruebas, p. ej. el QR de menu.spec.ts)
  await page.goto("/kitchen");
  const card = page.getByTestId("kitchen-card").filter({ hasText: "bien cocida" }).first();
  await expect(card).toBeVisible();
  await expect(card.getByTestId("kitchen-options")).toContainText("Tocino ×2");
  await expect(card.getByTestId("kitchen-options")).toContainText("Sin Cebolla");
  await expect(card.getByTestId("kitchen-note")).toContainText("bien cocida");
  await shot(page, "cocina");
  // comanda impresa de ese mismo pedido
  const href = await card.getByRole("link", { name: "Imprimir" }).getAttribute("href");
  expect(href).toMatch(/^\/kitchen\/print\//);
  await page.goto(href!);
  const print = page.getByTestId("print-order");
  await expect(print).toContainText("Tocino ×2"); await expect(print).toContainText("SIN: Cebolla"); await expect(print).toContainText("bien cocida"); await expect(print).not.toContainText("Pedido QR");
});

test("estadísticas: el plato armado aparece por canal, tipo y opción; el CSV se descarga; sin permiso no se accede", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/menu/stats");
  await expect(page.getByRole("heading", { name: "Estadísticas de Food Experience" })).toBeVisible();
  await expect(page.getByTestId("food-channels")).toContainText("Personal (POS)");
  await expect(page.getByTestId("food-templates")).toContainText("Hamburguesa");
  await expect(page.getByTestId("food-dishes")).toContainText("Hamburguesa armable");
  await expect(page.getByTestId("food-options")).toContainText("Tocino");
  await expect(page.getByTestId("food-removals")).toContainText("Sin Cebolla");
  await expect(page.getByTestId("food-consumption")).toContainText("Tocino (porción)");
  await shot(page, "estadisticas");
  const res = await page.request.get("/menu/stats/export");
  expect(res.status()).toBe(200); expect(res.headers()["content-type"]).toContain("text/csv");
  expect(await res.text()).toContain("Hamburguesa armable");
  expect((await page.request.get("/menu/stats/export?from=2026-13-40&to=2026-01-01")).status()).toBe(400);
  // recepción no tiene el permiso de la carta: ni la página ni el CSV
  await login(page, S().evRecep);
  expect((await page.request.get("/menu/stats/export")).status()).toBe(403);
  const r = await page.goto("/menu/stats");
  expect([403, 404]).toContain(r?.status() ?? 0);
  await expect(page.getByTestId("food-channels")).toHaveCount(0);
  // sin sesión tampoco
  await page.context().clearCookies();
  expect((await page.request.get("/menu/stats/export")).status()).toBe(403);
});
