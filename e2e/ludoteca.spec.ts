import { expect, test, type Page } from "@playwright/test";
import type { Seed } from "./support/db";

// Fase 2b (b) ingreso en ≤ 3 acciones con buscador, (c) extender tiempo con recálculo del cobro, (e) confirmación al cerrar caja.
// Parte de 300 familias sembradas, 3 tarifas (30 min S/10, 1 h S/18, 2 h S/30) y SIN turno de caja abierto.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });

async function login(page: Page, who: { email: string; password: string } = S().victim) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}
const money = (n: string) => new RegExp(`S\\/\\s*${n.replace(".", "\\.")}`);

/** Cuenta las acciones del usuario (clic, escribir, elegir) para medir cuántas lleva un flujo. */
function counter() {
  const steps: string[] = [];
  return { steps, act: async (name: string, fn: () => Promise<unknown>) => { steps.push(name); await fn(); } };
}

test("(b) ingresar un niño desde el dashboard en 3 acciones, con buscador y sin lista de cientos de nombres", async ({ page }) => {
  await login(page);
  const { steps, act } = counter();
  const panel = page.getByRole("region", { name: /Registrar ingreso a la ludoteca/ }).or(page.locator("section", { has: page.getByRole("heading", { name: "Registrar ingreso a la ludoteca" }) }));
  const t0 = Date.now();
  await act("escribir en el buscador", () => panel.getByLabel("Buscar menor, apoderado, DNI o teléfono").fill("mateo quispe k000"));
  const hit = panel.getByRole("button", { name: /Mateo Quispe k000/ });
  await expect(hit).toBeVisible();
  await act("pulsar al menor en los resultados", () => hit.click());
  // Todo lo demás ya viene resuelto: tarifa (la más corta) y pulsera (la siguiente libre)
  await expect(panel.getByLabel("Tarifa")).toHaveValue(/.+/);
  await expect(panel.getByLabel("Tarifa").locator("option:checked")).toContainText("30 minutos");
  await expect(panel.getByLabel("Pulsera")).toHaveValue("1");
  await act("pulsar «Registrar ingreso»", () => panel.getByRole("button", { name: "Registrar ingreso" }).click());
  await expect(page.getByText(/Mateo Quispe k000 ingresó con la pulsera 1/)).toBeVisible();
  console.log(`DESPUÉS: ${steps.length} acciones en ${Date.now() - t0} ms\n  - ${steps.join("\n  - ")}`);
  expect(steps.length).toBeLessThanOrEqual(3);

  // El panel está listo para el siguiente niño (buscador vacío)
  await expect(panel.getByLabel("Buscar menor, apoderado, DNI o teléfono")).toHaveValue("");
  // No hay lista de cientos de nombres: ni <select> de menores ni los otros 299 nombres en la página
  await page.goto("/playground");
  await expect(page.locator('select[name="childId"]')).toHaveCount(0);
  const html = await page.content();
  expect(html).not.toContain("Valentina Quispe k001");
  expect(html).not.toContain("Camila Quispe k003");
  // El niño quedó dentro, con su pulsera
  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("#1");
});

test("(b) el buscador entiende apoderado, DNI, teléfono y tildes; marca a quien ya está dentro y avisa de alergias", async ({ page }) => {
  await login(page);
  await page.goto("/playground");
  const q = page.getByLabel("Buscar menor, apoderado, DNI o teléfono");
  const results = page.getByRole("list", { name: "Resultados de la búsqueda" });
  await q.fill("sebastian quispe k004");                         // sin tilde
  await expect(results.getByRole("button", { name: /Sebastián Quispe k004/ })).toBeVisible();
  await q.fill("apoderado huamán k018");                         // por apoderado
  await expect(results.getByRole("listitem")).toHaveCount(1);
  await q.fill("10000005");                                      // por DNI
  await expect(results.getByRole("button", { name: /Isabella Quispe k005/ })).toBeVisible();
  await q.fill("910000009");                                     // por teléfono
  await expect(results.getByRole("button", { name: /Sofía Quispe k009/ })).toBeVisible();
  await q.fill("quispe");                                        // muchos: como máximo 8
  await expect(results.getByRole("button").first()).toBeVisible();
  expect(await results.getByRole("listitem").count()).toBeLessThanOrEqual(8);
  await q.fill("mateo quispe k000");                             // ya está dentro (test anterior)
  const inside = results.getByRole("button", { name: /Mateo Quispe k000/ });
  await expect(inside).toBeDisabled();
  await expect(inside).toContainText("Ya está dentro");
  await q.fill("zzzzqq");
  await expect(page.getByText(/No hay coincidencias/)).toBeVisible();
  await q.fill("a");                                             // una letra no consulta
  await expect(results).toHaveCount(0);
  // Alergia: el niño 7 tiene una; se muestra en el resultado y de forma destacada al elegirlo
  await q.fill("k007");
  const kid7 = results.getByRole("button").first();
  await expect(kid7).toContainText("Alerta");
  await kid7.click();
  await expect(page.getByText(/Alerta médica o alergia:.*maní/)).toBeVisible();
  await page.getByRole("button", { name: "Cambiar menor" }).click();
  await expect(q).toBeVisible();
});

