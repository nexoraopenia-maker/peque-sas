import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { userPermissionState, USER_PERMISSIONS_HINT } from "@/lib/rbac/user-permissions";
import { NEVER_GRANTABLE, ROLE_PERMISSIONS, OVERRIDE_EXEMPT_ROLES, PERMISSION_MODULE } from "@/lib/rbac/permissions";
import { PERMISSION_GROUPS, PERMISSION_LABEL } from "@/lib/rbac/labels";
import { tenantHasModule } from "@/lib/plans/modules";
import { PermissionsForm } from "./form";

export const dynamic = "force-dynamic";
const ROLE = { OWNER: "Propietario", ADMIN: "Administrador", RECEPTION: "Recepción", TEACHER: "Profesora" } as const;

export default async function UserPermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { user: me, tenantId } = await requirePermission("users:manage");
  const { id } = await params;
  const st = await userPermissionState(tenantId, id);
  if (!st) notFound();                                                    // otro establecimiento o inexistente: mismo 404
  const { user, overrides } = st;
  const exempt = OVERRIDE_EXEMPT_ROLES.includes(user.role);
  const modules = me.tenant?.modules;
  const effectOf = new Map(overrides.map((o) => [o.permission, o.effect]));
  const groups = PERMISSION_GROUPS.map((g) => ({
    key: g.key, label: g.label,
    // solo se muestran los permisos de módulos que el establecimiento tiene contratados
    rows: g.permissions.filter((p) => !PERMISSION_MODULE[p] || tenantHasModule(modules, PERMISSION_MODULE[p]!)).map((p) => ({
      permission: p, label: PERMISSION_LABEL[p], byRole: ROLE_PERMISSIONS[user.role].has(p), effect: effectOf.get(p) ?? ("DEFAULT" as const), locked: NEVER_GRANTABLE.includes(p) && !ROLE_PERMISSIONS[user.role].has(p),
    })),
  })).filter((g) => g.rows.length > 0);
  return (
    <div className="space-y-4">
      <p className="text-sm"><Link href="/settings/users" className="underline">← Trabajadores</Link></p>
      <h1 className="text-2xl font-bold">Permisos de {user.name}</h1>
      <p className="text-sm text-muted-foreground">{user.email} · Rol: {ROLE[user.role as keyof typeof ROLE] ?? user.role}. Aquí puedes <b>permitir</b> algo extra o <b>quitar</b> algo a esta persona sin cambiar su rol. Cada cambio queda registrado con el valor anterior y el nuevo.</p>
      {!st.ready && <p role="alert" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">{USER_PERMISSIONS_HINT}.</p>}
      {exempt ? <p className="rounded-md border border-border p-3 text-sm">El propietario conserva todos sus permisos; no admite excepciones.</p> : st.ready && <PermissionsForm userId={user.id} groups={groups} />}
    </div>
  );
}
