import { tenantHasModule } from "./modules";

// Lógica pura de límites y funciones por plan (sin BD) para poder probarla.
export type Feature = "WHATSAPP" | "SUNAT" | "REPORTS" | "AUTOMATIONS";
export const FEATURE_LABEL: Record<Feature, string> = { WHATSAPP: "WhatsApp", SUNAT: "Facturación electrónica SUNAT", REPORTS: "Reportes financieros", AUTOMATIONS: "Automatizaciones (chatbot y avisos)" };

export type PlanView = { reportsEnabled: boolean; automationsEnabled: boolean };
/**
 * Acceso a una función: ahora TODAS son módulos del establecimiento (`tenant.modules`). Las banderas del plan (`reportsEnabled`,
 * `automationsEnabled`) solo sirven de valor inicial al crear planes; ya no deciden el acceso. Automatizaciones además exige WhatsApp.
 * (`plan` se conserva en la firma por compatibilidad con los llamadores existentes.)
 */
export function featureEnabled(tenant: { modules: unknown; plan?: PlanView }, f: Feature): boolean {
  switch (f) {
    case "WHATSAPP": return tenantHasModule(tenant.modules, "WHATSAPP");
    case "SUNAT": return tenantHasModule(tenant.modules, "SUNAT");
    case "REPORTS": return tenantHasModule(tenant.modules, "REPORTS");
    case "AUTOMATIONS": return tenantHasModule(tenant.modules, "AUTOMATIONS") && tenantHasModule(tenant.modules, "WHATSAPP");
  }
}
export const featureMessage = (f: Feature) => `${FEATURE_LABEL[f]} no está activo para tu establecimiento. Pídelo al equipo de PequesSaaS.`;
export const userLimitMessage = (max: number) => `Alcanzaste el límite de ${max} usuarios activos de tu plan. Desactiva a alguien o cambia de plan.`;
export const pctUsed = (used: number, limit: number) => (limit <= 0 ? (used > 0 ? 100 : 0) : Math.min(100, Math.round((used / limit) * 100)));
