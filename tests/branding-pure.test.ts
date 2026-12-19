import { describe, expect, it } from "vitest";
import { AA_TEXT, DARK_BG, LIGHT_BG, accessible, brandCss, brandTheme, contrast, isHex, textOn } from "@/lib/branding/colors";

describe("marca blanca: colores con contraste garantizado", () => {
  it("contraste WCAG conocido: negro/blanco 21:1, mismo color 1:1", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
    expect(textOn("#ffef00")).toBe("#1c1714"); expect(textOn("#1d4ed8")).toBe("#ffffff");
  });

  it("un color ya accesible se respeta tal cual en el tema claro", () => {
    const r = accessible("#1d4ed8", LIGHT_BG);
    expect(r).toEqual({ color: "#1d4ed8", text: "#ffffff", adjusted: false });
  });

  it("un amarillo claro se oscurece SOLO lo necesario en el tema claro y cumple AA con su texto y con el fondo", () => {
    const r = accessible("#ffd60a", LIGHT_BG);
    expect(r.adjusted).toBe(true);
    expect(contrast(r.color, r.text)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(r.color, LIGHT_BG)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it("un azul oscuro se aclara para el tema oscuro y cumple AA", () => {
    const r = accessible("#1e3a8a", DARK_BG);
    expect(r.adjusted).toBe(true);
    expect(contrast(r.color, DARK_BG)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(r.color, r.text)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it("para CUALQUIER color, los dos temas cumplen AA (muestreo de todo el espacio RGB)", () => {
    for (let r = 0; r < 256; r += 51) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 51) {
      const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      const t = brandTheme(hex);
      expect(contrast(t.light.primary, t.light.text), hex).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(t.light.primary, LIGHT_BG), hex).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(t.dark.primary, t.dark.text), hex).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(t.dark.primary, DARK_BG), hex).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it("el CSS solo lleva colores #rrggbb validados (nada inyectable)", () => {
    const css = brandCss(brandTheme("#7c3aed", "#f59e0b"));
    expect(css.startsWith(":root{--primary:#")).toBe(true);
    expect(css).toContain(".dark{--primary:#");
    expect(css).not.toMatch(/[<>"'`;]\s*[a-z-]+\s*:\s*url|expression|javascript|\}\s*[a-z]/i);
    expect(brandTheme("#7c3aed", "red; } body { display:none").accent).toBe("#7c3aed");   // un acento inválido se ignora
    expect(isHex("#12345g")).toBe(false); expect(isHex("#123456")).toBe(true);
    expect(brandCss({ light: { primary: "red", text: "#fff" }, dark: { primary: "#000000", text: "#ffffff" }, accent: "#000000", adjusted: { light: false, dark: false } })).toBe("");
  });
});
