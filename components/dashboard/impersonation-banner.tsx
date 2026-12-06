import { ShieldAlert } from "lucide-react";
import { endImpersonationAction } from "@/actions/impersonation";
import { ImpCountdown } from "./imp-countdown";

/**
 * Aviso permanente y NO descartable de una sesión de soporte: quién mira, a quién, en qué modo y cuánto queda. Se ve en todas las pantallas del
 * panel mientras dure. Sobre el contenido de la página va fijo arriba (altura reservada con la variable --imp-h).
 */
export function ImpersonationBanner({ tenantName, userName, role, mode, expiresAt, superAdminName }: { tenantName: string; userName: string; role: string; mode: "READONLY" | "WRITE"; expiresAt: string; superAdminName: string }) {
  return (
    <div role="status" aria-label="Modo soporte activo" data-testid="impersonation-banner" className="sticky top-0 z-[60] flex h-[var(--imp-h)] items-center gap-x-3 overflow-hidden bg-banner px-4 text-sm leading-tight text-banner-foreground">
      <ShieldAlert aria-hidden className="size-5 shrink-0" />
      <span className="min-w-0 flex-1">
        <b>MODO SOPORTE</b> · <b>{mode === "READONLY" ? "Solo lectura" : "Con cambios"}</b> ·{" "}
        {/* En pantallas pequeñas se abrevia a lo esencial; el lector de pantalla siempre recibe la frase completa */}
        <span className="md:hidden">{userName} · </span>
        <span className="hidden md:inline">{superAdminName} está viendo «{tenantName}» como {userName} ({role}) · todo queda registrado · </span>
        <span className="sr-only md:hidden">{superAdminName} está viendo «{tenantName}» como {userName} ({role}); todo queda registrado. </span>
        <ImpCountdown expiresAt={expiresAt} />
      </span>
      <form action={endImpersonationAction} className="shrink-0">
        <button type="submit" className="rounded-md bg-banner-foreground px-3 py-1 font-semibold text-banner hover:opacity-90 focus-visible:ring-2 focus-visible:ring-banner-foreground"><span className="md:hidden">Terminar</span><span className="hidden md:inline">Terminar sesión de soporte</span><span className="sr-only md:hidden"> sesión de soporte</span></button>
      </form>
    </div>
  );
}
