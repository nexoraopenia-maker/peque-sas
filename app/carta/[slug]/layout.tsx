import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicMenu } from "@/lib/menu/service";
import { onColor } from "@/lib/menu/color";
import { getBranding } from "@/lib/branding/service";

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
  const brand = await getBranding(m.settings.tenantId).catch(() => null);
  const logo = brand?.logo === "bytes" ? `/carta/${m.settings.slug}/logo?v=${brand.version}` : brand?.logo === "url" ? brand.logoUrl : null;
  return (
    <div className="min-h-dvh bg-background text-foreground" style={{ ["--carta-primary" as string]: p, ["--carta-accent" as string]: a }}>
      <header className="px-4 py-5 text-center" style={{ background: p, color: onColor(p) }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- logo del local (ruta pública con sus reglas o https del dueño) */}
        {logo && <img src={logo} alt={`Logo de ${m.settings.title ?? m.tenantName}`} referrerPolicy="no-referrer" className="mx-auto mb-2 size-16 rounded-2xl bg-white/90 object-contain p-1 shadow" data-testid="carta-logo" />}
        <h1 className="text-2xl font-bold" data-testid="carta-title">{m.settings.title ?? m.tenantName}</h1>
        {m.settings.tagline && <p className="text-sm opacity-90">{m.settings.tagline}</p>}
      </header>
      <main className="mx-auto max-w-5xl space-y-4 p-4 pb-24">{children}</main>
      <footer className="px-4 pb-6 text-center text-xs text-muted-foreground">{m.settings.contactPhone ? `Teléfono: ${m.settings.contactPhone} · ` : ""}Los dibujos e ilustraciones son de referencia; el plato real puede verse distinto. Precios en soles.</footer>
    </div>
  );
}
