import { getCurrentUser } from "@/lib/rbac";
import { getLogoBytes } from "@/lib/branding/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Logo del establecimiento de la SESIÓN (menú lateral). Nunca el de otro: el tenant sale de la sesión, no de la URL. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user?.tenantId) return new Response("No autenticado", { status: 401 });
  const logo = await getLogoBytes(user.tenantId);
  if (!logo) return new Response("Sin logo", { status: 404 });
  return new Response(logo.bytes, { headers: { "Content-Type": logo.mime, "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } });
}
