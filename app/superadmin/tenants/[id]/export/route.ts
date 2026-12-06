import { requireSuperAdmin } from "@/lib/rbac";
import { BillingError } from "@/lib/billing/errors";
import { exportTenantData } from "@/lib/superadmin/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Descarga los datos de un cliente (JSON). Solo SuperAdmin con motivo; el id sale de la URL pero se valida y todo queda auditado. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const admin = await requireSuperAdmin();      // sin sesión → /login; cualquiera que no sea SuperAdmin global con su marca → 403
  const { id } = await ctx.params;
  try {
    const r = await exportTenantData({ actorId: admin.id, tenantId: id.replace(/[^\w-]/g, ""), reason: new URL(req.url).searchParams.get("reason") ?? "" });
    return new Response(r.body, { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${r.filename}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof BillingError) return new Response(e.message, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    throw e;
  }
}
