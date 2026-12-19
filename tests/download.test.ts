import { describe, expect, it } from "vitest";
import { contentDisposition, downloadHeaders, safeFilename } from "@/lib/utils/download";

// Descargas que funcionan en Safari/iPad: attachment con nombre ASCII + filename* UTF-8, sin caché y sin adivinar el tipo; el nombre nunca permite inyectar cabeceras.
describe("cabeceras de descarga", () => {
  it("nombre simple: attachment con filename y filename*", () => {
    expect(contentDisposition("reporte-2026-12-01_2026-12-31.csv")).toBe(`attachment; filename="reporte-2026-12-01_2026-12-31.csv"; filename*=UTF-8''reporte-2026-12-01_2026-12-31.csv`);
  });
  it("acentos y ñ: ASCII en filename y UTF-8 codificado en filename*", () => {
    const h = contentDisposition("Reporte niños – diciembre.csv");
    expect(h).toContain('filename="Reporte ninos _ diciembre.csv"');
    expect(h).toContain("filename*=UTF-8''Reporte%20ni%C3%B1os%20%E2%80%93%20diciembre.csv");
    expect(/^[\x20-\x7e]*$/.test(h)).toBe(true);                                       // la cabecera completa es ASCII: Safari no la rechaza
  });
  it("no deja pasar saltos de línea, comillas ni rutas (inyección de cabeceras)", () => {
    const h = contentDisposition('a"\r\nSet-Cookie: x=1;/../etc/passwd.csv');
    expect(h).not.toMatch(/[\r\n]/); expect(h).not.toContain("Set-Cookie: x=1;/"); expect(h.split("filename=")[1]!.split(";")[0]).not.toMatch(/[\\/]/);
    expect(safeFilename("../../secreto")).not.toMatch(/[\\/]|^\./);
    expect(safeFilename("   ")).toBe("descarga"); expect(safeFilename("")).toBe("descarga"); expect(safeFilename("x".repeat(500)).length).toBe(120);
  });
  it("las cabeceras completas: tipo, adjunto, sin caché, sin sniffing y longitud cuando se conoce", () => {
    expect(downloadHeaders("t.pdf", "application/pdf", 1234)).toEqual({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="t.pdf"; filename*=UTF-8''t.pdf`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": "1234" });
    expect(downloadHeaders("t.csv", "text/csv").hasOwnProperty("Content-Length")).toBe(false);
  });
});
