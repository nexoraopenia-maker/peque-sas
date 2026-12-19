import { MODULE_KEYS, type ModuleKey } from "@/lib/plans/modules";

/** Diferencias legibles entre un plan y su versión editada (lógica pura: la usan la vista previa del SuperAdmin y las pruebas). */
export type PlanFields = { name: string; priceCents: number; billingPeriodDays: number; maxUsers: number; storageMb: number; botMonthlyReplies: number; modules: readonly ModuleKey[] };
const LABEL: Record<Exclude<keyof PlanFields, "modules">, string> = {
  name: "Nombre", priceCents: "Precio", billingPeriodDays: "Días del periodo", maxUsers: "Usuarios máx.", storageMb: "Almacenamiento (MB)", botMonthlyReplies: "Respuestas del bot / mes",
};
const show = (k: keyof typeof LABEL, v: string | number) => (k === "priceCents" ? (Number(v) > 0 ? `S/ ${(Number(v) / 100).toFixed(2)}` : "gratis") : String(v));

export function diffPlan(before: PlanFields, after: PlanFields) {
  const fields = (Object.keys(LABEL) as (keyof typeof LABEL)[]).filter((k) => before[k] !== after[k]).map((k) => ({ field: k, label: LABEL[k], before: show(k, before[k]), after: show(k, after[k]) }));
  const b = new Set(before.modules), a = new Set(after.modules);
  return {
    fields,
    modulesAdded: MODULE_KEYS.filter((k) => a.has(k) && !b.has(k)),
    modulesRemoved: MODULE_KEYS.filter((k) => b.has(k) && !a.has(k)),
    priceChanged: before.priceCents !== after.priceCents,
    get empty() { return this.fields.length === 0 && this.modulesAdded.length === 0 && this.modulesRemoved.length === 0; },
  };
}
