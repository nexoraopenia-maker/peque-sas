/**
 * Marca blanca (V2-12): colores del establecimiento con contraste garantizado (WCAG 2.1 AA). Lógica pura, también se usa en el navegador para la vista previa.
 * El color elegido se respeta todo lo posible: si en el tema claro o en el oscuro no alcanza el contraste mínimo, se aclara u oscurece SOLO lo necesario
 * (y se avisa). Solo se aceptan colores #RRGGBB, así que nada de lo que escriba el usuario llega al CSS sin validar.
 */
export const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHex = (v: unknown): v is string => typeof v === "string" && HEX.test(v);
/** Fondos de la aplicación (aprox. de --background en globals.css) y textos posibles sobre el color de marca. */
export const LIGHT_BG = "#fbf8f2", DARK_BG = "#1f1a16", LIGHT_TEXT = "#ffffff", DARK_TEXT = "#1c1714";
export const AA_TEXT = 4.5, AA_UI = 3;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const luminance = (hex: string) => { const [r, g, b] = rgb(hex).map(lin) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };
/** Mezcla lineal en RGB: t=0 → a, t=1 → b. */
export const mix = (a: string, b: string, t: number) => { const A = rgb(a), B = rgb(b); return toHex(A.map((v, i) => v + (B[i]! - v) * t)); };

/** Texto (claro u oscuro) con más contraste sobre un color. */
export const textOn = (hex: string) => (contrast(hex, LIGHT_TEXT) >= contrast(hex, DARK_TEXT) ? LIGHT_TEXT : DARK_TEXT);

/**
 * Variante del color que cumple: (1) contraste ≥ 4,5 con su texto (botones) y (2) contraste ≥ `minBg` contra el fondo del tema (enlaces y bordes).
 * Se acerca a negro (tema claro) o a blanco (tema oscuro) en pasos pequeños hasta cumplir.
 */
export function accessible(hex: string, bg: string, minBg = AA_TEXT): { color: string; text: string; adjusted: boolean } {
  const target = luminance(bg) > 0.5 ? "#000000" : "#ffffff";
  for (let i = 0; i <= 40; i++) {
    const c = i === 0 ? hex.toLowerCase() : mix(hex, target, i / 40);
    const t = textOn(c);
    if (contrast(c, t) >= AA_TEXT && contrast(c, bg) >= minBg) return { color: c, text: t, adjusted: i > 0 };
  }
  return { color: luminance(bg) > 0.5 ? "#1c1714" : "#fafafa", text: luminance(bg) > 0.5 ? LIGHT_TEXT : DARK_TEXT, adjusted: true };
}

export type BrandTheme = { light: { primary: string; text: string }; dark: { primary: string; text: string }; accent: string; adjusted: { light: boolean; dark: boolean } };
export function brandTheme(primary: string, accent?: string | null): BrandTheme {
  const l = accessible(primary, LIGHT_BG), d = accessible(primary, DARK_BG);
  return { light: { primary: l.color, text: l.text }, dark: { primary: d.color, text: d.text }, accent: isHex(accent) ? accent.toLowerCase() : primary.toLowerCase(), adjusted: { light: l.adjusted, dark: d.adjusted } };
}

/** CSS de la marca: solo variables de color con valores #rrggbb ya validados (los fondos suaves se derivan con color-mix, siempre legibles). */
export function brandCss(t: BrandTheme): string {
  if (![t.light.primary, t.light.text, t.dark.primary, t.dark.text, t.accent].every(isHex)) return "";
  const vars = (p: { primary: string; text: string }, soft: number) =>
    `--primary:${p.primary};--primary-foreground:${p.text};--ring:${p.primary};--sidebar-primary:${p.primary};--sidebar-primary-foreground:${p.text};--sidebar-ring:${p.primary};` +
    `--accent:color-mix(in oklab, ${t.accent} ${soft}%, var(--background));--sidebar-accent:color-mix(in oklab, ${t.accent} ${soft + 4}%, var(--sidebar));`;
  return `:root{${vars(t.light, 12)}}.dark{${vars(t.dark, 22)}}`;
}
