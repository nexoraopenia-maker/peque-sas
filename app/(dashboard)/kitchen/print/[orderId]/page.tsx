import { notFound } from "next/navigation";
import { requireModule, requirePermission } from "@/lib/rbac";
import { kitchenNote, orderForPrint } from "@/lib/pos/orders";
import { ORDER_LABEL } from "@/lib/pos/orders-pure";
import { PrintButton } from "@/components/ui/print-button";

export const dynamic = "force-dynamic";

/** Comanda para imprimir (impresora térmica de 80 mm o la del navegador). El navegador abre el cuadro de impresión; no se envía a ningún servicio externo. */
export default async function PrintOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  await requireModule("KITCHEN");
  const { tenantId } = await requirePermission("kitchen:use");
  const { orderId } = await params;
  const r = await orderForPrint(tenantId, orderId);
  if (!r) notFound();
  const { card: c, tenant } = r;
  return (
    <div className="mx-auto w-[80mm] max-w-full space-y-2 bg-white p-3 font-mono text-sm text-black print:p-0" data-testid="print-order">
      <PrintButton label="Imprimir comanda" />
      <p className="text-center text-xs">{tenant?.name}</p>
      <p className="text-center text-xl font-bold">COMANDA #{c.number}</p>
      <p className="text-center text-base font-bold">{c.place}</p>
      <p className="text-center text-xs">{c.createdAt.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" })} · {ORDER_LABEL[c.status]}{c.source === "QR" ? " · QR" : ""}</p>
      <hr className="border-black" />
      <ul className="space-y-1">
        {c.items.map((i) => <li key={i.id}><span className="font-bold">{i.quantity} ×</span> {i.description}{i.options.map((op, k) => <span key={k} className="block pl-4">{op.isRemoval ? "SIN: " : "+ "}{op.text.replace(/^Sin /i, "")}</span>)}{kitchenNote(i.notes, i.options.length > 0) && <span className="block pl-4">** {kitchenNote(i.notes, i.options.length > 0)}</span>}</li>)}
      </ul>
      {c.notes && <><hr className="border-black" /><p>Nota: {c.notes}</p></>}
      <hr className="border-black" />
    </div>
  );
}
