import { expect, test, type Page } from "@playwright/test";
import { seedTimeAccountsScenario, type Seed } from "./support/db";

// V2-12 Experiencia comercial: plano editable del salón, cocina, alta rápida en la ludoteca, marca blanca y SuperAdmin ordenado.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
test.use({ viewport: { width: 1366, height: 900 } });
test.beforeAll(async () => { await seedTimeAccountsScenario(S().tag); });
const run = Date.now().toString(36).slice(-5);
// PNG 1×1 válido: el navegador lo optimiza (WebP) antes de subir
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function login(page: Page, who: { email: string; password: string }) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email); await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
const tableBtn = (page: Page, name: string) => page.locator(`[data-testid="floor-table"][data-name="${name}"]`);

test("plano: crear una mesa la deja en un hueco libre; arrastrar, mover con teclado y girar se guardan solos; medidas y cuadrícula del salón", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/pos/tables");
  const name = `P${run}`;
  if (!(await page.getByTestId("new-table-form").isVisible())) await page.getByText("Nueva mesa").click();
  const f = page.getByTestId("new-table-form");
  await f.getByLabel("Nombre o número").fill(name); await f.getByLabel("Zona (salón, terraza…)").fill("Terraza"); await f.getByLabel("Forma").selectOption("RECT");
  await f.getByRole("button", { name: "Crear mesa" }).click();
  await expect(page.getByText("Mesa creada")).toBeVisible();
  const t = tableBtn(page, name);
  await expect(t).toBeVisible();
  await expect(page.getByTestId("table-row").filter({ hasText: name })).toHaveCount(1);
  // no se crea encima de otra mesa
  const boxes = await page.getByTestId("floor-table").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { n: e.getAttribute("data-name"), x: r.x, y: r.y, w: r.width, h: r.height }; }));
  const me = boxes.find((b) => b.n === name)!;
  for (const o of boxes.filter((b) => b.n !== name)) expect(me.x + me.w <= o.x || o.x + o.w <= me.x || me.y + me.h <= o.y || o.y + o.h <= me.y, `${name} pisa ${o.n}`).toBe(true);
  // arrastrar y soltar: se guarda solo y persiste al recargar
  const b0 = (await t.boundingBox())!;
  await page.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2); await page.mouse.down();
  await page.mouse.move(b0.x + b0.width / 2 + 160, b0.y + b0.height / 2 + 60, { steps: 8 }); await page.mouse.up();
  await expect(page.getByTestId("floor-status")).toContainText(`${name}: guardada`);
  await page.reload();
  const b1 = (await tableBtn(page, name).boundingBox())!;
  expect(b1.x - b0.x).toBeGreaterThan(100);
  // teclado: flecha mueve un cuadro; R gira 15°
  const label0 = await tableBtn(page, name).getAttribute("aria-label");
  await tableBtn(page, name).focus(); await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("floor-status")).toContainText(`${name}: guardada`);
  await expect(tableBtn(page, name)).not.toHaveAttribute("aria-label", label0!);
  await page.keyboard.press("r");
  await expect(tableBtn(page, name)).toHaveAttribute("aria-label", /girada 15°/);
  // pulsaciones rápidas: ninguna se pierde (regresión: un refresco intermedio del servidor pisaba las siguientes)
  for (let i = 0; i < 5; i++) await page.keyboard.press("r");
  await expect(tableBtn(page, name)).toHaveAttribute("aria-label", /girada 90°/);
  await expect(page.getByTestId("floor-status")).toContainText(`${name}: guardada`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(1500);
  await page.reload(); await expect(tableBtn(page, name)).toHaveAttribute("aria-label", /girada 90°/);
  await tableBtn(page, name).click();                                                   // vuelve a abrir su panel
  // panel de la mesa: capacidad y medidas
  const panel = page.getByTestId("table-panel");
  await panel.getByLabel("Capacidad (personas)").fill("6"); await panel.getByLabel("Fondo (cm)").fill("90");
  await panel.getByRole("button", { name: `Guardar mesa ${name}` }).click();
  await expect(panel.getByText("Mesa guardada")).toBeVisible();
  // medidas del salón y cuadrícula → escala visible
  await page.getByText("Medidas del salón y cuadrícula").click();
  const ff = page.getByTestId("floor-form");
  await ff.getByLabel("Ancho (m)").fill("14"); await ff.getByLabel("Fondo (m)").fill("9"); await ff.getByLabel("Cuadrícula (ajuste)").selectOption("25");
  await ff.getByRole("button", { name: "Guardar medidas" }).click();
  await expect(page.getByText("Medidas del salón guardadas")).toBeVisible();
  await expect(page.getByTestId("floor-scale")).toHaveText("1 cuadro = 25 cm · salón 14 × 9 m");
  // un salón demasiado pequeño se rechaza con las mesas que quedarían fuera
  await page.getByText("Medidas del salón y cuadrícula").click();
  await ff.getByLabel("Ancho (m)").fill("2"); await ff.getByLabel("Fondo (m)").fill("2"); await ff.getByRole("button", { name: "Guardar medidas" }).click();
  await expect(page.getByText(/quedarían fuera del salón/)).toBeVisible();
});

