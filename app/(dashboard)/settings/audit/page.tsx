import { requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { limaDate } from "@/lib/utils/date";

export const dynamic = "force-dynamic";
const dt = (d: Date) => d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Lima" });
const isDay = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "");
const LIMIT = 100;

/** V2-8: auditoría del establecimiento (solo el propietario). Muestra quién, cuándo, qué hizo y, cuando existe, el valor anterior y el nuevo de cada campo. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string; entity?: string; from?: string; to?: string }> }) {
  const { tenantId } = await requirePermission("settings:manage");
  const q = await searchParams;
  const from = isDay(q.from), to = isDay(q.to), action = (q.q ?? "").trim().slice(0, 40), entity = (q.entity ?? "").trim().slice(0, 40);
  const where = {
    tenantId,
    ...(action ? { action: { contains: action } } : {}), ...(entity ? { entity } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: new Date(`${from}T00:00:00-05:00`) } : {}), ...(to ? { lt: new Date(new Date(`${to}T00:00:00-05:00`).getTime() + 86_400_000) } : {}) } } : {}),
  };
  const [logs, entities, hasDiffs] = await Promise.all([
    db.auditLog.findMany({ where, orderBy: { createdAt: "desc" }, take: LIMIT, include: { actor: { select: { name: true, role: true } } } }),
    db.auditLog.findMany({ where: { tenantId }, distinct: ["entity"], select: { entity: true }, orderBy: { entity: "asc" } }),
    tableExists("AuditDiff"),
  ]);
  const diffs = hasDiffs && logs.length ? await db.auditDiff.findMany({ where: { tenantId, auditLogId: { in: logs.map((l) => l.id) } }, orderBy: { field: "asc" } }) : [];
  const byLog = new Map<string, typeof diffs>();
  for (const d of diffs) byLog.set(d.auditLogId, [...(byLog.get(d.auditLogId) ?? []), d]);
  const input = "h-9 rounded-md border border-input bg-background px-2 text-sm";
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Auditoría</h1>
      <p className="text-sm text-muted-foreground">Operaciones sensibles del establecimiento. Los cambios muestran el valor anterior y el nuevo; los secretos y los datos de salud de menores nunca se guardan. Hoy: {limaDate()}.</p>
      <form className="flex flex-wrap items-end gap-2 text-sm" data-testid="audit-filters">
        <label>Acción contiene<br /><input name="q" defaultValue={action} className={input} placeholder="user., product…" /></label>
        <label>Entidad<br /><select name="entity" defaultValue={entity} className={input}><option value="">Todas</option>{entities.map((e) => e.entity && <option key={e.entity} value={e.entity}>{e.entity}</option>)}</select></label>
        <label>Desde<br /><input name="from" type="date" defaultValue={from} className={input} /></label>
        <label>Hasta<br /><input name="to" type="date" defaultValue={to} className={input} /></label>
        <button className="h-9 rounded-md border border-input px-3">Filtrar</button>
      </form>
      <ul className="divide-y divide-border rounded-lg border border-border text-sm" data-testid="audit-list">
        {logs.map((l) => {
          const meta = (l.metadata ?? {}) as Record<string, unknown>;
          const d = byLog.get(l.id) ?? [];
          return (
            <li key={l.id} className="space-y-1 p-3" data-action={l.action}>
              <p><b>{l.action}</b>{l.entity ? ` · ${l.entity}` : ""} <span className="text-muted-foreground">· {dt(l.createdAt)} · {l.actor ? `${l.actor.name} (${l.actor.role})` : "sistema"}</span>
                {typeof meta.impersonatedBy === "string" && <span className="ml-2 rounded bg-warning/20 px-1.5 text-xs">modo soporte</span>}</p>
              {d.length > 0 && (
                <ul className="ml-4 list-disc text-muted-foreground" data-testid="audit-diffs">
                  {d.map((x) => <li key={x.id}><code>{x.field}</code>: {x.beforeValue ?? "—"} → <b className="text-foreground">{x.afterValue ?? "—"}</b></li>)}
                </ul>
              )}
            </li>
          );
        })}
        {logs.length === 0 && <li className="p-3 text-muted-foreground">Sin registros para este filtro.</li>}
      </ul>
      {logs.length === LIMIT && <p className="text-xs text-muted-foreground">Se muestran los {LIMIT} más recientes: acota las fechas o el filtro para ver otros.</p>}
    </div>
  );
}
