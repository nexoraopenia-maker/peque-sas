import { db } from "@/lib/db";
import { getStorage } from "@/lib/storage";
import { detectImage, keyBelongsTo } from "@/lib/storage/image";
import { menuReady, validateSlug } from "@/lib/menu/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
const none = () => new Response("Sin foto", { status: 404, headers: { "Cache-Control": "public, max-age=60" } });

/**
 * Foto pública de un plato de la carta. Solo se sirve si la carta está publicada, el producto está publicado en ella y la llave pertenece a la carpeta del
 * establecimiento. El tipo se comprueba por la cabecera del archivo, no por lo que diga el almacenamiento. Sin foto, la carta usa su ilustración.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string; productId: string }> }) {
  const { slug, productId } = await ctx.params;
  const v = validateSlug(slug);
  const pid = productId.replace(/[^\w-]/g, "").slice(0, 64);
  const storage = getStorage();
  if (!v.ok || !pid || !storage || !(await menuReady())) return none();
  const s = await db.menuSettings.findFirst({ where: { slug: v.slug, enabled: true }, select: { tenantId: true } });
  if (!s) return none();
  const [mp, d] = await Promise.all([
    db.menuProduct.findFirst({ where: { tenantId: s.tenantId, productId: pid, visible: true }, select: { id: true } }),
    db.productDetail.findFirst({ where: { tenantId: s.tenantId, productId: pid }, select: { imageKey: true } }),
  ]);
  if (!mp || !d?.imageKey || !keyBelongsTo(s.tenantId, d.imageKey)) return none();
  const obj = await storage.get(d.imageKey).catch(() => null);
  const kind = obj ? detectImage(new Uint8Array(obj.bytes)) : null;
  if (!obj || !kind || !ALLOWED.has(kind.mime)) return none();
  return new Response(new Uint8Array(obj.bytes), { headers: { "Content-Type": kind.mime, "Cache-Control": "public, max-age=300, stale-while-revalidate=600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
}
