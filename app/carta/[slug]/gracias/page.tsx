import Link from "next/link";
import { notFound } from "next/navigation";
import { publicMenu } from "@/lib/menu/service";

export default async function GraciasPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ n?: string; t?: string }> }) {
  const { slug } = await params;
  const { n, t } = await searchParams;
  const menu = await publicMenu(slug);
  if (!menu) notFound();
  const num = Number(n), total = Number(t);
  return (
    <div className="mx-auto max-w-xl space-y-3 text-center" data-testid="thanks">
      <h2 className="text-2xl font-bold">¡Pedido recibido!</h2>
      {Number.isInteger(num) && num > 0 && <p className="text-lg">Tu número de pedido es <b data-testid="thanks-number">#{num}</b></p>}
      {Number.isFinite(total) && total > 0 && <p className="text-sm text-muted-foreground">Total estimado: S/ {(total / 100).toFixed(2)}. El pago se hace en caja.</p>}
      <p className="text-sm">El local confirmará tu pedido y empezará a prepararlo. Si necesitas algo, pregunta en caja{menu.settings.contactPhone ? ` o llama al ${menu.settings.contactPhone}` : ""}.</p>
      <Link href={`/carta/${slug}`} className="underline">Volver a la carta</Link>
    </div>
  );
}
