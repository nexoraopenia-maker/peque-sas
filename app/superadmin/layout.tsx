import Link from "next/link";
import { requireSuperAdmin } from "@/lib/rbac";
import { logoutAction } from "@/actions/auth";
import { IdleLogout } from "@/components/dashboard/idle-logout";
import { idleMinutes } from "@/lib/auth/idle";
import { schemaStatus } from "@/lib/db/schema";
import { Alert } from "@/components/ui/alert";

export const dynamic = "force-dynamic";

// Contexto administrativo global, separado del panel de los establecimientos. Sin datos de menores ni de familias.
export default async function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSuperAdmin();
  // Si la base de datos va por detrás del código (se desplegó antes de migrar), se avisa AQUÍ en lugar de fallar en pantallas sueltas
  const schema = await schemaStatus().catch(() => null);
  return (
    <div className="min-h-screen">
      <IdleLogout minutes={idleMinutes(user.role)} />
      <header className="flex flex-wrap items-center gap-4 border-b border-border px-4 py-3 text-sm">
        <b>PequesSaaS · SuperAdmin</b>
        <Link href="/superadmin/dashboard" className="underline">Panel</Link>
        <Link href="/superadmin/clients" className="underline">Clientes</Link>
        <Link href="/superadmin/clients/new" className="underline">Nuevo cliente (real)</Link>
        <Link href="/superadmin/demos/new" className="underline">Nueva demo</Link>
        <span className="ml-auto text-muted-foreground">{user.name}</span>
        <form action={logoutAction}><button className="underline">Cerrar sesión</button></form>
      </header>
      {schema && !schema.ok && (
        <Alert tone="warning" className="mx-4 mt-4 md:mx-8" data-testid="schema-warning">
          <b>La base de datos va por detrás del código.</b> Faltan las migraciones: {schema.pending.join(", ")}. Mientras tanto, lo nuevo que depende de ellas (sesiones de soporte, ampliar tiempo, módulos por cliente) queda limitado, y los clientes actuales conservan lo que ya usaban. Aplícalas con <code>node --env-file=&lt;archivo-de-esa-base&gt; scripts/db-migrate.mjs</code>.
        </Alert>
      )}
      <main className="p-4 md:p-8">{children}</main>
    </div>
  );
}
