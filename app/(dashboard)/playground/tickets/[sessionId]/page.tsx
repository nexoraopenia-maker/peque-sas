import Link from "next/link";
import { notFound } from "next/navigation";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { loadTicket, ticketsReady } from "@/lib/playground/tickets";
import { formatTicketTime, qrPayload, ticketCode } from "@/lib/playground/ticket-pure";
import { qrMatrix, qrSvgPath } from "@/lib/playground/qr";
import { issueTicketAction, sendTicketAction } from "@/actions/playground-v2";
import { TicketViewer } from "@/components/playground/ticket-viewer";
import { Button } from "@/components/ui/button";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";

export const dynamic = "force-dynamic";

export default async function TicketPage({ params, searchParams }: { params: Promise<{ sessionId: string }>; searchParams: Promise<{ e?: string; ok?: string; w?: string }> }) {
  await requireModule("PLAYGROUND");
  const { tenantId } = await requirePermission("playground:use");
  const { sessionId } = await params;
  const { e, ok, w } = await searchParams;
  const session = await db.playgroundSession.findFirst({ where: { id: sessionId, tenantId }, select: { id: true, status: true } });
  if (!session) notFound();
  const t = await loadTicket(tenantId, sessionId);

  if (!t) {
    const ready = await ticketsReady();
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="text-2xl font-bold">Ticket de ingreso</h1>
        <ErrorBanner message={e} />
        {ready
          ? <form action={issueTicketAction} className="space-y-3 rounded-lg border border-border p-4"><p className="text-sm">Este ingreso todavía no tiene ticket.</p><input type="hidden" name="sessionId" value={sessionId} /><Button>Emitir ticket</Button></form>
          : <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning-fg">Los tickets requieren aplicar la migración <b>0026</b> en la base de datos.</p>}
        <Link href="/playground/live" className="underline">← Volver a «Ver en vivo»</Link>
      </div>
    );
  }

  const paper = w === "58" ? 58 : w === "80" ? 80 : t.paperMm;
  const m = t.view.showQr ? qrMatrix(qrPayload(t.number)) : null;
  const code = ticketCode(t.number);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <style>{`@media print { @page { size: ${paper}mm auto; margin: 2mm; } body * { visibility: hidden !important; } .ticket-sheet, .ticket-sheet * { visibility: visible !important; } .ticket-sheet { position: absolute; left: 0; top: 0; width: ${paper === 58 ? 52 : 72}mm; border: 0 !important; padding: 0 !important; background: #fff !important; color: #000 !important; } }`}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <h1 className="text-2xl font-bold">Ticket {code}</h1>
        <Link href="/playground/live" className="underline">← Volver a «Ver en vivo»</Link>
      </div>
      <ErrorBanner message={e} />
      <OkBanner message={ok} />
      <TicketViewer view={{ ...t.view, checkInAt: t.view.checkInAt.toISOString() }} code={code} paper={paper} sessionId={sessionId} printed={t.printCount} qr={m ? { size: m.length, path: qrSvgPath(m) } : null} />
      <section className="space-y-2 rounded-lg border border-border p-4 print:hidden">
        <h2 className="font-semibold">Enviar por WhatsApp</h2>
        <p className="text-sm text-muted-foreground">Se envía el PDF al apoderado con el WhatsApp del establecimiento. {t.sentAt ? `Último envío: ${formatTicketTime(t.sentAt)}.` : "Aún no se ha enviado."} Meta solo permite enviar archivos si el apoderado escribió en las últimas 24 h.</p>
        <form action={sendTicketAction}><input type="hidden" name="sessionId" value={sessionId} /><Button variant="outline" data-testid="send-ticket">Enviar ticket por WhatsApp</Button></form>
      </section>
    </div>
  );
}
