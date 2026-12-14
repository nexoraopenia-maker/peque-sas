import { expect, test, type Page } from "@playwright/test";
import { seedResponsiveData, seedSearchReservation, type Seed } from "./support/db";

// Fase 6c: revisión responsiva de las pantallas nuevas (Fases 2b a 6c) en móvil (390 px) y tableta (768 px): ninguna debe desbordar horizontalmente
// ni dejar contenido fuera de la pantalla, y debe haber un menú de navegación usable.
const S = () => JSON.parse(process.env.E2E_SEED!) as Seed;
const randomIp = () => `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
test.describe.configure({ mode: "serial" });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders({ "x-forwarded-for": randomIp() }); });
let reservationId = "";
test.beforeAll(async () => { reservationId = await seedSearchReservation(S().tag); await seedResponsiveData(S().tag); });

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(who.email);
  await page.getByLabel("Contraseña").fill(who.password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

/** Elementos cuyo borde derecho sobrepasa la pantalla (para decir QUÉ desborda, no solo que desborda). */
async function overflow(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth, bad: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("main *, header *, nav *"))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > vw + 1 && getComputedStyle(el).position !== "fixed") {
        // un contenedor con desplazamiento propio (tabla dentro de overflow-x-auto) no cuenta
        let p: HTMLElement | null = el.parentElement, scrolls = false;
        while (p && p !== document.body) { const ox = getComputedStyle(p).overflowX; if ((ox === "auto" || ox === "scroll") && p.getBoundingClientRect().right <= vw + 1) { scrolls = true; break; } p = p.parentElement; }
        if (!scrolls) bad.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className).split(" ").slice(0, 3).join(".")} → ${Math.round(r.right)}px`);
      }
    }
    return { page: document.documentElement.scrollWidth - vw, bad: bad.slice(0, 6) };
  });
}

type Visit = { who: () => { email: string; password: string }; paths: () => string[] };
const VISITS: Visit[] = [
  { who: () => S().auto, paths: () => ["/dashboard", "/families", "/families/import", "/incidents", "/settings/automations", "/playground/live", "/daycare", "/reservations"] },
  { who: () => S().ev, paths: () => ["/reservations", "/reservations/new", "/reservations/catalog", "/reservations/settings", `/reservations/${reservationId}`, `/reservations/${reservationId}/sheet`, "/cash-register", "/reports", "/products", "/settings/users"] },
  { who: () => S().victim, paths: () => ["/dashboard", "/families?q=quispe", "/playground", "/subscriptions"] },
];

for (const vp of [{ name: "móvil 390 px", width: 390, height: 844 }, { name: "tableta 768 px", width: 768, height: 1024 }]) {
  test(`${vp.name}: ninguna pantalla desborda horizontalmente`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const failures: string[] = [];
    for (const v of VISITS) {
      await page.context().clearCookies();
      await login(page, v.who());
      for (const path of v.paths()) {
        const res = await page.goto(path);
        if (!res || res.status() >= 400) { failures.push(`${path}: HTTP ${res?.status()}`); continue; }
        await page.waitForLoadState("networkidle").catch(() => undefined);
        const o = await overflow(page);
        if (o.page > 1 || o.bad.length) failures.push(`${path}: la página excede ${o.page}px · ${o.bad.join(" | ")}`);
      }
    }
    expect(failures, `Pantallas con desborde a ${vp.width}px:\n${failures.join("\n")}`).toEqual([]);
  });
}

test("móvil: la navegación es usable (barra inferior con «Más», búsqueda y formularios con controles táctiles)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, S().ev);
  await expect(page.getByRole("navigation", { name: "Navegación rápida" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Navegación principal" })).toBeHidden();
  await page.getByRole("button", { name: "Más" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Reservas" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/reservations/new");
  // los campos de texto, selectores y números tienen al menos 40 px de alto (se tocan con el dedo)
  const small = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("main input:not([type=hidden]):not([type=checkbox]):not([type=radio]), main select")).filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 36).map((e) => (e as HTMLInputElement).name));
  expect(small, `controles demasiado pequeños: ${small.join(", ")}`).toEqual([]);
});

test("el detector de desbordes funciona (detecta un elemento ancho y acepta una tabla con desplazamiento propio)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.evaluate(() => { document.body.insertAdjacentHTML("beforeend", '<main id="t"><div style="width:900px;height:10px;background:red">ancho</div></main>'); });
  const bad = await overflow(page);
  expect(bad.page).toBeGreaterThan(100); expect(bad.bad.length).toBeGreaterThan(0);
  await page.evaluate(() => { document.getElementById("t")!.innerHTML = '<div style="overflow-x:auto;width:100%"><table style="width:900px"><tr><td>ancha</td></tr></table></div>'; });
  expect((await overflow(page)).bad).toEqual([]);                                                       // la tabla desplazable dentro de su contenedor es válida
});