test("(c) extender tiempo: recepción, administrador y dueño pueden; las docentes no (ni ven el botón)", async ({ page }) => {
  // Docente: ve a los niños en vivo (puede usar la ludoteca) pero NO el botón de extender
  await login(page, S().teacher);
  await page.goto("/playground/live");
  const asTeacher = page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" });
  await expect(asTeacher).toBeVisible();
  await expect(asTeacher.getByRole("button", { name: "Extender tiempo" })).toHaveCount(0);
  await expect(asTeacher.getByRole("button", { name: "Cobrar y dar salida" })).toHaveCount(0);   // tampoco cobra
  // Recepción: sí
  await page.context().clearCookies();
  await login(page, S().reception);
  await page.goto("/playground/live");
  await expect(page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" }).getByRole("button", { name: "Extender tiempo" })).toBeVisible();
  await page.context().clearCookies();
  await login(page, S().victim);                                                 // administrador
  await page.goto("/playground/live");
  await expect(page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" }).getByRole("button", { name: "Extender tiempo" })).toBeVisible();
});

test("(c) extender tiempo recalcula el cobro de salida", async ({ page }) => {
  await login(page);
  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" });
  await expect(card).toContainText("Contratado 30m");
  await expect(card.locator("p", { hasText: "Total a cobrar" })).toContainText(money("10.00"));
  await card.getByRole("button", { name: "Extender tiempo" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText(/Extender el tiempo de Mateo Quispe k000/)).toBeVisible();
  // Se muestran las tarifas activas con su precio; se elige «+60 min» (S/ 18.00)
  await expect(dlg.getByText("+30 min")).toBeVisible();
  const row = dlg.locator("form").filter({ hasText: "+60 min" });
  await expect(row).toContainText(money("18.00"));
  await row.getByRole("button", { name: "Extender" }).click();
  await expect(page.getByText(/Tiempo ampliado: \+60 min \(S\/\s*18\.00\)\. Contratado: 90 min/)).toBeVisible();
  const card2 = page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" });
  await expect(card2).toContainText("Contratado 90m (+60 ampliados)");
  await expect(card2.locator("p", { hasText: "Total a cobrar" })).toContainText(money("28.00")); // 10 + 18
  await expect(card2.getByText(/Tarifa 90 min \(incluye \+60 min ampliados\)/)).toBeVisible();
});

test("(c)+(e) cobro y salida con el total recalculado, y cierre de caja con confirmación", async ({ page }) => {
  await login(page);
  await page.goto("/cash-register");
  await page.getByRole("button", { name: "Abrir turno" }).click();
  await expect(page.getByText("Turno abierto")).toBeVisible();

  await page.goto("/playground/live");
  const card = page.getByRole("listitem").filter({ hasText: "Mateo Quispe k000" });
  await card.locator('select[name="pickup"]').selectOption({ index: 1 });
  await card.getByRole("button", { name: "Cobrar y dar salida" }).click();
  await expect(page.getByRole("heading", { name: "Comprobante interno" })).toBeVisible();
  await expect(page.getByText(/Tarifa 90 min \(incluye \+60 min ampliados\)/)).toBeVisible();
  await expect(page.getByText(/^Total\s*S\/\s*28\.00/)).toBeVisible();

  // Cierre con confirmación
  await page.goto("/cash-register?vista=resumen");
  const declared = page.getByLabel("Efectivo contado en caja (S/)");
  // texto inválido: error visible y NO se abre la confirmación
  await declared.fill("abc");
  await page.getByRole("button", { name: "Revisar cierre" }).click();
  await expect(page.getByText(/Indica el efectivo contado en soles/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // contado de menos: la confirmación muestra la diferencia y avisa; «Volver» NO cierra
  await declared.fill("20.00");
  await page.getByRole("button", { name: "Revisar cierre" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("Confirmar cierre de caja")).toBeVisible();
  await expect(dlg.getByText("Efectivo esperado")).toBeVisible();
  await expect(dlg.getByTestId("close-diff")).toHaveText(/-S\/\s*8\.00/);
  await expect(dlg.getByText(/supera S\/ 5\.00/)).toBeVisible();
  await dlg.getByRole("button", { name: "Volver y contar de nuevo" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Turno abierto")).toBeVisible(); // sigue abierto
  // contado correcto: diferencia 0 y recién al confirmar se cierra
  await declared.fill("28.00");
  await page.getByRole("button", { name: "Revisar cierre" }).click();
  await expect(page.getByRole("dialog").getByTestId("close-diff")).toHaveText(/S\/\s*0\.00/);
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar cierre" }).click();
  await expect(page.getByRole("button", { name: "Abrir turno" })).toBeVisible();
  const closed = page.getByRole("row").filter({ hasText: "Víctima E2E" }).first();
  await expect(closed).toContainText(money("28.00"));
});
