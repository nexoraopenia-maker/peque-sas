import { publicMenu } from "@/lib/menu/service";
import { getLogoBytes } from "@/lib/branding/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Logo público de la carta: solo si la carta está publicada (y el establecimiento activo con el módulo de cafetería). */
export async function GET(_req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const menu = await publicMenu((await ctx.params).slug);
  if (!menu) return new Response("Sin logo", { status: 404 });
  const logo = await getLogoBytes(menu.settings.tenantId);
  if (!logo) return new Response("Sin logo", { status: 404 });
  return new Response(logo.bytes, { headers: { "Content-Type": logo.mime, "Cache-Control": "public, max-age=300, stale-while-revalidate=600", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
}