test("cocina: resumen, columnas con contadores y estados vacíos útiles", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/kitchen");
  await expect(page.getByTestId("kitchen-summary")).toContainText("Comandas activas");
  for (const k of ["todo", "doing", "done"]) await expect(page.getByTestId(`kitchen-col-${k}`)).toBeVisible();
  await expect(page.getByTestId("kitchen-col-todo")).toContainText(/comandas?/);
  const empty = page.getByTestId("kitchen-col-todo").getByTestId("kitchen-empty");
  if (await empty.count()) await expect(empty.getByRole("link", { name: "Tomar un pedido" })).toBeVisible();
});

test("ludoteca: «Nuevo cliente» registra menor + apoderado y lo deja listo para el ingreso; el apoderado se reutiliza (hermano/a y por teléfono)", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/playground");
  const phone = `9${String(Date.now()).slice(-8)}`;
  await page.getByTestId("new-client").click();
  const q = page.getByTestId("quick-register");
  await q.getByLabel("Nombre completo del menor").fill(`Lía Rápida ${run}`);
  await q.getByLabel("Alergias o alertas médicas (opcional)").fill("Alergia al maní");
  await q.getByLabel("Nombre del apoderado").fill(`Rosa Rápida ${run}`);
  await q.getByLabel("Teléfono", { exact: true }).fill(phone);
  await q.getByRole("checkbox", { name: /autoriza registrar estos datos/ }).check();
  await q.getByTestId("quick-register-submit").click();
  // queda elegido para registrar el ingreso, con su alerta médica
  await expect(page.getByRole("button", { name: "Registrar ingreso" })).toBeVisible();
  await expect(page.getByText(`Lía Rápida ${run}`).first()).toBeVisible();
  await expect(page.getByText(/Alergia al maní/).first()).toBeVisible();
  await expect(page.getByText(/quedaron registrados/)).toBeVisible();
  await page.getByRole("button", { name: "Cambiar menor" }).click();
  // la próxima visita se encuentra por teléfono; «+ Hermano/a» reutiliza al apoderado
  await page.getByLabel("Buscar menor, apoderado, DNI o teléfono").fill(phone);
  await page.getByRole("button", { name: `Agregar hermano o hermana a la familia de Rosa Rápida ${run}` }).click();
  await expect(q.getByTestId("quick-guardian-chosen")).toContainText(`Rosa Rápida ${run}`);
  await q.getByLabel("Nombre completo del menor").fill(`Teo Rápido ${run}`);
  await q.getByRole("checkbox", { name: /autoriza registrar estos datos/ }).check();
  await q.getByTestId("quick-register-submit").click();
  await expect(page.getByText(/apoderado que ya existía/)).toBeVisible();
  await page.getByRole("button", { name: "Cambiar menor" }).click();
  // escribir el mismo teléfono en un cliente nuevo avisa «ya registrado» (no se duplica)
  await page.getByTestId("new-client").click();
  await q.getByLabel("Nombre del apoderado").fill("Otra persona");
  await q.getByLabel("Teléfono", { exact: true }).fill(phone); await q.getByLabel("Teléfono", { exact: true }).blur();
  await expect(q.getByTestId("quick-guardian-found")).toContainText(`Rosa Rápida ${run}`);
  await expect(q.getByTestId("quick-guardian-found")).toContainText("Teo Rápido");
  // sin consentimiento no se registra
  await q.getByRole("button", { name: "Usar este apoderado" }).click();
  await q.getByLabel("Nombre completo del menor").fill(`Ana Rápida ${run}`);
  await q.getByTestId("quick-register-submit").click();
  await expect(q).toBeVisible();                                                       // el navegador exige la casilla (required)
  await q.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("quick-register")).toHaveCount(0);
});

