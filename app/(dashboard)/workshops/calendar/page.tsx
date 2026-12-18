import Link from "next/link";
import { requireModule, requirePermission } from "@/lib/rbac";
import { sessionsBetween } from "@/lib/workshops/service";
import { CATEGORY_LABEL, WEEKDAYS, addDays, weekdayOf, type Category } from "@/lib/workshops/pure";
import { limaDate } from "@/lib/utils/date";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const TONE = { SCHEDULED: "info", COMPLETED: "success", CANCELLED: "danger" } as const;

/** Calendario mensual de sesiones (cada sesión enlaza a su asistencia). La docente solo ve las de sus talleres. */
export default async function WorkshopCalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await requireModule("WORKSHOPS");
  const { tenantId } = await requirePermission("workshops:run");
  const { month } = await searchParams;
  const today = limaDate();
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "") ? month! : today.slice(0, 7);
  const first = `${m}-01`, [y, mo] = m.split("-").map(Number) as [number, number];
  const nextMonth = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`, prevMonth = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
  const last = addDays(`${nextMonth}-01`, -1);
  const sessions = await sessionsBetween(tenantId, { id: user.id, role: user.role }, first, last);
  const lead = weekdayOf(first);
  const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")}`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Calendario de talleres</h1><Link href="/workshops" className="text-sm underline">← Talleres</Link></div>
      <nav className="flex items-center gap-3 text-sm"><Link href={`/workshops/calendar?month=${prevMonth}`} className="underline" aria-label="Mes anterior">← Anterior</Link><b className="capitalize" data-testid="calendar-month">{MONTHS[mo - 1]} {y}</b><Link href={`/workshops/calendar?month=${nextMonth}`} className="underline" aria-label="Mes siguiente">Siguiente →</Link><Link href="/workshops/calendar" className="underline">Hoy</Link></nav>
      <div className="overflow-x-auto"><div className="grid min-w-[44rem] grid-cols-7 gap-1 text-xs" data-testid="calendar-grid">
        {WEEKDAYS.map((d) => <div key={d} className="p-1 font-medium text-muted-foreground">{d.slice(0, 3)}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
        {days.map((d) => (
          <div key={d} className={`min-h-24 space-y-1 rounded-md border p-1 ${d === today ? "border-primary" : "border-border"}`} data-testid="calendar-day">
            <p className="font-medium">{Number(d.slice(8))}</p>
            {sessions.filter((s) => s.date === d).map((s) => (
              <Link key={s.id} href={`/workshops/sessions/${s.id}`} className="block rounded bg-muted p-1 hover:bg-accent" data-testid="calendar-session" title={`${s.workshopName} · ${CATEGORY_LABEL[s.category as Category]}`}>
                <span className="block truncate font-medium">{s.startTime} {s.workshopName}</span><Badge tone={TONE[s.status as keyof typeof TONE]}>{s.status === "CANCELLED" ? "Cancelada" : s.status === "COMPLETED" ? "Terminada" : `${s.enrolled + s.dropIns}/${s.capacity}`}</Badge>
              </Link>
            ))}
          </div>
        ))}
      </div></div>
      {sessions.length === 0 && <p className="text-sm text-muted-foreground">No hay sesiones este mes.</p>}
    </div>
  );
}
