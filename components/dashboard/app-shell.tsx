"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import {
  Baby, Blocks, Bot, CalendarCheck2, CalendarDays, ChefHat, ChevronsLeft, ChevronsRight, ClipboardList, CreditCard, DoorOpen, FileCheck, FileText, LayoutDashboard, LayoutGrid, Coffee, Ticket, Palette,
  LogOut, Megaphone, ShieldAlert, Menu, MessageCircle, MessageSquare, Package, ChartColumn, TrendingDown, UserCog, Users, Wallet, Zap, Paintbrush, type LucideIcon,
} from "lucide-react";
import { logoutAction } from "@/actions/auth";
import { activeHref, bottomLinks, type NavAccent, type NavIcon, type NavLink, type NavSection } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { InstallButton } from "@/components/pwa/install-button";
import { CommandPalette } from "@/components/dashboard/command-palette";
import { LinkPending } from "@/components/ui/link-pending";

const ICONS: Record<NavIcon, LucideIcon> = {
  dashboard: LayoutDashboard, playground: Blocks, daycare: Baby, board: ClipboardList, reservations: CalendarDays, cash: Wallet, invoices: CalendarCheck2,
  expenses: TrendingDown, inventory: Package, reports: ChartColumn, receipts: FileText, families: Users, marketing: Megaphone, inbox: MessageSquare,
  whatsapp: MessageCircle, bot: Bot, automations: Zap, incidents: ShieldAlert, sunat: FileCheck, portal: DoorOpen, users: UserCog, billing: CreditCard,
  pos: Coffee, kitchen: ChefHat, tables: LayoutGrid, membership: Ticket, workshop: Palette, brand: Paintbrush,
};
// Clases completas y literales para que Tailwind las detecte
const ACCENT: Record<NavAccent, string> = { playground: "text-mod-playground", daycare: "text-mod-daycare", reservations: "text-mod-reservations", cash: "text-mod-cash", clients: "text-mod-clients", settings: "text-mod-settings" };
const COOKIE = "pq_sidebar";

function NavItemLink({ link, active, collapsed, onNavigate }: { link: NavLink; active: boolean; collapsed?: boolean; onNavigate?: () => void }) {
  const Icon = ICONS[link.icon];
  return (
    <Link
      href={link.href} onClick={onNavigate} aria-current={active ? "page" : undefined} title={collapsed ? link.label : undefined} aria-label={collapsed ? link.label : undefined}
      className={cn("group flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors hover:bg-sidebar-accent/70", active && "bg-sidebar-accent text-sidebar-accent-foreground", collapsed && "justify-center px-0")}
    >
      <Icon aria-hidden className={cn("size-5 shrink-0", ACCENT[link.accent])} />
      {!collapsed && <span className="truncate">{link.label}</span>}
      <LinkPending />
    </Link>
  );
}

function UserBlock({ userName, role, collapsed }: { userName: string; role: string; collapsed?: boolean }) {
  return (
    <div className="mt-auto space-y-1 border-t border-sidebar-border pt-3">
      {!collapsed && <p className="truncate px-1 text-sm"><span className="font-medium">{userName}</span> <span className="text-muted-foreground">· {role}</span></p>}
      <ThemeToggle withLabel={!collapsed} className={cn("w-full justify-start", collapsed && "justify-center")} />
      {!collapsed && <InstallButton className="w-full justify-start" />}
      <form action={logoutAction}>
        <Button type="submit" variant="ghost" className={cn("w-full justify-start", collapsed && "justify-center")} aria-label="Cerrar sesión" title={collapsed ? "Cerrar sesión" : undefined}>
          <LogOut aria-hidden />{!collapsed && <span>Cerrar sesión</span>}
        </Button>
      </form>
    </div>
  );
}

