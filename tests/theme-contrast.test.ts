import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Verifica con la fórmula WCAG 2.x que los pares texto/fondo del tema cumplen contraste AA (4,5:1 texto; 3:1 iconos y controles), en claro y oscuro.
const css = readFileSync("app/globals.css", "utf8");

function block(selector: string) {
  const start = css.indexOf(selector + " {");
  const end = css.indexOf("\n}", start);
  return css.slice(start, end);
}
function tokens(sel: string): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {};
  for (const m of block(sel).matchAll(/--([\w-]+):\s*oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)\s*;/g)) out[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4])];
  return out;
}
const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** OKLCH → sRGB lineal (con recorte al gamut) */
function lin([L, C, h]: [number, number, number]): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}
const lum = ([r, g, b]: number[]) => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
const mix = (top: number[], bottom: number[], alpha: number) => top.map((v, i) => v * alpha + bottom[i]! * (1 - alpha));

describe("la propia fórmula de contraste (para que la prueba no sea vacua)", () => {
  it("blanco sobre negro ≈ 21:1 y un gris medio sobre blanco queda por debajo de 4,5:1", () => {
    expect(ratio(lin([1, 0, 0]), lin([0, 0, 0]))).toBeCloseTo(21, 0);
    expect(ratio(lin([0.75, 0, 0]), lin([1, 0, 0]))).toBeLessThan(4.5);
  });
  it("un color claro sobre crema NO pasa (detecta paletas ilegibles)", () => {
    expect(ratio(lin([0.8, 0.12, 70]), lin([0.985, 0.01, 85]))).toBeLessThan(3);
  });
});

for (const theme of [":root", ".dark"] as const) {
  const t = tokens(theme);
  const c = (k: string) => { if (!t[k]) throw new Error(`falta --${k} en ${theme}`); return lin(t[k]!); };
  describe(`contraste AA — tema ${theme === ":root" ? "claro" : "oscuro"}`, () => {
    const text: [string, string, string][] = [
      ["foreground", "background", "texto principal"], ["foreground", "card", "texto en tarjetas"], ["card-foreground", "card", "texto de tarjeta"],
      ["muted-foreground", "background", "texto secundario sobre fondo"], ["muted-foreground", "card", "texto secundario en tarjetas"], ["muted-foreground", "muted", "texto secundario sobre muted"],
      ["primary-foreground", "primary", "botón principal"], ["secondary-foreground", "secondary", "botón secundario"], ["accent-foreground", "accent", "acento"],
      ["popover-foreground", "popover", "ventanas emergentes"], ["sidebar-foreground", "sidebar", "barra lateral"], ["sidebar-accent-foreground", "sidebar-accent", "elemento activo del menú"],
      ["muted-foreground", "sidebar", "texto secundario en la barra lateral"], ["foreground", "card", "botón de contorno (foreground sobre card)"], ["banner-foreground", "banner", "aviso de modo soporte"], ["banner", "banner-foreground", "botón «Terminar» del aviso de soporte"],
    ];
    for (const [fg, bg, name] of text) it(`${name} (${fg} sobre ${bg}) ≥ 4,5:1`, () => expect(ratio(c(fg), c(bg))).toBeGreaterThanOrEqual(4.5));

    for (const s of ["success", "warning", "danger", "info"]) for (const surface of ["background", "card"]) {
      it(`texto ${s}-fg sobre ${s}/10 encima de ${surface} ≥ 4,5:1`, () => expect(ratio(c(`${s}-fg`), mix(c(s), c(surface), 0.1))).toBeGreaterThanOrEqual(4.5));
    }
    it("botón destructivo (destructive sobre destructive/10) ≥ 4,5:1", () => expect(ratio(c("destructive"), mix(c("destructive"), c("background"), 0.1))).toBeGreaterThanOrEqual(4.5));

    for (const m of ["playground", "daycare", "reservations", "cash", "clients", "settings"]) for (const surface of ["background", "card", "sidebar"]) {
      it(`icono mod-${m} sobre ${surface} ≥ 3:1`, () => expect(ratio(c(`mod-${m}`), c(surface))).toBeGreaterThanOrEqual(3));
    }
  });
}

describe("modo claro por defecto", () => {
  it("el layout raíz no fuerza la clase dark y el script solo la añade si se eligió", () => {
    const layout = readFileSync("app/layout.tsx", "utf8");
    expect(layout).not.toMatch(/className=\{cn\("dark"/);
    expect(readFileSync("lib/theme.ts", "utf8")).toContain('==="dark"');
  });
});
