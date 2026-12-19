import { requirePermission, requireUser } from "@/lib/rbac";
import { BRANDING_HINT, brandingReady, getBranding } from "@/lib/branding/service";
import { BrandingForm } from "@/components/settings/branding-form";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";

export const dynamic = "force-dynamic";

/** Marca blanca (V2-12): logo y colores del sistema con vista previa y contraste AA garantizado. Solo quien gestiona la configuración. */
export default async function BrandingPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { tenantId } = await requirePermission("settings:manage");
  const user = await requireUser();
  const { e, ok } = await searchParams;
  const [ready, b] = await Promise.all([brandingReady(), getBranding(tenantId)]);
  const logoSrc = b?.logo === "bytes" ? `/branding/logo?v=${b.version}` : b?.logo === "url" ? b.logoUrl : null;
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Marca y apariencia</h1>
        <p className="text-sm text-muted-foreground">Pon tu logo y tus colores: se ven en el menú, los botones y la carta QR de todos tus usuarios. El contraste se cuida solo para que todo se lea bien.</p></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      <BrandingForm primary={b?.primaryColor ?? null} accent={b?.accentColor ?? null} logoSrc={logoSrc} tenantName={user.tenant?.name ?? "Mi local"} ready={ready} hint={ready ? null : BRANDING_HINT} />
    </div>
  );
}
