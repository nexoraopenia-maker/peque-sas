/** Color de texto legible sobre un fondo #RRGGBB (contraste WCAG ≥ 4.5 con negro o blanco). */
export function onColor(hex: string): "#000000" | "#ffffff" {
  const h = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#000000";
  const ch = (i: number) => { const v = parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? "#000000" : "#ffffff";
}
