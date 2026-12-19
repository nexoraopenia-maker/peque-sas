import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicMenu } from "@/lib/menu/service";
import { onColor } from "@/lib/menu/color";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const m = await publicMenu((await params).slug);
  return m ? { title: `${m.settings.title ?? m.tenantName} · Carta`, description: m.settings.tagline ?? "Carta digital", robots: { index: true, follow: true } } : { title: "Carta no disponible", robots: { index: false } };
}

/** Carta pública: sin sesión ni menú del sistema; usa los colores del local (con texto de contraste calculado). */
export default async function CartaLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const m = await publicMenu((await params).slug);
  if (!m) notFound();
  const { primaryColor: p, accentColor: a } = m.settings;
  return (
    <div className="min-h-dvh bg-background text-foreground" style={{ ["--carta-primary" as string]: p, ["--carta-accent" as string]: a }}>
      <header className="px-4 py-5 text-center" style={{ background: p, color: onColor(p) }}>
        <h1 className="text-2xl font-bold" data-testid="carta-title">{m.settings.title ?? m.tenantName}</h1>
        {m.settings.tagline && <p className="text-sm opacity-90">{m.settings.tagline}</p>}
      </header>
      <main className="mx-auto max-w-5xl space-y-4 p-4 pb-24">{children}</main>
      <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">{m.settings.contactPhone ? `Teléfono: ${m.settings.contactPhone} · ` : ""}Los dibujos e ilustraciones son de referencia; el plato real puede verse distinto. Precios en soles.</footer>
    </div>
  );
}