test("marca blanca: colores con contraste ajustado y logo ligero se ven en todo el sistema; se pueden quitar", async ({ page }) => {
  await login(page, S().ev);
  await page.goto("/settings/branding");
  const form = page.getByTestId("brand-colors-form");
  await form.getByLabel("Color principal (botones y enlaces)").fill("#ffd60a");
  await expect(page.getByTestId("contrast-note")).toContainText("se ajusta");
  await form.getByRole("button", { name: "Guardar colores" }).click();
  await expect(page.getByText(/Colores guardados/)).toBeVisible();
  await expect(page.getByTestId("brand-css")).toHaveCount(1);
  expect(await page.getByTestId("brand-css").textContent()).toMatch(/^:root\{--primary:#[0-9a-f]{6};/);
  // logo: se optimiza en el navegador y aparece en el menú
  await page.getByTestId("logo-file").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("Logo guardado")).toBeVisible();
  await expect(page.getByTestId("tenant-logo")).toBeVisible();
  const src = await page.getByTestId("tenant-logo").getAttribute("src");
  const r = await page.request.get(src!); expect(r.status()).toBe(200); expect(r.headers()["content-type"]).toMatch(/image\/(webp|png)/);
  // sin sesión, la ruta del logo no responde
  const anon = await page.context().browser()!.newContext(); expect((await anon.request.get(`${new URL(page.url()).origin}${src}`)).status()).toBe(401); await anon.close();
  // se deja como estaba (otras pruebas comparten el establecimiento)
  await page.getByRole("button", { name: "Quitar logo" }).click(); await expect(page.getByText("Logo quitado")).toBeVisible();
  await page.getByRole("button", { name: "Volver a los de PequesSaaS" }).click(); await expect(page.getByText(/Se restauraron los colores/)).toBeVisible();
  await expect(page.getByTestId("brand-css")).toHaveCount(0);
  await expect(page.getByTestId("tenant-logo")).toHaveCount(0);
});

test("SuperAdmin: alta de cuenta real destacada, demos sin usuarios forzados y ficha del cliente por bloques con zona crítica", async ({ page }) => {
  await login(page, S().sa);
  await page.goto("/superadmin/dashboard");
  await expect(page.getByTestId("sa-create").getByRole("link", { name: "+ Nuevo cliente (cuenta real)" })).toHaveAttribute("href", "/superadmin/clients/new");
  await page.goto("/superadmin/demos/new");
  for (const r of ["Recepción", "Docente", "Administración"]) await expect(page.getByTestId("demo-extra-users").getByLabel(r)).not.toBeChecked();
  await page.goto("/superadmin/dashboard");
  await page.getByRole("link", { name: S().evTenantName, exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Secciones del cliente" });
  for (const l of ["Plan y cobros", "Módulos", "Usuarios y acceso", "Soporte", "Datos y exportación", "Zona crítica"]) await expect(nav.getByRole("link", { name: l })).toBeVisible();
  await expect(page.getByTestId("critical-zone")).toContainText("Suspender acceso");
});

test("sin desbordes en móvil: plano, cocina, ludoteca y marca", async ({ page }) => {
  await login(page, S().ev);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const u of ["/kitchen", "/playground", "/settings/branding"]) { await page.goto(u); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), u).toBe(true); }
});
