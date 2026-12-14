import Link from "next/link";
import { forbidden } from "next/navigation";
import { requireUser, userCan } from "@/lib/rbac";
import { db } from "@/lib/db";
import { tableExists } from "@/lib/db/schema";
import { detailReady, listIncidents } from "@/lib/incidents/service";
import { INCIDENT_TYPE_LABEL, SEVERITIES, SEVERITY_LABEL, isSeverity, type IncidentKind } from "@/lib/incidents/pure";
import { loadRule } from "@/lib/automations/store";
import { ruleAvailable, ruleDef } from "@/lib/automations/rules";
import { loadActive } from "@/lib/whatsapp/service";
import { markIncidentNotifiedAction, sendIncidentNoticeAction, updateIncidentAction } from "@/actions/incidents";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const when = (d: Date) => d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });
const SRC = { PLAYGROUND: "Ludoteca", DAYCARE: "Guardería" } as const;
const TONE = { LOW: "neutral", MEDIUM: "warning", HIGH: "danger" } as const;
const VERIF = { NONE: "sin verificar", DNI_PARTIAL: "DNI verificado", MANUAL: "documento verificado por el personal" } as const;
const KIND = { GUARDIAN: "apoderado", AUTHORIZED: "persona autorizada", UNKNOWN: "no identificada" } as const;

/**
 * Incidencias de ludoteca y guardería en una sola vista, y bitácora de retiros. Cada tipo se muestra solo si el usuario tiene su permiso Y el
 * establecimiento su módulo (un cliente sin guardería no ve nada de guardería). Todas las consultas llevan el tenantId de la sesión.
 */
