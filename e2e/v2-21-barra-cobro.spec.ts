import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { devices, expect, test, type Page } from "@playwright/test";
import { client, seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-21 en TABLET: barra fija del pedido («N ítems · S/ X» + «Enviar a caja») en Cafetería y mesas. Motor WebKit (el de Safari/iPadOS) con la emulación
// de iPad de Playwright, vertical (810×1080) y horizontal (1080×810). No es un iPad físico: valida el motor, el tamaño y el táctil, no el Safari real del dispositivo.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const ipad = devices["iPad (gen 7)"];
test.use({ ...ipad, browserName: "webkit" });
test.describe.configure({ mode: "serial", timeout: 240_000 });
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
const shotsDir = process.env.CAPTURAS_DIR;
const shot = async (page: Page, name: string) => { if (!shotsDir) return; mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: join(shotsDir, `${name}.png`) }); };
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const add = async (page: Page, product: string, times = 1) => { for (let i = 0; i < times; i++) await page.getByRole("button", { name: `Agregar ${product}`, exact: true }).tap(); };
const MORE = 30;                                                           // productos extra para que la carta sea larga y haga falta deslizar

let tenantId = "";
test.beforeAll(async () => {
  await seedTimeAccountsScenario(S().tag);
  const c = client(), at = new Date().toISOString();
  tenantId = String((await c.execute({ sql: `SELECT "id" FROM "Tenant" WHERE "name" = ?`, args: [`${S().tag} Eventos`] })).rows[0]!.id);
  if (!(await c.execute({ sql: `SELECT 1 FROM "Product" WHERE "tenantId" = ? AND "name" = ?`, args: [tenantId, "Snack 01 E2E"] })).rows.length)
    await c.batch(Array.from({ length: MORE }, (_, i) => ({ sql: `INSERT INTO "Product" ("id","tenantId","name","sku","stock","priceCents","isActive","createdAt","updatedAt") VALUES (?,?,?,?,?,?,1,?,?)`, args: [randomUUID(), tenantId, `Snack ${String(i + 1).padStart(2, "0")} E2E`, `${S().tag}-SN${i}`.slice(0, 40), 500, 100 + i * 10, at, at] })), "write");
  c.close();
});
const orderCount = async () => { const c = client(); try { return Number((await c.execute({ sql: `SELECT COUNT(*) AS n FROM "PosOrder" WHERE "tenantId" = ?`, args: [tenantId] })).rows[0]!.n); } finally { c.close(); } };

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).tap();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 90_000 });   // `next dev` compila en frío y la máquina comparte CPU con otras sesiones
}
/** V2-17: el pedido se toma en un cajón a pantalla completa; lo que se desliza es el cuerpo del cajón, no la página. */
const scrollSheet = (page: Page, to: number | "end" | "mid") => page.getByTestId("order-sheet-scroll").evaluate((el, t) => { el.scrollTop = t === "end" ? el.scrollHeight : t === "mid" ? Math.floor((el.scrollHeight - el.clientHeight) / 2) : t; }, to);
/** La barra está entera dentro de la ventana visible (no depende de bajar hasta el final). */
const barInView = (page: Page) => page.getByTestId("order-bar").evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight + 1; });

test("vertical: la barra queda a la vista al deslizar la carta, muestra ítems y total, y no tapa la última fila", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos?nuevo=COUNTER");
  const bar = page.getByTestId("order-bar");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Toca los productos");
  await expect(page.getByTestId("mode-pay")).toBeDisabled(); await expect(page.getByTestId("send-order")).toBeDisabled();   // vacío: nada que enviar
  await add(page, "Gaseosa E2E", 2); await add(page, "Snack 01 E2E", 1);
  await expect(bar).toContainText("3 ítems");
  await expect(page.getByTestId("builder-total")).toHaveText("S/ 8.00");
  expect(await page.getByTestId("order-sheet-scroll").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(400);   // la carta es larga: hay que deslizar el cajón
  await scrollSheet(page, 0); expect(await barInView(page)).toBe(true);           // arriba de todo, la barra ya está a la vista
  await shot(page, "01-vertical-arriba");
  await scrollSheet(page, "mid"); expect(await barInView(page)).toBe(true);
  await shot(page, "02-vertical-medio");
  await scrollSheet(page, "end");                  // hasta el final
  expect(await barInView(page)).toBe(true);
  const last = page.getByRole("button", { name: /^Agregar Snack 30 E2E$/ });
  await expect(last).toBeVisible();
  const [lb, bb] = await Promise.all([last.boundingBox(), bar.boundingBox()]);
  expect(lb!.y + lb!.height).toBeLessThanOrEqual(bb!.y + 1);                                               // la última fila queda por encima de la barra
  await last.tap(); await expect(bar).toContainText("4 ítems");                                             // y se puede tocar sin que la barra lo estorbe
  await shot(page, "03-vertical-final");
  expect(await noOverflow(page)).toBe(true);
});