export function AppShell({ sections, tenantName, userName, role, defaultCollapsed, banner, children, logoSrc = null, home }: {
  sections: NavSection[]; tenantName: string; userName: string; role: string; defaultCollapsed: boolean; banner?: React.ReactNode; children: React.ReactNode; logoSrc?: string | null; /** pantalla de inicio de esta persona (p. ej. /pos para un mozo): va primera en la barra inferior */ home?: string;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [more, setMore] = useState(false);
  const all = sections.flatMap((s) => s.items);
  const active = activeHref(pathname, all);
  const bottom = bottomLinks(sections, 4, home);
  const toggle = () => { const n = !collapsed; setCollapsed(n); document.cookie = `${COOKIE}=${n ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`; };

  return (
    <div className="flex min-h-screen">
      {/* Escritorio: barra lateral agrupada y plegable */}
      <aside aria-label="Navegación principal" className={cn("print:!hidden sticky top-[var(--imp-h,0px)] hidden h-[calc(100vh-var(--imp-h,0px))] shrink-0 flex-col gap-3 overflow-y-auto border-r border-sidebar-border bg-sidebar p-3 text-sidebar-foreground md:flex", collapsed ? "w-[4.5rem]" : "w-64")}>
        <div className={cn("flex items-center gap-2 px-1 pt-1", collapsed && "justify-center")}>
          {logoSrc
            /* eslint-disable-next-line @next/next/no-img-element -- logo propio del establecimiento (ruta privada o https elegida por el dueño) */
            ? <img src={logoSrc} alt="" referrerPolicy="no-referrer" className="size-9 shrink-0 rounded-xl object-contain" data-testid="tenant-logo" />
            : <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Baby className="size-5" /></span>}
          {!collapsed && (logoSrc
            ? <div className="min-w-0"><p className="truncate font-semibold leading-tight">{tenantName}</p><p className="text-xs text-muted-foreground">con PequesSaaS</p></div>
            : <div className="min-w-0"><p className="font-semibold leading-tight">PequesSaaS</p><p className="truncate text-xs text-muted-foreground">{tenantName}</p></div>)}
        </div>
        <CommandPalette sections={sections} compact={collapsed} className={cn(collapsed && "justify-center px-0")} />
        <nav className="flex flex-col gap-4">
          {sections.map((s) => (
            <div key={s.key} role="group" aria-label={s.label} className="flex flex-col gap-1">
              {collapsed ? <hr className="mx-3 border-sidebar-border" /> : <p className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s.label}</p>}
              {s.items.map((l) => <NavItemLink key={l.href} link={l} active={l.href === active} collapsed={collapsed} />)}
            </div>
          ))}
        </nav>
        <UserBlock userName={userName} role={role} collapsed={collapsed} />
        <Button type="button" variant="ghost" size="sm" onClick={toggle} aria-label={collapsed ? "Expandir menú" : "Plegar menú"} aria-expanded={!collapsed} className="self-end">
          {collapsed ? <ChevronsRight aria-hidden /> : <><ChevronsLeft aria-hidden /><span>Plegar</span></>}
        </Button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Móvil: barra superior */}
        <header className="print:hidden sticky top-[var(--imp-h,0px)] z-30 flex items-center gap-2 border-b border-border bg-background/95 px-4 py-2 backdrop-blur md:hidden">
          {logoSrc
            /* eslint-disable-next-line @next/next/no-img-element -- logo propio del establecimiento */
            ? <img src={logoSrc} alt="" referrerPolicy="no-referrer" className="size-8 rounded-lg object-contain" />
            : <span aria-hidden className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground"><Baby className="size-4" /></span>}
          <div className="min-w-0 flex-1">{logoSrc ? <><p className="truncate text-sm leading-tight font-semibold">{tenantName}</p><p className="text-xs text-muted-foreground">con PequesSaaS</p></> : <><p className="text-sm leading-tight font-semibold">PequesSaaS</p><p className="truncate text-xs text-muted-foreground">{tenantName}</p></>}</div>
          <CommandPalette sections={sections} compact shortcut={false} className="size-11 justify-center px-0" />
          <ThemeToggle />
        </header>

        <main className="flex-1 p-4 pb-24 md:p-8 md:pb-8 print:p-0">
          {banner}
          {children}
        </main>

        {/* Móvil: barra inferior + «Más» */}
        <nav aria-label="Navegación rápida" className="print:hidden fixed inset-x-0 bottom-0 z-30 grid border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden" style={{ gridTemplateColumns: `repeat(${bottom.length + 1}, minmax(0, 1fr))` }}>
          {bottom.map((l) => {
            const Icon = ICONS[l.icon]; const on = l.href === active;
            return (
              <Link key={l.href} href={l.href} aria-current={on ? "page" : undefined} className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium", on ? "text-foreground" : "text-muted-foreground")}>
                <Icon aria-hidden className={cn("size-5", ACCENT[l.accent])} /><span className="truncate">{l.label}</span>
              </Link>
            );
          })}
          <Dialog.Root open={more} onOpenChange={setMore}>
            <Dialog.Trigger render={<button type="button" className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium text-muted-foreground" />}>
              <Menu aria-hidden className="size-5" /><span>Más</span>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
              <Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col gap-4 overflow-y-auto rounded-t-2xl border-t border-border bg-popover p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-popover-foreground outline-none">
                <Dialog.Title className="text-lg font-semibold">Menú</Dialog.Title>
                {sections.map((s) => (
                  <div key={s.key} role="group" aria-label={s.label} className="flex flex-col gap-1">
                    <p className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s.label}</p>
                    {s.items.map((l) => <NavItemLink key={l.href} link={l} active={l.href === active} onNavigate={() => setMore(false)} />)}
                  </div>
                ))}
                <UserBlock userName={userName} role={role} />
                <Dialog.Close render={<Button type="button" variant="outline" />}>Cerrar menú</Dialog.Close>
              </Dialog.Popup>
            </Dialog.Portal>
          </Dialog.Root>
        </nav>
      </div>
    </div>
  );
}
