// Genera los íconos PNG de la PWA a partir del ícono vectorial de la marca (app/icon.svg), con el Chromium de Playwright (ya es dependencia de desarrollo).
// Uso (solo si cambia el ícono):  node scripts/make-icons.mjs
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";

const svg = readFileSync("app/icon.svg", "utf8");
const glyph = svg.replace(/<rect [^>]*\/>/, "").replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");   // solo la figura (sin el fondo redondeado)
const BG = "#f59e0b";
// «any»: fondo redondeado como el ícono de la marca. «maskable»: fondo a sangre y figura dentro de la zona segura (80 %), para que el sistema lo recorte.
const any = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${BG}"/>${glyph}</svg>`;
const maskable = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 64 64"><rect width="64" height="64" fill="${BG}"/><g transform="translate(6.4 6.4) scale(0.8)">${glyph}</g></svg>`;
const jobs = [["icons/icon-192.png", any(192), 192], ["icons/icon-512.png", any(512), 512], ["icons/icon-maskable-512.png", maskable(512), 512], ["icons/apple-touch-icon.png", maskable(180), 180]];

mkdirSync("public/icons", { recursive: true });
const browser = await chromium.launch();
for (const [file, markup, size] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup}</body></html>`);
  await page.screenshot({ path: `public/${file}`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
  console.log("generado public/" + file);
}
await browser.close();
