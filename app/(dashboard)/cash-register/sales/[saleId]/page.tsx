import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { hasPermission } from "@/lib/rbac/permissions";
import { tableExists } from "@/lib/db/schema";
import { AREA_LABEL, isAreaKey } from "@/lib/pos/areas";
import { legacyLines } from "@/lib/pos/payments-pure";
import { listMethods } from "@/lib/pos/payments";
import { refundableOf } from "@/lib/pos/drawer";
import { refundSaleAction } from "@/actions/pos";
import { randomUUID } from "node:crypto";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { getSunatConfig } from "@/lib/sunat/config";
import { KIND_NAME, docNumber } from "@/lib/sunat/pure";
import { issueDocumentAction } from "@/actions/sunat";
import { ErrorBanner } from "@/components/dashboard/banner";
import { VoucherFields } from "@/components/dashboard/voucher-fields";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";
const KIND = { PLAYGROUND: "Ludoteca", PREPAID_PACKAGE: "Cuponera", DAYCARE_FEE: "Mensualidad", POS: "Venta de productos", RESERVATION_PAYMENT: "Pago de reserva", WORKSHOP: "Inscripción a taller" } as const;

// Comprobante interno (no es un comprobante electrónico SUNAT). El comprobante electrónico, si existe, se muestra debajo.
export default async function SalePage({ params, searchParams }: { params: Promise<{ saleId: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { user, tenantId } = await requirePermission("cash:use");
  const { saleId } = await params;
  const { e, ok } = await searchParams;
  const sale = await db.sale.findFirst({ where: { id: saleId, tenantId }, include: { items: true } });
  if (!sale) notFound();
  const worker = await db.user.findFirst({ where: { id: sale.createdById, tenantId }, select: { name: true } });
  const [cfg, doc] = await Promise.all([
    getSunatConfig(tenantId),
    db.sunatDocument.findFirst({ where: { tenantId, saleId: sale.id }, select: { id: true, kind: true, status: true, serie: true, number: true, lastError: true, creditedAt: true, pdf: true } }),
  ]);
  const canIssue = hasPermission(user.role, "sunat:issue"), canManage = hasPermission(user.role, "sunat:manage");
  // V2-3: cómo se pagó (por método configurado), a qué áreas pertenece y lo devuelto; las ventas anteriores a la migración 0028 se muestran por columna
  const v2 = await tableExists("SalePayment");
  const [payRows, areaRows, refundInfo, methods] = await Promise.all([
    v2 ? db.salePayment.findMany({ where: { tenantId, saleId: sale.id }, orderBy: { amountCents: "desc" } }) : [],
    v2 ? db.saleArea.findMany({ where: { tenantId, saleId: sale.id } }) : [],
    v2 ? refundableOf(db, tenantId, sale.id) : null,
    v2 ? listMethods(tenantId, { includeInactive: true }) : [],
  ]);
  const lines: [string, number][] = payRows.length ? payRows.map((p) => [p.methodLabel + (p.reference ? ` (op. ${p.reference})` : ""), p.amountCents] as [string, number]) : legacyLines({ cash: sale.cashCents, yapePlin: sale.yapePlinCents, card: sale.cardCents, transfer: sale.transferCents }).map((l) => [l.label, l.amountCents] as [string, number]);
  const canRefund = hasPermission(user.role, "cash:authorize") && !!refundInfo && (sale.kind === "POS" || sale.kind === "PLAYGROUND") && !refundInfo.hasVoucher && sale.pointsEarned === 0 && sale.pointsRedeemed === 0 && !sale.couponId;
  const refundMethods = methods.filter((m) => (refundInfo?.left[m.base] ?? 0) > 0);
  return (
    <div className="mx-auto max-w-md space-y-3">
      <h1 className="text-2xl font-bold">Comprobante interno</h1>
      <ErrorBanner message={e} />{ok && <p role="status" className="rounded-md border border-success/40 bg-success/10 p-3 text-sm text-success-fg">{ok}</p>}
      <p className="text-sm text-muted-foreground">{KIND[sale.kind]} · {sale.createdAt.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" })} · #{sale.id.slice(0, 8)} · Cobró: {worker?.name ?? "—"}</p>
      <div className="rounded-lg border border-border p-3 text-sm">
        {sale.items.map((i) => <p key={i.id} className="flex justify-between"><span>{i.description}{i.quantity > 1 && i.kind !== "PREPAID_CREDIT" ? ` × ${i.quantity}` : ""}</span><span>{formatSoles(i.totalCents)}</span></p>)}
        <p className="mt-2 flex justify-between border-t border-border pt-2 text-base font-bold"><span>Total</span><span>{formatSoles(sale.totalCents)}</span></p>
        {lines.filter(([, v]) => v > 0).map(([k, v]) => <p key={k} className="flex justify-between text-muted-foreground"><span>Pagado con {k}</span><span>{formatSoles(v)}</span></p>)}
        {(sale.pointsEarned > 0 || sale.pointsRedeemed > 0) && <p className="mt-1 text-xs text-muted-foreground">Puntos: {sale.pointsEarned > 0 ? `+${sale.pointsEarned} acreditados` : ""}{sale.pointsEarned > 0 && sale.pointsRedeemed > 0 ? " · " : ""}{sale.pointsRedeemed > 0 ? `−${sale.pointsRedeemed} canjeados` : ""}</p>}
      </div>
      {areaRows.length > 0 && (
        <p className="text-sm text-muted-foreground" data-testid="sale-areas">Áreas: {areaRows.map((a) => `${isAreaKey(a.areaKey) ? AREA_LABEL[a.areaKey] : a.areaKey} ${formatSoles(a.amountCents)}`).join(" · ")}</p>
      )}
      {refundInfo && refundInfo.refunds.length > 0 && (
        <section className="space-y-1 rounded-lg border border-border p-3 text-sm" data-testid="sale-refunds"><h2 className="font-semibold">Devoluciones</h2>
          {refundInfo.refunds.map((r) => <p key={r.id} className="flex justify-between gap-2"><span>{r.methodCode} · {r.reason}</span><span>−{formatSoles(r.amountCents)}</span></p>)}
          <p className="flex justify-between border-t border-border pt-1 font-medium"><span>Neto de la venta</span><span>{formatSoles(sale.totalCents - refundInfo.refunded)}</span></p>
        </section>
      )}
      {canRefund && refundMethods.length > 0 && (
        <details className="rounded-lg border border-border p-3 text-sm"><summary className="cursor-pointer font-semibold">Devolver dinero de esta venta</summary>
          <form action={refundSaleAction} className="mt-2 flex flex-wrap items-end gap-2" data-testid="refund-form">
            <input type="hidden" name="saleId" value={sale.id} /><input type="hidden" name="key" value={randomUUID()} />
            <Field label="Devolver con"><Select name="method" className="w-48">{refundMethods.map((m) => <option key={m.code} value={m.code}>{m.label} (hasta {formatSoles(refundInfo!.left[m.base])})</option>)}</Select></Field>
            <Field label="Importe a devolver (S/)"><Input name="amount" inputMode="decimal" required className="w-32" /></Field>
            {areaRows.length > 1 && <Field label="De qué área"><Select name="area" className="w-48">{areaRows.map((a) => <option key={a.areaKey} value={a.areaKey}>{isAreaKey(a.areaKey) ? AREA_LABEL[a.areaKey] : a.areaKey}</option>)}</Select></Field>}
            <Field label="Motivo"><Input name="reason" required minLength={3} maxLength={120} className="w-56" /></Field>
            <ConfirmSubmit message="¿Registrar esta devolución? La venta cerrada no cambia: queda un registro aparte." size="sm" variant="outline">Registrar devolución</ConfirmSubmit>
          </form>
          <p className="mt-1 text-xs text-muted-foreground">Una devolución en efectivo sale del cajón del turno abierto. Con comprobante electrónico se corrige con una nota de crédito.</p>
        </details>
      )}
      {cfg?.enabled && (
        <section className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <h2 className="font-semibold">Comprobante electrónico</h2>
          {doc ? (
            <>
              <p>{KIND_NAME[doc.kind]} {docNumber(doc.serie, doc.number)} · {doc.status === "ACCEPTED" ? "Aceptado" : doc.status === "REJECTED" ? "Rechazado" : doc.status === "FAILED" ? "Falló" : "Pendiente de envío (se reintenta solo)"}{doc.creditedAt ? " · anulado" : ""}</p>
              {doc.lastError && <p className="text-xs text-danger-fg">{doc.lastError}</p>}
              <p className="flex gap-4 underline">
                {doc.pdf && canIssue && <Link href={`/reports/invoices/${doc.id}/file?kind=pdf`}>Descargar PDF</Link>}
                {canManage && <Link href={`/reports/invoices/${doc.id}`}>Detalle</Link>}
              </p>
            </>
          ) : sale.totalCents <= 0 ? <p className="text-muted-foreground">Sin importe a pagar: no genera comprobante.</p> : canIssue ? (
            <form action={issueDocumentAction} className="space-y-2">
              <input type="hidden" name="saleId" value={sale.id} />
              <p className="text-muted-foreground">Esta venta aún no tiene comprobante electrónico.</p>
              <VoucherFields />
              <Button size="sm">Emitir comprobante</Button>
            </form>
          ) : <p className="text-muted-foreground">Sin comprobante electrónico.</p>}
        </section>
      )}
      <p className="flex gap-4 text-sm underline"><Link href="/cash-register">← Caja</Link><Link href="/playground/live">Ludoteca</Link></p>
    </div>
  );
}
