import { getCurrentUser, userCan } from "@/lib/rbac";
import { loadTicket, ticketPdf } from "@/lib/playground/tickets";
import { registerPrintCount } from "@/lib/playground/tickets-print";
import { ticketCode } from "@/lib/playground/ticket-pure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Descarga el ticket en PDF (58 u 80 mm). Tenant y permiso salen de la sesión; el id de la URL solo se busca dentro del tenant. */
export async function GET(req: Request, ctx: { params: Promise<{ sessionId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("No autenticado", { status: 401 });
  if (!userCan(user, "playground:use")) return new Response("No autorizado", { status: 403 });
  const { sessionId } = await ctx.params;
  const t = await loadTicket(user.tenantId!, sessionId);
  if (!t) return new Response("No encontrado", { status: 404 });
  const w = new URL(req.url).searchParams.get("w");
  const paper = w === "58" ? 58 : w === "80" ? 80 : t.paperMm;
  const reprint = await registerPrintCount(user.tenantId!, user.id, sessionId);
  const pdf = ticketPdf({ ...t, view: { ...t.view, reprint } }, paper);
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="ticket-${ticketCode(t.number)}.pdf"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}
