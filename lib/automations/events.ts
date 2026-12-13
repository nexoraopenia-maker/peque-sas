import "server-only";
import { db } from "@/lib/db";
import { tenantHasModule } from "@/lib/plans/modules";
import { loadActive, type Fetch } from "@/lib/whatsapp/service";
import { automationsReady, loadRule } from "./store";
import { firstName, ruleAvailable, ruleDef } from "./rules";
import { entryExitMsg } from "./messages";
import { guardiansByChild, sendWhatsApp } from "./send";

const hhmm = (d: Date) => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

/**
 * Aviso de ingreso/salida (regla EVENT: no usa cron, así que funciona igual en Vercel Hobby). Se llama DESPUÉS de registrar el hecho y
 * fuera de la respuesta al usuario (`after`): un fallo de WhatsApp jamás impide ni retrasa el ingreso o la salida.
 * Nunca lanza. «refId» identifica el hecho (sesión de ludoteca o asistencia de guardería) y hace el aviso idempotente.
 */
export async function notifyEntryExit(i: { tenantId: string; childId: string; kind: "ENTRY" | "EXIT"; source: "PLAYGROUND" | "DAYCARE"; refId: string; at?: Date; fetchImpl?: Fetch }): Promise<{ sent: number }> {
  try {
    if (!(await automationsReady())) return { sent: 0 };                   // migración 0021 pendiente: sin reglas, sin avisos, sin errores
    const rule = await loadRule(i.tenantId, "ENTRY_EXIT_NOTICE");
    if (!rule?.enabled) return { sent: 0 };
    if (i.kind === "ENTRY" ? rule.params.onEntry === false : rule.params.onExit === false) return { sent: 0 };
    const t = await db.tenant.findFirst({ where: { id: i.tenantId, status: { in: ["ACTIVE", "DEMO"] } }, select: { name: true, modules: true } });
    if (!t || !ruleAvailable(t.modules, ruleDef("ENTRY_EXIT_NOTICE")) || !tenantHasModule(t.modules, i.source)) return { sent: 0 };
    if (!(await loadActive(i.tenantId))) return { sent: 0 };
    const child = await db.child.findFirst({ where: { id: i.childId, tenantId: i.tenantId }, select: { fullName: true } });
    if (!child) return { sent: 0 };
    const gs = (await guardiansByChild(i.tenantId, [i.childId], { marketing: false })).get(i.childId) ?? [];
    let sent = 0;
    for (const g of gs) {
      const r = await sendWhatsApp({ tenantId: i.tenantId, ruleKey: "ENTRY_EXIT_NOTICE", targetKey: `${i.kind}:${i.source}:${i.refId}:${g.id}`, to: g.phone, templateName: rule.templateName,
        msg: entryExitMsg({ guardian: g.name, child: firstName(child.fullName), kind: i.kind, time: hhmm(i.at ?? new Date()), tenant: t.name }), relatedType: i.source === "PLAYGROUND" ? "PlaygroundSession" : "DaycareAttendance", relatedId: i.refId, fetchImpl: i.fetchImpl });
      if (r.outcome === "SENT") sent++;
    }
    return { sent };
  } catch (e) {
    console.error("[automations] aviso de ingreso/salida falló:", e instanceof Error ? e.name : "error");
    return { sent: 0 };
  }
}
