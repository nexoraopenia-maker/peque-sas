"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@base-ui/react/dialog";
import { Search } from "lucide-react";
import { globalSearchAction } from "@/actions/search";
import { filterDestinations, isPaletteShortcut, moveSelection, type Destination } from "@/lib/search/palette";
import { isSearchable } from "@/lib/search/pure";
import type { GlobalResults } from "@/lib/search/global";
import type { NavSection } from "@/lib/nav";
import { cn } from "@/lib/utils";

type Row = { id: string; label: string; sub: string; href: string; group: string };
const EMPTY: GlobalResults = { families: [], reservations: [], tooShort: true };

/**
 * Paleta de búsqueda global: Ctrl/Cmd+K (o el botón «Buscar») → escribe → flechas → Enter. Encuentra pantallas del menú (solo las permitidas, ya filtradas
 * por el servidor), familias/menores y reservas. Los datos salen de una acción del servidor que respeta rol, módulos y establecimiento.
 */
export function CommandPalette({ sections, className, compact = false, shortcut = true }: { sections: NavSection[]; className?: string; compact?: boolean; /** solo UNA instancia por pantalla escucha Ctrl/Cmd+K (si no, se abrirían dos diálogos) */ shortcut?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [remote, setRemote] = useState<GlobalResults>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const seq = useRef(0);
  const listId = useId();
  const titleId = useId();
  const destinations: Destination[] = useMemo(() => sections.flatMap((s) => s.items.map((i) => ({ href: i.href, label: i.label, group: s.label }))), [sections]);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => { if (isPaletteShortcut(e)) { e.preventDefault(); setOpen((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  // Búsqueda en el servidor con retardo; las respuestas atrasadas se descartan
  useEffect(() => {
    if (!open || !isSearchable(q)) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try { const r = await globalSearchAction(q); if (mine === seq.current) setRemote(r); } catch { if (mine === seq.current) setRemote(EMPTY); } finally { if (mine === seq.current) setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, open]);

  const searchable = isSearchable(q);
  const rows: Row[] = [
    ...filterDestinations(destinations, q).map((d) => ({ id: `d:${d.href}`, label: d.label, sub: d.group, href: d.href, group: "Ir a" })),
    ...(searchable ? remote.families.map((f) => ({ ...f, id: `f:${f.id}`, group: "Familias" })) : []),
    ...(searchable ? remote.reservations.map((r) => ({ ...r, id: `r:${r.id}`, group: "Reservas" })) : []),
  ];
  const sel = Math.min(active, rows.length - 1);
  const go = (r: Row | undefined) => { if (!r) return; setOpen(false); router.push(r.href); };
  const reset = (next: boolean) => { setOpen(next); if (!next) { seq.current++; setQ(""); setRemote(EMPTY); setActive(0); setBusy(false); } };

  return (
    <Dialog.Root open={open} onOpenChange={reset}>
      <Dialog.Trigger render={<button type="button" className={cn("inline-flex min-h-11 items-center gap-2 rounded-md border border-input bg-card px-3 text-sm text-muted-foreground hover:bg-muted", className)} aria-label="Buscar (Ctrl K)" data-testid="open-search" />}>
        <Search className="size-4" aria-hidden />{!compact && <><span className="flex-1 text-left">Buscar…</span><kbd className="rounded border border-border px-1.5 text-xs">Ctrl K</kbd></>}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="fixed top-[10vh] left-1/2 z-50 flex max-h-[75vh] w-[min(40rem,calc(100vw-1rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg outline-none" data-testid="search-palette">
          <Dialog.Title id={titleId} className="px-4 pt-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Buscar pantallas, familias y reservas</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 text-muted-foreground" aria-hidden />
            <input
              autoFocus role="combobox" aria-expanded aria-controls={listId} aria-activedescendant={rows[sel] ? `${listId}-${sel}` : undefined} aria-labelledby={titleId}
              value={q} onChange={(e) => { setQ(e.target.value); setActive(0); if (!isSearchable(e.target.value)) { seq.current++; setRemote(EMPTY); setBusy(false); } }} autoComplete="off" placeholder="Buscar pantallas, familias, reservas…"
              className="h-12 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive(moveSelection(sel, 1, rows.length)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setActive(moveSelection(sel, -1, rows.length)); }
                else if (e.key === "Enter") { e.preventDefault(); go(rows[sel]); }
              }}
            />
          </div>
          <ul id={listId} role="listbox" aria-label="Resultados" className="overflow-y-auto p-1">
            {rows.map((r, i) => (
              <li key={r.id} id={`${listId}-${i}`} role="option" aria-selected={i === sel} data-testid="search-result"
                  onMouseEnter={() => setActive(i)} onClick={() => go(r)}
                  className={cn("flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm", i === sel && "bg-muted")}>
                <span className="min-w-0 truncate font-medium">{r.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{r.group === "Ir a" ? r.sub : `${r.group} · ${r.sub}`}</span>
              </li>
            ))}
          </ul>
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground" aria-live="polite">
            {busy ? "Buscando…" : !searchable ? "Escribe al menos 2 letras o números para buscar familias y reservas." : rows.length === 0 ? "Sin resultados." : "↑ ↓ para moverte · Enter para abrir · Esc para cerrar"}
          </p>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
