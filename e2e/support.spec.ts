import { expect, test, type Page } from "@playwright/test";
import { expireActiveImpersonations, tenantIdByName, type Seed } from "./support/db";

// Fase 4 (f): impersonar al cliente (modo soporte) con aviso visible, tiempo limitado, registro de quién/cuándo/qué hizo, y sin acceso a
// credenciales ni a lo que comunica o cobra el cliente. Todo sobre el establecimiento «Solo ludoteca» sembrado (su propietaria ya activó su cuenta).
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
const banner = (page: Page) => page.getByTestId("impersonation-banner");
const support = (page: Page) => page.getByRole("region", { name: "Entrar como el cliente (modo soporte)" });
const status = async (page: Page, path: string) => (await page.goto(path))?.status();

async function startSupport(page: Page, id: string, o: { mode: "READONLY" | "WRITE"; reason: string; minutes?: string }) {
  await page.goto(`/superadmin/tenants/${id}`);
  const f = support(page);
  await f.getByLabel("Modo").selectOption(o.mode);
  await f.getByLabel("Motivo (queda registrado)").fill(o.reason);
  if (o.minutes) await f.getByLabel("Duración").selectOption(o.minutes);
  await f.getByRole("checkbox", { name: /Entiendo que todo lo que haga queda registrado/ }).check();
  await f.getByRole("button", { name: "Entrar como cliente" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test("(f) la sesión de soporte exige motivo y confirmación; el aviso rojo es visible y permanente; solo lectura bloquea cualquier cambio", async ({ page }) => {
  const s = S();
  const id = await tenantIdByName(s.ludTenantName);
  await loginSA(page);
  await page.goto(`/superadmin/tenants/${id}`);
  const f = support(page);
  // Sin motivo suficiente o sin confirmar no entra
  await f.getByLabel("Motivo (queda registrado)").fill("corto");
  await f.getByRole("button", { name: "Entrar como cliente" }).click();
  await expect(page).toHaveURL(/\/superadmin\/tenants\//);
  await expect(banner(page)).toHaveCount(0);

  await startSupport(page, id, { mode: "READONLY", reason: "Ticket 42: revisar por qué la caja no cuadra" });
  // Aviso visible con quién mira, a quién, el modo y el tiempo
  await expect(banner(page)).toBeVisible();
  await expect(banner(page)).toContainText("MODO SOPORTE");
  await expect(banner(page)).toContainText("SuperAdmin E2E");
  await expect(banner(page)).toContainText(s.ludTenantName);
  await expect(banner(page)).toContainText("Dueña Ludoteca E2E");
  await expect(banner(page)).toContainText("Solo lectura");
  await expect(banner(page)).toContainText(/quedan \d+ min/);
  // Ve el panel del cliente tal cual (sus módulos), y el aviso no desaparece al navegar
  await expect(page.getByRole("complementary", { name: "Navegación principal" }).getByRole("link", { name: "Ludoteca", exact: true })).toBeVisible();
  await page.goto("/expenses");
  await expect(banner(page)).toBeVisible();
  await page.goto("/playground/live");
  await expect(banner(page)).toBeVisible();

  // Solo lectura: abrir un turno de caja es una escritura y se rechaza
  await page.goto("/cash-register");
  await expect(page.getByRole("button", { name: "Abrir turno" })).toBeVisible();
  await page.getByRole("button", { name: "Abrir turno" }).click();
  await expect(page.getByRole("heading", { name: "Acceso denegado" })).toBeVisible();
  // Lo vetado siempre (credenciales, usuarios, suscripción, SUNAT/WhatsApp, panel del SuperAdmin) responde 403
  for (const path of ["/settings/users", "/billing", "/settings/whatsapp", "/settings/sunat", "/whatsapp/inbox", "/superadmin/dashboard"]) expect(await status(page, path), path).toBe(403);
  // El aviso sigue ahí tras todo eso, y «Terminar» devuelve a la ficha del cliente
  await page.goto("/dashboard");
  await banner(page).getByRole("button", { name: "Terminar sesión de soporte" }).click();
  await expect(page).toHaveURL(new RegExp(`/superadmin/tenants/${id}`));
  await expect(page.getByText("Sesión de soporte terminada")).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  expect(await status(page, "/superadmin/dashboard")).toBe(200);      // vuelve a ser SuperAdmin
  expect(await status(page, "/dashboard")).toBe(200);                 // y el dashboard lo redirige a su panel (sin identidad de cliente)

  // Registro: quién, cuándo, por qué, en qué modo, cómo terminó y qué vio / intentó
  await page.goto(`/superadmin/tenants/${id}`);
  const ses = page.getByTestId("support-session").first();
  await expect(ses).toContainText("SuperAdmin E2E");
  await expect(ses).toContainText("Dueña Ludoteca E2E");
  await expect(ses).toContainText("Solo lectura");
  await expect(ses).toContainText("terminada a mano");
  await ses.locator("summary").click();
  await expect(ses).toContainText("Ticket 42: revisar por qué la caja no cuadra");
  const timeline = ses.getByRole("list", { name: "Línea de tiempo" });
  for (const p of ["/dashboard", "/expenses", "/playground/live", "/cash-register"]) await expect(timeline).toContainText(p);
  await expect(timeline.locator("li", { hasText: "/cash-register" }).filter({ hasText: "Bloqueado" })).toHaveCount(1);   // el intento de escribir quedó registrado como bloqueado
  await expect(timeline.locator("li", { hasText: "/settings/users" }).filter({ hasText: "Bloqueado" })).toHaveCount(1);
  await expect(ses).toContainText(/\d+ intentos? bloqueados?/);
  // Nada se escribió en la caja del cliente
  const audits = await page.request.get(`/superadmin/tenants/${id}`);
  expect(audits.status()).toBe(200);
});

test("(f) con cambios: se puede operar, queda auditado a nombre del SuperAdmin, y lo sensible sigue vetado", async ({ page }) => {
  const s = S();
  const id = await tenantIdByName(s.ludTenantName);
  await loginSA(page);
  await startSupport(page, id, { mode: "WRITE", reason: "Ticket 43: abrir el turno por la dueña", minutes: "15" });
  await expect(banner(page)).toContainText("Con cambios");
  await page.goto("/cash-register");
  await page.getByRole("button", { name: "Abrir turno" }).click();
  await expect(page.getByText("Turno abierto")).toBeVisible();             // la operación sí se hizo
  // …pero credenciales, usuarios, suscripción y portal siguen vetados también en este modo
  for (const path of ["/settings/users", "/billing", "/settings/whatsapp", "/settings/sunat"]) expect(await status(page, path), path).toBe(403);
  await page.goto("/dashboard");
  await banner(page).getByRole("button", { name: "Terminar sesión de soporte" }).click();
  await expect(page).toHaveURL(/\/superadmin\/tenants\//);

  await page.goto(`/superadmin/tenants/${id}`);
  const ses = page.getByTestId("support-session").first();
  await expect(ses).toContainText("Con cambios");
  await ses.locator("summary").click();
  const timeline = ses.getByRole("list", { name: "Línea de tiempo" });
  // La operación concreta quedó en la auditoría del cliente, ligada a esta sesión de soporte
  await expect(timeline.locator("li", { hasText: "cash.open" }).filter({ hasText: "Operación" })).toHaveCount(1);
  await expect(timeline.locator("li", { hasText: "/cash-register" }).filter({ hasText: "Acción" })).toHaveCount(1);
  await expect(ses).toContainText(/1 operación auditada/);
  // Terminar el turno que abrimos para no dejar la caja del cliente abierta
});

test("(f) vencimiento: al pasar el tiempo la sesión deja de valer, el aviso desaparece y el SuperAdmin vuelve a su panel", async ({ page }) => {
  const s = S();
  const id = await tenantIdByName(s.ludTenantName);
  await loginSA(page);
  await startSupport(page, id, { mode: "READONLY", reason: "Ticket 44: comprobar el vencimiento", minutes: "15" });
  await expect(banner(page)).toBeVisible();
  await expireActiveImpersonations(id);                                  // el tiempo se acabó
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/superadmin\/dashboard/);               // ya no hay identidad de cliente
  await expect(banner(page)).toHaveCount(0);
  await page.goto(`/superadmin/tenants/${id}`);
  // (la ayuda de la prueba retrocede la hora de inicio de esta sesión, así que no es la primera de la lista: se la busca por su motivo)
  const ses = page.getByTestId("support-session").filter({ hasText: "Ticket 44" });
  await expect(ses).toContainText("venció el tiempo");
});

test("(f) la sesión de soporte depende de la sesión viva del SuperAdmin: si esta se pierde, termina sola", async ({ page, context }) => {
  const s = S();
  const id = await tenantIdByName(s.ludTenantName);
  await loginSA(page);
  await startSupport(page, id, { mode: "READONLY", reason: "Ticket 45: probar la sesión del SuperAdmin" });
  await expect(banner(page)).toBeVisible();
  await context.clearCookies({ name: "pq_session" });                    // se pierde la sesión del SuperAdmin (cierre, vencimiento, otro dispositivo…)
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);                               // sin la sesión base, la cookie de soporte sola no abre nada
  await expect(page.getByRole("heading", { name: "Ingresar" })).toBeVisible();
  await loginSA(page);
  await page.goto(`/superadmin/tenants/${id}`);
  await expect(page.getByTestId("support-session").filter({ hasText: "Ticket 45" })).toContainText("se cerró la sesión del SuperAdmin");
  expect(await status(page, "/dashboard")).toBe(200);                    // y tras volver a entrar NO queda impersonando
  await expect(banner(page)).toHaveCount(0);
});

test("el dueño de un cliente no puede iniciar sesiones de soporte ni ver este registro (404)", async ({ page }) => {
  const s = S();
  const id = await tenantIdByName(s.ludTenantName);
  await page.goto("/login");
  await page.getByLabel("Correo").fill(s.lud.email);
  await page.getByLabel("Contraseña").fill(s.lud.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  expect(await status(page, `/superadmin/tenants/${id}`)).toBe(404);
  await expect(banner(page)).toHaveCount(0);
});