export default async function IncidentsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; sev?: string; pend?: string; kind?: string }> }) {
  const user = await requireUser();
  const kinds: IncidentKind[] = [];
  if (userCan(user, "playground:use")) kinds.push("PLAYGROUND");
  if (userCan(user, "daycare:attendance")) kinds.push("DAYCARE");
  if (kinds.length === 0 || !user.tenantId) forbidden();
  const tenantId = user.tenantId, q = await searchParams;
  const shown: IncidentKind[] = (q.kind === "PLAYGROUND" || q.kind === "DAYCARE") && kinds.includes(q.kind) ? [q.kind] : kinds;
  const ready = await detailReady();
  const pickupsReady = await tableExists("PickupEvent");
  const [rows, rule, cfg, tenant] = await Promise.all([
    listIncidents(tenantId, shown, { severity: isSeverity(q.sev) ? q.sev : undefined, pendingNotice: q.pend === "1" }),
    loadRule(tenantId, "INCIDENT_PARENT_NOTICE"), loadActive(tenantId), db.tenant.findFirst({ where: { id: tenantId }, select: { modules: true } }),
  ]);
  const canWa = Boolean(rule?.enabled && cfg && tenant && ruleAvailable(tenant.modules, ruleDef("INCIDENT_PARENT_NOTICE")));
  const events = pickupsReady ? await db.pickupEvent.findMany({ where: { tenantId, source: { in: shown } }, orderBy: { createdAt: "desc" }, take: 40 }) : [];
  const kids = events.length ? await db.child.findMany({ where: { tenantId, id: { in: [...new Set(events.map((e) => e.childId))] } }, select: { id: true, fullName: true } }) : [];
  const childName = new Map(kids.map((k) => [k.id, k.fullName]));
  const link = (over: Record<string, string>) => { const p = new URLSearchParams({ ...(q.sev ? { sev: q.sev } : {}), ...(q.pend ? { pend: q.pend } : {}), ...(q.kind ? { kind: q.kind } : {}), ...over }); for (const [k, v] of [...p]) if (!v) p.delete(k); const s = p.toString(); return `/incidents${s ? `?${s}` : ""}`; };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Incidencias y retiros</h1>
      <ErrorBanner message={q.e} /><OkBanner message={q.ok} />
      {!ready && <Alert tone="warning" data-testid="incidents-migration-warning">Falta aplicar la migración <b>0022</b> en la base de datos: por ahora las incidencias se muestran como «Leve», no se puede registrar el aviso al apoderado, editarlas ni ver la bitácora de retiros. El resto funciona con normalidad.</Alert>}

      <section className="space-y-3" aria-labelledby="inc-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="inc-h" className="text-lg font-semibold">Incidencias</h2>
          <p className="text-sm text-muted-foreground">
            Registrar: {kinds.includes("PLAYGROUND") && <Link className="underline" href="/playground/live">Ludoteca en vivo</Link>}{kinds.length === 2 && " · "}{kinds.includes("DAYCARE") && <Link className="underline" href="/daycare/incidents">Guardería</Link>}
          </p>
        </div>
        <nav aria-label="Filtros" className="flex flex-wrap gap-2 text-sm">
          <Link className={`rounded-full border px-3 py-1 ${!q.sev ? "bg-muted font-medium" : ""}`} href={link({ sev: "" })}>Todas</Link>
          {SEVERITIES.map((s) => <Link key={s} className={`rounded-full border px-3 py-1 ${q.sev === s ? "bg-muted font-medium" : ""}`} href={link({ sev: s })}>{SEVERITY_LABEL[s]}</Link>)}
          <Link className={`rounded-full border px-3 py-1 ${q.pend === "1" ? "bg-muted font-medium" : ""}`} href={link({ pend: q.pend === "1" ? "" : "1" })}>Sin aviso al apoderado</Link>
          {kinds.length === 2 && (["PLAYGROUND", "DAYCARE"] as const).map((k) => <Link key={k} className={`rounded-full border px-3 py-1 ${q.kind === k ? "bg-muted font-medium" : ""}`} href={link({ kind: q.kind === k ? "" : k })}>{SRC[k]}</Link>)}
        </nav>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="no-incidents">No hay incidencias con este filtro.</p> : (
          <ul className="divide-y divide-border rounded-lg border border-border" data-testid="incident-list">
            {rows.map((r) => (
              <li key={`${r.kind}:${r.id}`} className="space-y-2 p-3 text-sm" data-testid={`incident-${r.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <b>{r.childName}</b><Badge>{SRC[r.kind]}</Badge><Badge tone={TONE[r.severity]}>{SEVERITY_LABEL[r.severity]}</Badge>
                  <span className="text-muted-foreground">{INCIDENT_TYPE_LABEL[r.type]} · {when(r.at)}{r.revisions > 0 ? ` · editada ${r.revisions} vez(es)` : ""}</span>
                </div>
                <p>{r.description}</p>
                {r.followUp && <p className="text-muted-foreground">Seguimiento: {r.followUp}</p>}
                <p className={r.notifiedAt || r.notifyMethod ? "text-success-fg" : "text-warning-fg"}>
                  {r.notifiedAt ? `Apoderado avisado (${r.notifyMethod === "WHATSAPP" ? "WhatsApp" : "llamada o en persona"}) el ${when(r.notifiedAt)}` : r.notifyMethod ? "Apoderado avisado (registro anterior, sin fecha)" : "Apoderado sin avisar"}
                </p>
                {ready && (
                  <div className="flex flex-wrap items-start gap-2">
                    {!r.notifiedAt && !r.notifyMethod && (
                      <>
                        <form action={markIncidentNotifiedAction}><input type="hidden" name="kind" value={r.kind} /><input type="hidden" name="id" value={r.id} /><Button size="sm" variant="outline">Ya avisé al apoderado</Button></form>
                        {canWa && <form action={sendIncidentNoticeAction}><input type="hidden" name="kind" value={r.kind} /><input type="hidden" name="id" value={r.id} /><Button size="sm">Avisar por WhatsApp</Button></form>}
                      </>
                    )}
                    <details className="w-full sm:w-auto">
                      <summary className="cursor-pointer text-sm underline">Editar</summary>
                      <form action={updateIncidentAction} className="mt-2 grid gap-2 w-full max-w-md">
                        <input type="hidden" name="kind" value={r.kind} /><input type="hidden" name="id" value={r.id} />
                        <label className="block space-y-1 text-sm"><span className="font-medium">Descripción (se conserva la versión anterior)</span><textarea name="description" required minLength={3} maxLength={1000} defaultValue={r.description} rows={3} className="w-full rounded-md border border-input bg-card p-2 text-sm" /></label>
                        <label className="block space-y-1 text-sm"><span className="font-medium">Gravedad</span><Select name="severity" defaultValue={r.severity}>{SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>)}</Select></label>
                        <label className="block space-y-1 text-sm"><span className="font-medium">Seguimiento (opcional)</span><Input name="followUp" defaultValue={r.followUp ?? ""} maxLength={500} /></label>
                        <Button size="sm">Guardar cambios</Button>
                      </form>
                    </details>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {ready && !canWa && <p className="text-xs text-muted-foreground">«Avisar por WhatsApp» aparece cuando el propietario enciende «Aviso de incidencia al apoderado» en Configuración › Automatizaciones y WhatsApp está activo.</p>}
      </section>

      <section className="space-y-2" aria-labelledby="pick-h">
        <h2 id="pick-h" className="text-lg font-semibold">Bitácora de retiros</h2>
        <p className="text-xs text-muted-foreground">Registro inmutable de cada entrega y de cada intento denegado. No se guardan los dígitos del DNI, solo si se verificó.</p>
        {!pickupsReady ? <p className="text-sm text-muted-foreground">Disponible al aplicar la migración 0022.</p> : events.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="no-pickups">Aún no hay retiros registrados.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="pickup-log">
            <thead className="text-left text-muted-foreground"><tr><th className="p-2">Fecha</th><th>Menor</th><th>Origen</th><th>Resultado</th><th>Persona</th><th>Verificación</th><th>Nota</th></tr></thead>
            <tbody>{events.map((e) => (
              <tr key={e.id} className="border-t border-border">
                <td className="p-2">{when(e.createdAt)}</td><td>{childName.get(e.childId) ?? "—"}</td><td>{SRC[e.source as keyof typeof SRC]}</td>
                <td className={e.outcome === "DENIED" ? "font-medium text-danger-fg" : ""}>{e.outcome === "DENIED" ? "Denegado" : "Entregado"}</td>
                <td>{e.personName ?? "—"} ({KIND[e.personKind as keyof typeof KIND]})</td><td>{VERIF[e.verification as keyof typeof VERIF]}</td><td>{e.note ?? ""}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
