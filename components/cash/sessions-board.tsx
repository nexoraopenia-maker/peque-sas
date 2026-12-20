import Link from "next/link";
import { formatSoles } from "@/lib/billing/money";
import { STATE_LABEL, type SessionState } from "@/lib/playground/time";
import type { CashierSession } from "@/lib/pos/caja";
import { Badge } from "@/components/ui/badge";

const TONE: Record<SessionState, "success" | "warning" | "danger"> = { ACTIVE: "success", DUE_SOON: "warning", TIME_UP: "danger", EXCEEDED: "danger" };
const left = (m: number) => (m >= 0 ? `Restan ${m} min` : `Pasado ${-m} min`);

/**
 * Sesiones de ludoteca abiertas (los menores en tiempo de uso), con el semáforo de siempre y el importe estimado. La salida y el cobro se hacen en «Control en vivo»,
 * porque exigen verificar quién retira al menor: Caja no se salta ese paso. `q` filtra esa pantalla por pulsera.
 */
export function SessionsBoard({ sessions, canOpen }: { sessions: CashierSession[]; canOpen: boolean }) {
  if (sessions.length === 0) return <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground" data-testid="caja-sessions-empty">No hay menores en tiempo de uso ahora.</p>;
  return (
    <ul className="grid gap-2 md:grid-cols-2" data-testid="caja-sessions">
      {sessions.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm" data-testid="caja-session" data-state={s.state}>
          <span className="space-y-0.5">
            <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{s.childName}</span><Badge tone={TONE[s.state]}>{STATE_LABEL[s.state]}</Badge></span>
            <span className="block text-xs text-muted-foreground">Pulsera {s.bracelet} · {s.contractedMinutes} min · {left(s.remainingMin)}{s.estimateCents !== null ? ` · estimado ${formatSoles(s.estimateCents)}` : ""}</span>
          </span>
          {canOpen && <Link href={`/playground/live?q=${encodeURIComponent(s.bracelet)}`} className="inline-flex min-h-11 items-center rounded-md border border-border px-3 font-medium hover:bg-muted" data-testid="caja-session-charge">Cobrar y dar salida</Link>}
        </li>
      ))}
    </ul>
  );
}