test("«Enviar a caja»: crea UNA comanda aunque se toque dos veces, abre la cuenta en el cobro y se cobra una sola vez", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos?nuevo=COUNTER");
  await page.getByLabel("Nombre del cliente (opcional)").fill("Rosa V21");
  await add(page, "Gaseosa E2E", 2);
  const before = await orderCount();
  const go = page.getByTestId("mode-pay");
  await go.tap(); await go.tap({ timeout: 1000 }).catch(() => undefined);                                   // doble toque: el 2.º ya no puede hacer nada
  await expect(page).toHaveURL(/\/pos\/tab\/[\w-]+.*#cobrar$/, { timeout: 60_000 });   // la 1.ª vez `next dev` compila la cuenta
  await expect(page.getByText(/Comanda #\d+ enviada a cocina/)).toBeVisible();
  expect(await orderCount()).toBe(before + 1);
  await expect(page.getByTestId("tab-total")).toHaveText("S/ 7.00");
  const settle = page.getByTestId("settle-form");
  await expect(settle).toBeVisible();
  expect(await settle.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; })).toBe(true);   // aterriza viendo el cobro
  await shot(page, "04-cuenta-en-cobro");
  await page.getByTestId("settle-submit").tap();                                                            // cobra (primer medio, efectivo)
  await expect(page).toHaveURL(/\/cash-register\/sales\//, { timeout: 90_000 });
  await page.goBack();                                                                                      // volver atrás no permite cobrar de nuevo
  await page.goto(page.url().split("#")[0]!);
  await expect(page.getByTestId("settle-form")).toHaveCount(0);
  await expect(page.getByText("Cerrada")).toBeVisible();
});

test("la acción compacta de siempre deja la cuenta abierta (sin ir al cobro) y mesa + «Enviar a caja» abre la cuenta de la mesa", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos?nuevo=TAKEAWAY");
  await add(page, "Torta E2E", 1);
  await page.getByTestId("send-order").tap();
  await expect(page).toHaveURL(/\/pos\?ok=/, { timeout: 60_000 }); expect(page.url()).not.toContain("#cobrar");   // V2-17: la acción compacta vuelve a la cola, sin ir al cobro
  await expect(page.getByTestId("queue-card").filter({ hasText: "Torta E2E" }).first()).toBeVisible();      // la cuenta sigue abierta (en la cola) y se puede cobrar después
  await page.goto("/pos?mesa=" + await mesa(page));
  await add(page, "Gaseosa E2E", 1);
  await page.getByTestId("send-to-cashier").tap();
  await expect(page).toHaveURL(/\/pos\/tab\/[\w-]+.*#cobrar$/, { timeout: 60_000 });
  await expect(page.getByTestId("tab-title")).toContainText("Mesa");
});
/** Crea (si no hay) una mesa libre propia de esta prueba y devuelve su id. */
async function mesa(page: Page): Promise<string> {
  const c = client(), at = new Date().toISOString();
  try {
    const row = (await c.execute({ sql: `SELECT "id" FROM "DiningTable" WHERE "tenantId" = ? AND "name" = 'V21'`, args: [tenantId] })).rows[0];
    if (row) return String(row.id);
    const id = randomUUID();
    await c.execute({ sql: `INSERT INTO "DiningTable" ("id","tenantId","name","zone","capacity","isActive","createdAt","updatedAt") VALUES (?,?,'V21','Salón',4,1,?,?)`, args: [id, tenantId, at, at] });
    return id;
  } finally { c.close(); void page; }
}

test("horizontal: la barra sigue a la vista, sin desborde, y sin turno de caja no se ofrece «Enviar a caja»", async ({ page }) => {
  await login(page, S().ev);
  await page.setViewportSize({ width: 1080, height: 810 });
  await page.goto("/pos?nuevo=COUNTER");
  await add(page, "Gaseosa E2E", 1);
  await scrollSheet(page, "mid");
  expect(await barInView(page)).toBe(true);
  await shot(page, "05-horizontal");
  expect(await noOverflow(page)).toBe(true);
  const c = client();
  try {                                                                                                   // cierra el turno SOLO mientras dura esta comprobación
    await c.execute({ sql: `UPDATE "CashRegisterSession" SET "status" = 'CLOSED' WHERE "tenantId" = ? AND "status" = 'OPEN'`, args: [tenantId] });
    await page.reload(); await add(page, "Gaseosa E2E", 1);
    await expect(page.getByTestId("mode-pay")).toBeDisabled();
    await expect(page.getByTestId("order-bar-nocash")).toBeVisible();
    await expect(page.getByTestId("send-order")).toBeEnabled();                                           // tomar el pedido sigue siendo posible
    await shot(page, "06-sin-turno");
  } finally {
    await c.execute({ sql: `UPDATE "CashRegisterSession" SET "status" = 'OPEN' WHERE "tenantId" = ? AND "status" = 'CLOSED' AND "id" = (SELECT "id" FROM "CashRegisterSession" WHERE "tenantId" = ? ORDER BY "openedAt" DESC LIMIT 1)`, args: [tenantId, tenantId] });
    c.close();
  }
});

test("pantalla angosta (<768 px): la barra del pedido queda pegada al borde inferior del cajón, entera a la vista", async ({ page }) => {
  await login(page, S().ev);
  await page.setViewportSize({ width: 600, height: 960 });
  await page.goto("/pos?nuevo=COUNTER");
  await add(page, "Gaseosa E2E", 1);
  await scrollSheet(page, "mid");
  // V2-17: el cajón cubre la pantalla (y la navegación inferior): la barra queda pegada al borde inferior del cajón, entera a la vista y sin salirse
  const bar = await page.getByTestId("order-bar").boundingBox();
  const vh = await page.evaluate(() => window.innerHeight);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(vh + 1);
  expect(bar!.y + bar!.height).toBeGreaterThan(vh - 40);
  expect(await noOverflow(page)).toBe(true);
  await shot(page, "07-angosta");
});
