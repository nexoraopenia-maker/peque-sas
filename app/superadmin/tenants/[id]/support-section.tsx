import { startImpersonationAction } from "@/actions/impersonation";
import type { SupportSession } from "@/lib/superadmin/support";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Lima" }) : "—");
const END: Record<string, string> = { MANUAL: "terminada a mano", EXPIRED: "venció el tiempo", SUPERSEDED: "reemplazada por otra sesión", SESSION_ENDED: "se cerró la sesión del SuperAdmin" };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const ROLE: Record<string, string> = { OWNER: "Propietario", ADMIN: "Administrador", RECEPTION: "Recepción", TEACHER: "Docente" };

export function SupportSection({ tenantId, users, blocked, sessions }: { tenantId: string; users: { id: string; name: string; email: string; role: string }[]; blocked: string | null; sessions: SupportSession[] }) {
  return (
    <section aria-labelledby="soporte" className="space-y-3 rounded-lg border border-border p-4 text-sm">
      <h2 id="soporte" className="text-base font-semibold">Entrar como el cliente (modo soporte)</h2>
      <p className="text-muted-foreground">Ves el panel tal como lo ve el usuario elegido, con un aviso rojo permanente y tiempo limitado. Todo queda registrado: quién, cuándo, por qué y cada pantalla o acción. <b>Nunca</b> se puede entrar a credenciales (WhatsApp, SUNAT), usuarios, contraseñas, códigos del portal, suscripción ni a los mensajes y campañas del cliente.</p>
      {blocked ? <Alert tone="warning">{blocked}</Alert> : (
        <form action={startImpersonationAction} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="tenantId" value={tenantId} />
          <Field label="Entrar como"><Select name="userId" required>{users.map((u) => <option key={u.id} value={u.id}>{u.name} · {ROLE[u.role] ?? u.role}</option>)}</Select></Field>
          <Field label="Modo"><Select name="mode" defaultValue="READONLY"><option value="READONLY">Solo lectura (recomendado): no se puede cambiar nada</option><option value="WRITE">Con cambios: lo que hagas tiene efecto real (ventas, caja…)</option></Select></Field>
          <Field label="Motivo (queda registrado)" hint="Ej.: ticket #123, el cliente no ve sus reservas" className="sm:col-span-2"><Input name="reason" required minLength={10} maxLength={300} autoComplete="off" /></Field>
          <Field label="Duración"><Select name="minutes" defaultValue="30"><option value="15">15 minutos</option><option value="30">30 minutos</option><option value="60">60 minutos</option></Select></Field>
          <label className="flex items-start gap-2 self-end pb-2"><input type="checkbox" name="ack" required className="mt-1 size-5" /> Entiendo que todo lo que haga queda registrado a mi nombre.</label>
          <div className="sm:col-span-2"><Button type="submit">Entrar como cliente</Button></div>
        </form>
      )}

      <div>
        <h3 className="mb-1 font-medium">Sesiones de soporte recientes</h3>
        {sessions.length === 0 ? <p className="text-muted-foreground">Aún no hubo sesiones de soporte en este cliente.</p> : (
          <ul className="space-y-2" aria-label="Sesiones de soporte">
            {sessions.map((s) => (
              <li key={s.id} className="rounded-lg border border-border p-3" data-testid="support-session">
                <details>
                  <summary className="cursor-pointer">
                    <span className="font-medium">{when(s.startedAt)}</span> · {s.superAdmin} como {s.target} ({ROLE[s.targetRole] ?? s.targetRole}) {" "}
                    <Badge tone={s.mode === "WRITE" ? "warning" : "info"}>{s.mode === "WRITE" ? "Con cambios" : "Solo lectura"}</Badge>{" "}
                    <Badge tone={s.endedAt ? "neutral" : "danger"}>{s.endedAt ? `Terminó ${when(s.endedAt)} (${END[s.endedReason ?? ""] ?? s.endedReason})` : "Activa"}</Badge>
                  </summary>
                  <div className="mt-2 space-y-2">
                    <p><b>Motivo:</b> {s.reason}</p>
                    <p className="text-muted-foreground">Vencía {when(s.expiresAt)} · {plural(s.counts.views, "pantalla vista", "pantallas vistas")} · {plural(s.counts.actions, "acción", "acciones")} · {plural(s.counts.blocked, "intento bloqueado", "intentos bloqueados")} · {plural(s.counts.audited, "operación auditada", "operaciones auditadas")}</p>
                    <ol className="max-h-72 space-y-0.5 overflow-y-auto rounded-md bg-muted/40 p-2" aria-label="Línea de tiempo">
                      {s.timeline.map((e, i) => (
                        <li key={i} className="flex flex-wrap gap-2"><span className="text-muted-foreground">{e.at.toLocaleTimeString("es-PE", { timeStyle: "medium", timeZone: "America/Lima" })}</span>
                          <Badge tone={e.kind === "BLOCKED" ? "danger" : e.kind === "ACTION" || e.kind === "AUDIT" ? "warning" : "neutral"}>{e.kind === "VIEW" ? "Vio" : e.kind === "ACTION" ? "Acción" : e.kind === "AUDIT" ? "Operación" : "Bloqueado"}</Badge> <code>{e.label}</code></li>
                      ))}
                      {s.timeline.length === 0 && <li className="text-muted-foreground">Sin actividad registrada.</li>}
                    </ol>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
