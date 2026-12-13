"use server";
import { revalidatePath } from "next/cache";
import { requirePermission, requireFeature } from "@/lib/rbac";
import { db } from "@/lib/db";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { isRuleKey, normalizeParams, normalizeTemplateName, ruleAvailable, ruleDef } from "@/lib/automations/rules";
import { automationsReady, ruleSchemaReady, saveRule } from "@/lib/automations/store";

const BACK = "/settings/automations";

/**
 * Guarda el interruptor, la plantilla y los parámetros de UNA regla del establecimiento de la sesión (nunca del navegador).
 * Solo el propietario (permiso automations:manage, que exige además el módulo Automatizaciones y WhatsApp).
 */
export async function saveAutomationRuleAction(form: FormData) {
  const { user, tenantId } = await requirePermission("automations:manage");
  await requireFeature("AUTOMATIONS");
  const key = String(form.get("ruleKey") ?? "");
  if (!isRuleKey(key)) done(BACK, "Regla no válida");
  const def = ruleDef(key);
  const t = await db.tenant.findFirst({ where: { id: tenantId }, select: { modules: true } });
  if (!t || !ruleAvailable(t.modules, def)) done(BACK, "Esta automatización necesita módulos que tu establecimiento no tiene contratados");
  if (!(await automationsReady())) done(BACK, "Falta aplicar la migración 0021 en la base de datos: aún no se pueden guardar automatizaciones");
  if (!(await ruleSchemaReady(def))) done(BACK, "Esta automatización necesita la migración 0022 en la base de datos: aún no se puede guardar");
  const tpl = normalizeTemplateName(form.get("templateName"));
  if (!tpl.ok) done(BACK, tpl.error);
  // Los interruptores sin marcar no viajan en el formulario: se leen explícitamente (la casilla ausente = apagada)
  const input: Record<string, unknown> = {};
  for (const p of def.params) input[p.name] = p.type === "bool" ? form.get(`p_${p.name}`) === "on" : form.get(`p_${p.name}`);
  const params = normalizeParams(key, input);
  if (!params.ok) done(BACK, params.error);
  const enabled = form.get("enabled") === "on";
  await saveRule(tenantId, user.id, key, { enabled, templateName: tpl.name, params: params.params });
  // El teléfono interno es un dato personal: no se copia a la auditoría
  await audit({ tenantId, actorId: user.id, action: "automations.rule.save", entity: "AutomationRule", entityId: key, metadata: { enabled, hasTemplate: Boolean(tpl.name) } });
  revalidatePath(BACK);
  doneOk(BACK, `«${def.label}» ${enabled ? "encendida" : "apagada"} y guardada.`);
}
