import { notFound } from "next/navigation";
import { publicMenu } from "@/lib/menu/service";
import { onColor } from "@/lib/menu/color";
import { CartPage } from "@/components/menu/cart";

export default async function PedidoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const menu = await publicMenu(slug);
  if (!menu) notFound();
  const s = menu.settings;
  return (
    <div className="mx-auto max-w-xl space-y-3">
      <h2 className="text-xl font-bold">Mi pedido</h2>
      {s.orderingEnabled ? <CartPage slug={slug} accent={s.accentColor} accentText={onColor(s.accentColor)} takeaway={s.takeawayEnabled} tableName={null} /> : <p className="rounded-lg border border-border p-4 text-sm">Esta carta no recibe pedidos por el momento: pide en caja.</p>}
    </div>
  );
}
