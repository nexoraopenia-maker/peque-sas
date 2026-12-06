import Link from "next/link";
import { cn } from "@/lib/utils";

type Accent = "playground" | "daycare" | "reservations" | "cash" | "clients" | "settings";
// Clases literales para que Tailwind las detecte
const BAR: Record<Accent, string> = { playground: "bg-mod-playground", daycare: "bg-mod-daycare", reservations: "bg-mod-reservations", cash: "bg-mod-cash", clients: "bg-mod-clients", settings: "bg-mod-settings" };
const ICON: Record<Accent, string> = { playground: "text-mod-playground", daycare: "text-mod-daycare", reservations: "text-mod-reservations", cash: "text-mod-cash", clients: "text-mod-clients", settings: "text-mod-settings" };

/** Tarjeta de indicador: valor grande, contexto y filete de color del módulo. Con `href` es un enlace a la pantalla de detalle. */
export function StatCard({ label, value, hint, accent, icon, href, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; accent: Accent; icon: React.ReactNode; href?: string; tone?: "warning" | "danger" }) {
  const body = (
    <div className={cn("relative h-full overflow-hidden rounded-xl border border-border bg-card p-4 transition-shadow", href && "hover:shadow-md", tone === "warning" && "border-warning/50", tone === "danger" && "border-danger/50")}>
      <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1", BAR[accent])} />
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <span aria-hidden className={cn("[&_svg]:size-5", ICON[accent])}>{icon}</span>
      </div>
      <p className="mt-2 text-3xl font-bold tracking-tight">{value}</p>
      {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
  return href ? <Link href={href} className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring">{body}</Link> : body;
}

export function Panel({ title, action, children, className }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-border bg-card", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}
