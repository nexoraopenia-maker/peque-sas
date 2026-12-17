import { getCurrentUser, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { getStorage } from "@/lib/storage";
import { keyBelongsTo } from "@/lib/storage/image";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Foto de un producto. Tenant y permiso salen de la sesión; la llave se lee de la base del establecimiento y solo se sirve si pertenece a su carpeta. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("No autenticado", { status: 401 });
  if (!userCan(user, "inventory:manage") && !userCan(user, "cash:use")) return new Response("No autorizado", { status: 403 });
  const { id } = await ctx.params;
  const d = await db.productDetail.findFirst({ where: { tenantId: user.tenantId!, productId: id }, select: { imageKey: true } }).catch(() => null);
  const storage = getStorage();
  if (!d?.imageKey || !storage || !keyBelongsTo(user.tenantId!, d.imageKey)) return new Response("Sin foto", { status: 404 });
  const obj = await storage.get(d.imageKey).catch(() => null);
  if (!obj || !ALLOWED.has(obj.contentType)) return new Response("Sin foto", { status: 404 });
  return new Response(new Uint8Array(obj.bytes), { headers: { "Content-Type": obj.contentType, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
}
