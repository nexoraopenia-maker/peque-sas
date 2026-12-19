/**
 * Cabeceras de una descarga que funcione en TODOS los navegadores, incluido Safari en iPad/iPhone: `attachment` con nombre ASCII seguro más `filename*` (RFC 5987) para los acentos,
 * sin caché (el archivo se genera al momento) y sin que el navegador adivine el tipo. El nombre se limpia: nada de saltos de línea, comillas ni rutas (evita inyección de cabeceras).
 */
export function safeFilename(name: string, fallback = "descarga"): string {
  const base = name.normalize("NFC").replace(/[\u0000-\u001f\u007f"\\/:*?<>|;]+/g, "_").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120);
  return base || fallback;
}
export function contentDisposition(name: string): string {
  const clean = safeFilename(name);
  const ascii = clean.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "_").replace(/%/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
export const downloadHeaders = (name: string, contentType: string, length?: number): Record<string, string> => ({
  "Content-Type": contentType, "Content-Disposition": contentDisposition(name), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(length !== undefined ? { "Content-Length": String(length) } : {}),
});
