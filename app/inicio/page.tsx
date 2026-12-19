import { redirect } from "next/navigation";
import { requireUser } from "@/lib/rbac";
import { homePath } from "@/lib/nav";
import { featureEnabled } from "@/lib/plans/pure";

export const dynamic = "force-dynamic";

/**
 * Punto de entrada tras iniciar sesión (y al abrir la app instalada): lleva a cada persona a SU pantalla de inicio. Un mozo cae directo en
 * «Cafetería y mesas» (`homePath`); el resto, en el Dashboard. No es una pantalla: solo redirige, y el destino sigue autorizando en servidor.
 * El Dashboard (/dashboard) no se redirige: un mozo con permiso de verlo lo abre desde su menú.
 */
export default async function InicioPage() {
  const user = await requireUser();                       // sin sesión → /login (o /billing si el acceso está bloqueado por impago)
  if (user.role === "SUPERADMIN" || !user.tenant) redirect("/superadmin/dashboard");
  if (user.mustChangePassword) redirect("/change-password");
  const t = user.tenant;
  const features = { WHATSAPP: featureEnabled(t, "WHATSAPP"), SUNAT: featureEnabled(t, "SUNAT"), REPORTS: featureEnabled(t, "REPORTS"), AUTOMATIONS: featureEnabled(t, "AUTOMATIONS") };
  redirect(homePath({ role: user.role, modules: t.modules, features, overrides: user.permissionOverrides }));
}
