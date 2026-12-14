import { expect, test } from "@playwright/test";

// Fase 6c: aplicación instalable (PWA): manifiesto, íconos, service worker y página sin conexión, accesibles SIN iniciar sesión.
test("el manifiesto es válido y sus íconos existen", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  const m = await res.json();
  expect(m).toMatchObject({ name: "PequesSaaS", display: "standalone", start_url: "/dashboard", scope: "/", lang: "es-PE" });
  for (const i of m.icons.filter((x: { type: string }) => x.type === "image/png")) {
    const r = await request.get(i.src);
    expect(r.status(), i.src).toBe(200); expect(r.headers()["content-type"]).toContain("image/png");
    expect((await r.body()).length).toBeGreaterThan(500);
  }
  expect(m.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
});

test("el service worker se sirve sin caché y con alcance total; la página sin conexión no exige sesión", async ({ request }) => {
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["content-type"]).toMatch(/javascript/);
  expect(sw.headers()["cache-control"]).toContain("no-cache"); expect(sw.headers()["service-worker-allowed"]).toBe("/");
  const text = await sw.text();
  expect(text).toContain("/_next/static/"); expect(text).not.toMatch(/dashboard|families|api\//);                 // el worker no menciona pantallas ni datos
  const off = await request.get("/offline.html");
  expect(off.status()).toBe(200); expect(await off.text()).toContain("Sin conexión");
});

test("la página de inicio declara el manifiesto y el ícono de Apple; sin sesión, el panel sigue exigiendo iniciar sesión", async ({ page, request }) => {
  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-touch-icon\.png/);
  const r = await request.get("/dashboard", { maxRedirects: 0 });
  expect([302, 307]).toContain(r.status());                                                                          // la PWA no abre ninguna puerta
});
