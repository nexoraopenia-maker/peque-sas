import { requirePermission, requireFeature } from "@/lib/rbac";
import { db } from "@/lib/db";
import { saveAutomationRuleAction } from "@/actions/automations";
import { RULES, defaultParams, ruleAvailable, type ParamDef, type Params, type RuleDef } from "@/lib/automations/rules";
import { automationsReady, loadRules, ruleSchemaReady, sentLast7Days } from "@/lib/automations/store";
import { loadActive } from "@/lib/whatsapp/service";
import { emailConfigured } from "@/lib/email/resend";
import { MODULE_LABEL } from "@/lib/plans/modules";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "nunca");
const last = (p: string) => (p ? `…${p.replace(/\D/g, "").slice(-3)}` : "");

/** Frase fija que dice, sin ambigüedad, quién recibe el aviso con la configuración ACTUAL (se muestra para la alerta de tiempo). */
function recipientNow(p: Params, ownerPhone: string | null): string {
  if (p.recipient === "INTERNAL") {
    const phone = String(p.internalPhone || ownerPhone || "");
    return phone
      ? `AVISO INTERNO: lo recibe el equipo en el teléfono ${last(phone)} (${p.internalPhone ? "el que indicaste aquí" : "el teléfono del propietario de la configuración de WhatsApp"}). No se avisa a ningún apoderado.`
      : "AVISO INTERNO, pero no hay teléfono del equipo: indícalo aquí o en la configuración de WhatsApp; mientras tanto no se enviará nada.";
  }
  return "APODERADO: lo recibe el apoderado del menor (hasta 2 con teléfono registrado), con plantilla aprobada por Meta. No hay aviso interno.";
}

