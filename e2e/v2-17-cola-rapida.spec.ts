import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { devices, expect, test, type Page } from "@playwright/test";
import { client, seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-17 en TABLET: motor WebKit (el de Safari/iPadOS) con la emulación de iPad de Playwright, vertical y horizontal.
// Cubre: cajón de pedido directo (mesa / para llevar / mostrador), selector «Carta digital | Cupón 5D», cola de 2 listas, «Cobrar ahora» y «Cargar a cuenta» sin doble cobro.
// No es un iPad físico: valida el motor y el tamaño/táctil, no el hardware ni el Safari real del dispositivo.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const ipad = devices["iPad (gen 7)"];                                  // 810 × 1080, táctil, WebKit
test.use({ ...ipad, browserName: "webkit" });
test.describe.configure({ mode: "serial" });
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
const COUPON = "CINCO17", TABLE = "V17";
const shotsDir = process.env.CAPTURAS_DIR;
const shot = async (page: Page, name: string) => { if (!shotsDir) return; mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: join(shotsDir, `${name}.png`), fullPage: true }); };
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const add = async (page: Page, product: string, times = 1) => { for (let i = 0; i < times; i++) await page.getByRole("button", { name: `Agregar ${product}`, exact: true }).tap(); };
const sentNumber = async (page: Page) => (await page.getByText(/Comanda #\d+ enviada a cocina/).innerText()).match(/#(\d+)/)![1];

test.beforeAll(async () => {
  await seedTimeAccountsScenario(S().tag);
  // cupón de prueba del 10 % en el establecimiento «Eventos» (tiene Marketing)
  const c = client(), at = new Date().toISOString();
  const t = (await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${S().tag} Eventos`] })).rows[0]!.id as string;
  const u = (await c.execute({ sql: `SELECT "id" FROM "User" WHERE "email" = ?`, args: [`${S().tag}-ev@example.test`] })).rows[0]!.id as string;
  if (!(await c.execute({ sql: `SELECT 1 FROM "Coupon" WHERE "tenantId" = ? AND "code" = ?`, args: [t, COUPON] })).rows.length)
    await c.execute({ sql: `INSERT INTO "Coupon" ("id","tenantId","code","description","type","value","usesCount","minPurchaseCents","isActive","createdById","createdAt","updatedAt") VALUES (?,?,?,?,'PERCENTAGE',10,0,0,1,?,?,?)`, args: [randomUUID(), t, COUPON, "Cupón 5D de prueba", u, at, at] });
  c.close();
});

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).tap();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("tablet: mesa nueva y pedido para llevar con «Cupón 5D» asociado sin rehacer la orden; el cobro aplica el descuento", async ({ page, browserName }) => {
  expect(browserName).toBe("webkit");                                                                   // el motor de Safari, no Chromium
  expect(await page.evaluate(() => navigator.userAgent)).not.toMatch(/Chrome|Chromium/);
  await login(page, S().ev);
  await page.goto("/pos/tables");
  if (!(await page.getByTestId("table-row").filter({ hasText: new RegExp(`\\b${TABLE}\\b`) }).count())) {
    const f = page.getByTestId("new-table-form");
    if (!(await f.isVisible())) await page.getByText("Nueva mesa").tap();
    await f.getByLabel("Nombre o número").fill(TABLE); await f.getByRole("button", { name: "Crear mesa" }).tap();
    await expect(page.getByText("Mesa creada")).toBeVisible();
  }
  await page.goto("/pos");
  expect(await noOverflow(page)).toBe(true);
  await shot(page, "01-cola-vertical");
  // 1 toque: directo a productos con «Enviar pedido» (sin pantallas intermedias)
  await page.getByTestId("new-takeaway").tap();
  await expect(page.getByTestId("order-sheet")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Carta digital" })).toHaveAttribute("aria-selected", "true");
  await add(page, "Gaseosa E2E", 2);
  await expect(page.getByTestId("builder-total")).toHaveText("S/ 7.00");
  // «Cupón 5D»: se valida (sin consumir usos) y se asocia; se vuelve a la carta con el pedido intacto
  await page.getByRole("tab", { name: "Cupón 5D" }).tap();
  await page.getByLabel("Código del cupón").fill("nope-x"); await page.getByTestId("coupon-check").tap();
  await expect(page.getByTestId("coupon-error")).toHaveText("Cupón no válido");
  await page.getByLabel("Código del cupón").fill(COUPON.toLowerCase()); await page.getByTestId("coupon-check").tap();
  await expect(page.getByTestId("coupon-ok")).toContainText("10% de descuento"); await expect(page.getByTestId("coupon-ok")).toContainText("−S/ 0.70");
  await shot(page, "02-cupon-5d");
  await page.getByTestId("coupon-attach").tap();
  await expect(page.getByTestId("coupon-attached")).toContainText(COUPON);
  await expect(page.getByTestId("qty-Gaseosa E2E")).toHaveText("2");                                  // la orden no se rehízo
  await expect(page.getByTestId("send-order")).toBeInViewport();                                    // barra de envío siempre visible
  await shot(page, "03-cajon-pedido");
  await page.getByTestId("send-order").tap();
  await expect(page).toHaveURL(new RegExp(`/pos/tab/.+\\?cupon=${COUPON}`));
  await expect(page.getByLabel("Código de cupón")).toHaveValue(COUPON);
  await page.getByTestId("settle-submit").tap();
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await expect(page.getByText(`Cupón ${COUPON}`)).toBeVisible();
});

test("tablet: mesa, «Cargar a cuenta» de un pedido de mostrador a la mesa y «Cobrar ahora» de la mesa en 1 toque; despachar desde cocina", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos");
  const mesa = page.getByTestId("table-card").filter({ hasText: TABLE });
  await mesa.tap();
  await expect(page.getByTestId("table-panel")).toContainText(`Mesa ${TABLE}`);
  await add(page, "Gaseosa E2E", 1);
  await page.getByTestId("send-order").tap();
  const nMesa = await sentNumber(page);
  await expect(mesa).toHaveAttribute("data-simple", "OCCUPIED");
  // mostrador → cargar a la mesa (se suma a su cuenta)
  await page.getByTestId("new-counter").tap();
  await add(page, "Gaseosa E2E", 1);
  await page.getByTestId("send-order").tap();
  const nMostrador = await sentNumber(page);
  const q = page.getByTestId("queue-card").filter({ hasText: `#${nMostrador}` });
  await q.getByTestId("charge-to").locator("summary").tap();
  const opt = await q.getByTestId("charge-to").locator("option", { hasText: `Mesa ${TABLE}` }).getAttribute("value");
  await q.getByLabel("Destino").selectOption(opt!);
  await q.getByTestId("charge-to-submit").tap();
  await expect(page.getByText(`Pedido cargado a Mesa ${TABLE}`)).toBeVisible();
  await expect(mesa).toContainText("S/ 7.00");
  // los dos pedidos son ahora de la mesa: el cobro se ofrece UNA vez para la cuenta
  const deMesa = page.getByTestId("queue-card").filter({ hasText: `cuenta Mesa ${TABLE}` });
  await expect(deMesa.filter({ hasText: `#${nMesa}` })).toHaveCount(1); await expect(deMesa.filter({ hasText: `#${nMostrador}` })).toHaveCount(1);
  await expect(deMesa.getByTestId("quick-pay-open")).toHaveCount(1);
  await page.setViewportSize({ width: 1080, height: 810 });                                      // horizontal
  expect(await noOverflow(page)).toBe(true);
  await shot(page, "04-cola-horizontal");
  await deMesa.getByTestId("quick-pay-open").tap();
  await deMesa.getByTestId("quick-pay").getByText("Efectivo", { exact: true }).tap();
  await shot(page, "05-cobrar-ahora");
  await deMesa.getByTestId("quick-pay-submit").tap();
  await expect(page).toHaveURL(/\/cash-register\/sales\//);
  await expect(page.getByText("S/ 7.00").first()).toBeVisible();
  await page.goto("/pos");
  await expect(mesa).toHaveAttribute("data-simple", "FREE");
  await expect(page.getByTestId("queue-card").filter({ hasText: `#${nMesa}` })).toContainText("Cobrado");
  await expect(page.getByTestId("queue-card").filter({ hasText: `#${nMesa}` }).getByTestId("quick-pay-open")).toHaveCount(0);   // no se puede volver a cobrar
  // cocina: 2 listas y despacho en 1 toque
  await page.setViewportSize({ width: 810, height: 1080 });
  await page.goto("/kitchen");
  expect(await noOverflow(page)).toBe(true);
  await shot(page, "06-cocina");
  for (const n of [nMesa, nMostrador]) {
    await page.getByTestId("kitchen-card").filter({ hasText: `#${n}` }).getByTestId("queue-dispatch").tap();
    await expect(page.getByText(`Comanda #${n} despachada`)).toBeVisible();
    await expect(page.getByTestId("kitchen-card").filter({ hasText: `#${n}` })).toHaveCount(0);
  }
});

test("tablet: el mozo (recepción sin caja) entra directo a «Cafetería y mesas», conserva su menú y la barra «Enviar pedido» sigue fija al desplazar", async ({ page }) => {
  const at = new Date().toISOString(), c = client();
  const row = async (sql: string, args: string[]) => (await c.execute({ sql, args })).rows[0]!;
  const t = (await row(`SELECT "id" FROM "Tenant" WHERE "name" = ?`, [`${S().tag} Eventos`])).id as string;
  const u = (await row(`SELECT "id" FROM "User" WHERE "email" = ?`, [S().evRecep.email])).id as string;
  const owner = (await row(`SELECT "id" FROM "User" WHERE "email" = ?`, [S().ev.email])).id as string;
  const loginTo = async (url: RegExp) => {
    await page.context().clearCookies(); await page.goto("/login");
    await page.getByLabel("Correo").fill(S().evRecep.email); await page.getByLabel("Contraseña").fill(S().evRecep.password);
    await page.getByRole("button", { name: "Ingresar" }).tap(); await expect(page).toHaveURL(url, { timeout: 60_000 });   // margen: la primera carga compila /inicio y su destino
  };
  try {
    // recepción con caja (perfil por defecto): sigue entrando al Dashboard
    await loginTo(/\/dashboard/);
    // el propietario le quita «Usar la caja y cobrar» → es un mozo: toma pedidos y los envía a caja
    await c.execute({ sql: `INSERT INTO "UserPermission" ("id","tenantId","userId","permission","effect","createdById","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [randomUUID(), t, u, "cash:use", "DENY", owner, at, at] });
    await loginTo(/\/pos$/);                                                                            // directo al mapa de mesas, sin pasos extra
    await expect(page.getByRole("heading", { name: "Cafetería y mesas" })).toBeVisible();
    await shot(page, "10-mozo-entra-a-mesas");
    // abrir /inicio (la app instalada) lo lleva al mismo lugar; /dashboard NO se le redirige y sigue en su menú
    await page.goto("/inicio"); await expect(page).toHaveURL(/\/pos$/);
    const side = page.getByRole("complementary", { name: "Navegación principal" });                     // a 810 px la tablet usa la barra lateral (la inferior es solo del móvil; su orden se prueba en unidad)
    await expect(side.getByRole("link", { name: "Cafetería y mesas" })).toBeVisible();
    await expect(side.getByRole("link", { name: "Dashboard" })).toBeVisible();                          // su menú no se recorta: sigue pudiendo ir al Dashboard
    await expect(side.getByRole("link", { name: "Caja", exact: true })).toHaveCount(0);                 // y no ve lo que no le corresponde
    expect((await page.goto("/dashboard"))?.status()).toBe(200); await expect(page).toHaveURL(/\/dashboard$/);
    // lo que no le corresponde sigue cerrado en el servidor
    expect((await page.goto("/cash-register"))?.status()).toBe(403);
    expect((await page.goto("/settings/users"))?.status()).toBe(403);
    // la barra flotante de envío sigue pegada al borde inferior aunque se desplace verticalmente
    await page.goto("/pos"); await page.getByTestId("new-takeaway").tap();
    await expect(page.getByTestId("order-sheet")).toBeVisible();
    await add(page, "Gaseosa E2E", 1);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await expect(page.getByTestId("send-order")).toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, 0)); await expect(page.getByTestId("send-order")).toBeInViewport();
    await page.evaluate(() => window.scrollBy(0, 400)); await expect(page.getByTestId("send-order")).toBeInViewport();
    await shot(page, "11-mozo-barra-enviar");
  } finally {
    await c.execute({ sql: `DELETE FROM "UserPermission" WHERE "tenantId" = ? AND "userId" = ?`, args: [t, u] });
    c.close();
  }
});
