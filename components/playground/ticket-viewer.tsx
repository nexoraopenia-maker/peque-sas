"use client";
import { useState, useTransition } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { registerPrintAction } from "@/actions/playground-v2";
import { Button, buttonVariants } from "@/components/ui/button";
import { PAPER_COLS, ticketLines, type PaperMm, type TicketView } from "@/lib/playground/ticket-pure";
import { cn } from "@/lib/utils";

type Props = {
  view: Omit<TicketView, "checkInAt" | "reprint"> & { checkInAt: string };
  code: string; paper: PaperMm; sessionId: string; printed: number;
  qr: { size: number; path: string } | null;
};

/**
 * Vista del ticket tal como sale en papel (58 u 80 mm), con sus botones. Imprimir cuenta la impresión ANTES de abrir el diálogo: la primera es el
 * original y las siguientes salen rotuladas «REIMPRESIÓN #n» (y quedan auditadas).
 */
export function TicketViewer({ view, code, paper, sessionId, printed, qr }: Props) {
  const [count, setCount] = useState(printed);          // impresiones ya registradas = índice de la próxima (0 = original)
  const [label, setLabel] = useState(printed);          // reimpresión que muestra la hoja: al abrir, la de la PRÓXIMA impresión; al imprimir, la que acaba de salir
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cols = PAPER_COLS[paper];
  const lines = ticketLines({ ...view, checkInAt: new Date(view.checkInAt), reprint: label }, cols);

  const print = () => start(async () => {
    const r = await registerPrintAction(sessionId);
    if ("error" in r) { setError(r.error); return; }
    setError(null);
    flushSync(() => { setLabel(r.reprint); setCount(r.reprint + 1); });
    window.print();
  });

  return (
    <div className="grid gap-4 md:grid-cols-[auto_1fr] print:block">
      <div className="mx-auto">
        <div className="ticket-sheet w-fit rounded-md border border-border bg-white p-3 font-mono text-[11px] leading-[1.35] text-black shadow-sm" data-testid="ticket-sheet" data-paper={paper}>
          {lines.map((l, i) => l.gap
            ? (qr ? <svg key={i} role="img" aria-label={`Código QR ${code}`} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges" className="mx-auto my-1.5 block size-32" data-testid="ticket-qr"><rect width={qr.size} height={qr.size} fill="#fff" /><path d={qr.path} fill="#000" /></svg> : null)
            : <div key={i} className={cn("whitespace-pre", l.bold && "font-bold", l.center && "text-center")} style={{ width: `${cols}ch` }}>{l.text || " "}</div>)}
        </div>
      </div>
      <section className="space-y-2 self-start rounded-lg border border-border p-4 print:hidden">
        <h2 className="font-semibold">Imprimir o descargar</h2>
        <p className="text-sm text-muted-foreground">Papel térmico de {paper} mm. Impresiones registradas: <b data-testid="print-count">{count}</b>{count > 0 ? " (la siguiente sale como reimpresión)" : ""}.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={print} disabled={pending} data-testid="print-ticket">{pending ? "Preparando…" : count > 0 ? "Reimprimir ticket" : "Imprimir ticket"}</Button>
          <a href={`/playground/tickets/${sessionId}/pdf?w=${paper}`} className={buttonVariants({ variant: "outline" })} data-testid="ticket-pdf">Descargar PDF</a>
        </div>
        {error && <p role="alert" className="text-xs text-danger-fg">{error}</p>}
        <p className="text-xs text-muted-foreground">Ancho: <Link href="?w=58" className={cn("underline", paper === 58 && "font-bold")}>58 mm</Link> · <Link href="?w=80" className={cn("underline", paper === 80 && "font-bold")}>80 mm</Link></p>
      </section>
    </div>
  );
}
