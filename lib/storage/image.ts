// Validación de imágenes por sus BYTES (no por la extensión ni por el tipo que declara el navegador).
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export type ImageKind = { mime: "image/jpeg" | "image/png" | "image/webp"; ext: "jpg" | "png" | "webp" };

export function detectImage(b: Uint8Array): ImageKind | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return { mime: "image/png", ext: "png" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

export function validateImage(b: Uint8Array): { ok: true; kind: ImageKind } | { ok: false; error: string } {
  if (b.length === 0) return { ok: false, error: "El archivo está vacío" };
  if (b.length > MAX_IMAGE_BYTES) return { ok: false, error: "La imagen supera los 2 MB" };
  const kind = detectImage(b);
  return kind ? { ok: true, kind } : { ok: false, error: "Solo se aceptan imágenes JPG, PNG o WebP" };
}

/** Llave del objeto: siempre bajo el establecimiento y con un nombre aleatorio (nunca se usa el nombre del archivo subido). */
export const productImageKey = (tenantId: string, productId: string, id: string, ext: string) => `tenants/${tenantId}/products/${productId}/${id}.${ext}`;
/** Una llave es de este establecimiento solo si empieza por su prefijo: así nadie sirve ni borra objetos de otro. */
export const keyBelongsTo = (tenantId: string, key: string) => key.startsWith(`tenants/${tenantId}/`) && !key.includes("..");
