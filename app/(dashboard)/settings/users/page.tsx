import Link from "next/link";
import { requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { setWorkerActiveAction } from "@/actions/workers";
import { WorkerForm } from "./form";
import { OkBanner } from "@/components/dashboard/banner";
import { isRetiredEmail } from "@/lib/workers/pure";

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ ok?: string }> }) {
  const { ok } = await searchParams;
  const { user, tenantId } = await requirePermission("users:manage");
  const users = await db.user.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Trabajadores</h1>
      <OkBanner message={ok} />
      <WorkerForm />
      <ul className="divide-y divide-border rounded-lg border border-border">
        {users.map((u) => (
          <li key={u.id} className="flex items-center justify-between p-4">
            <div>
              <p className="font-medium">{u.name} {isRetiredEmail(u.email) ? <span className="text-xs text-muted-foreground">(dado de baja)</span> : !u.isActive && <span className="text-xs text-danger-fg">(inactivo)</span>}</p>
              <p className="text-sm text-muted-foreground">{isRetiredEmail(u.email) ? `Sin acceso · ${u.role}` : `${u.email} · ${u.role}`}</p>
            </div>
            {u.id !== user.id && u.role !== "OWNER" && !isRetiredEmail(u.email) && (
              <div className="flex items-center gap-4">
              <Link href={`/settings/users/${u.id}`} className="inline-flex min-h-11 items-center text-sm underline" data-testid="worker-edit">Editar</Link>
              <Link href={`/settings/users/${u.id}/permissions`} className="inline-flex min-h-11 items-center text-sm underline">Permisos</Link>
              <form action={setWorkerActiveAction}>
                <input type="hidden" name="id" value={u.id} />
                <input type="hidden" name="active" value={String(!u.isActive)} />
                <button className="min-h-11 text-sm underline">{u.isActive ? "Desactivar" : "Reactivar"}</button>
              </form>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