function ParamField({ def, value }: { def: ParamDef; value: boolean | number | string }) {
  const name = `p_${def.name}`;
  if (def.type === "bool") return <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={name} defaultChecked={Boolean(value)} className="size-4" /> {def.label}</label>;
  if (def.type === "select") return <label className="block space-y-1.5 text-sm"><span className="font-medium">{def.label}</span><Select name={name} defaultValue={String(value)}>{def.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></label>;
  if (def.type === "int") return <label className="block space-y-1.5 text-sm"><span className="font-medium">{def.label}</span><Input name={name} type="number" inputMode="numeric" min={def.min} max={def.max} defaultValue={Number(value)} /></label>;
  return <label className="block space-y-1.5 text-sm"><span className="font-medium">{def.label}</span><Input name={name} defaultValue={String(value)} maxLength={def.maxLength} inputMode={def.pattern === "phone" ? "tel" : undefined} placeholder={def.pattern === "url" ? "https://…" : undefined} /></label>;
}

export default async function AutomationsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { tenantId } = await requirePermission("automations:manage");
  await requireFeature("AUTOMATIONS");
  const q = await searchParams;
  const [ready, tenant, wa] = await Promise.all([automationsReady(), db.tenant.findFirst({ where: { id: tenantId }, select: { modules: true } }), loadActive(tenantId)]);
  const rules = ready ? await loadRules(tenantId) : new Map();
  const sent7 = await sentLast7Days(tenantId);
  const mailOk = emailConfigured();
  const schemaOk = new Map(await Promise.all(RULES.map(async (r) => [r.key, await ruleSchemaReady(r)] as const)));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Automatizaciones</h1>
      <ErrorBanner message={q.e} /><OkBanner message={q.ok} />
      <p className="text-sm text-muted-foreground">Avisos que el sistema envía solo. Todas empiezan <b>apagadas</b>: enciende únicamente las que quieras. Los mensajes por WhatsApp salen desde el número de tu establecimiento y, para escribir primero a un apoderado, Meta exige una <b>plantilla aprobada</b>; sin ella el aviso solo llega si el apoderado te escribió en las últimas 24 h, y si no se omite (nunca se simula un envío).</p>

      {!ready && <Alert tone="warning" data-testid="migration-warning">Falta aplicar la migración <b>0021</b> en la base de datos. Hasta entonces no se pueden guardar ni ejecutar automatizaciones; el resto del sistema funciona con normalidad. Pídele al equipo de PequesSaaS que la aplique.</Alert>}
      {!wa && <Alert tone="warning" data-testid="whatsapp-inactive">WhatsApp no está configurado o activo (<a className="underline" href="/settings/whatsapp">Configuración › WhatsApp</a>): los avisos por WhatsApp se omitirán hasta que lo actives.</Alert>}

      <section className="space-y-1 rounded-lg border border-border p-4 text-sm" data-testid="schedule-note">
        <h2 className="font-semibold">Cuándo se ejecutan</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li><b>Al ocurrir:</b> avisos de ingreso y salida.</li>
          <li><b>Una vez por la mañana</b> (≈07:00 de Lima): mensualidades, cumpleaños, encuestas y, los lunes, el reporte semanal.</li>
          <li><b>Una vez por la tarde</b> (≈17:00 de Lima): reporte diario de guardería.</li>
          <li><b>Alerta «faltan 5 minutos»:</b> necesita ejecutarse cada pocos minutos y el plan actual de Vercel (Hobby) solo permite tareas diarias; queda lista para activarse al pasar a Vercel Pro. Mientras tanto, el semáforo de la pantalla en vivo sigue avisando en pantalla.</li>
        </ul>
        <p className="text-xs text-muted-foreground">En Vercel Hobby las tareas diarias pueden correr hasta 1 hora después de lo indicado. Repetir una ejecución nunca duplica un aviso.</p>
      </section>

      {RULES.map((def: RuleDef) => {
        const row = rules.get(def.key);
        const p: Params = { ...defaultParams(def.key), ...(row?.params ?? {}) };
        const available = tenant ? ruleAvailable(tenant.modules, def) : false;
        const missing = def.modules.filter((m) => !(tenant && ruleAvailable(tenant.modules, { ...def, modules: [m] })));
        const enabled = Boolean(row?.enabled);
        const needsMig = !schemaOk.get(def.key) && ready;       // la migración 0022 aún no está aplicada
        const usable = available && ready && !needsMig;
        return (
          <form key={def.key} action={saveAutomationRuleAction} data-testid={`rule-${def.key}`} className="space-y-3 rounded-lg border border-border p-4">
            <input type="hidden" name="ruleKey" value={def.key} />
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{def.label}</h2>
              <Badge tone={enabled ? "success" : "neutral"}>{enabled ? "Encendida" : "Apagada"}</Badge>
              {def.trigger === "FREQUENT" && <Badge tone="warning">No corre en Vercel Hobby</Badge>}
              {!available && <Badge tone="danger">No disponible en tu plan</Badge>}
              {needsMig && <Badge tone="warning">Requiere la migración 0022</Badge>}
              {def.trigger === "MANUAL" && <Badge>Se usa con un botón</Badge>}
            </div>
            <p className="text-sm">{def.description}</p>
            <dl className="grid gap-1 text-sm sm:grid-cols-[9rem_1fr]">
              <dt className="font-medium">Cuándo</dt><dd className="text-muted-foreground">{def.when}</dd>
              <dt className="font-medium">Quién lo recibe</dt><dd className="text-muted-foreground" data-testid={`audience-${def.key}`}>{def.audience}</dd>
              {def.channel === "EMAIL" && <><dt className="font-medium">Correo</dt><dd className={mailOk ? "text-muted-foreground" : "text-warning-fg"}>{mailOk ? "El correo transaccional está configurado." : "El correo transaccional (Resend) no está configurado en el servidor: el reporte se omitirá."}</dd></>}
            </dl>
            {def.key === "TIME_ALERT" && <Alert tone="info" data-testid="recipient-summary"><b>Con tu configuración actual:</b> {recipientNow(p, wa?.ownerAlertPhone ?? null)}</Alert>}
            {!available && <p className="text-sm text-warning-fg">Necesita: Automatizaciones y WhatsApp{missing.length ? `, y ${missing.map((m) => MODULE_LABEL[m]).join(", ")}` : ""}.</p>}

            {def.channel === "WHATSAPP" && (
              <div className="space-y-1.5">
                <label className="block space-y-1.5 text-sm"><span className="font-medium">Plantilla de Meta (nombre)</span>
                  <Input name="templateName" defaultValue={row?.templateName ?? ""} placeholder="p. ej. aviso_ingreso_salida" maxLength={100} autoComplete="off" /></label>
                <p className="text-xs text-muted-foreground">Variables de la plantilla, en este orden: {def.templateVars.map((v, i) => `{{${i + 1}}} ${v}`).join(" · ")}. Sin nombre de plantilla se envía texto libre (solo dentro de las 24 h de una conversación).</p>
              </div>
            )}
            {def.params.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{def.params.map((pd) => <ParamField key={pd.name} def={pd} value={p[pd.name] ?? pd.default} />)}</div>}

            <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" name="enabled" defaultChecked={enabled} disabled={!usable} className="size-4" /> Encender esta automatización</label>
            <div className="flex flex-wrap items-center gap-3">
              <Button disabled={!usable}>Guardar</Button>
              <span className="text-xs text-muted-foreground">Última ejecución: {when(row?.lastRunAt ?? null)}{row?.lastSummary ? ` — ${row.lastSummary}` : ""} · Enviados en 7 días: {sent7.get(def.key) ?? 0}</span>
            </div>
          </form>
        );
      })}
    </div>
  );
}
