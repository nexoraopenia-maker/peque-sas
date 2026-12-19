import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { previewRemoval } from "@/lib/workers/service";
import { isRetiredEmail } from "@/lib/workers/pure";
import { EditWorkerForm, RemoveWorkerForm, ResetPasswordForm } from "./forms";

export const dynamic = "force-dynamic";
const ROLE = { OWNER: "Propietario", ADMIN: "Administrador", RECEPTION: "Recepción", TEACHER: "Profesora", SUPERADMIN: "SuperAdmin" } as const;

export default async function WorkerPage({ params }: { params: Promise<{ id: string }> }) {
  const { user: me, tenantId } = await requirePermission("users:manage");
  const { id } = await params;
  const w = await db.user.findFirst({ where: { id, tenantId }, select: { id: true, name: true, email: true, role: true, isActive: true } });
  if (!w) notFound();                                                            // otro establecimiento o inexistente: mismo 404
  const retired = isRetiredEmail(w.email);
  const manageable = w.id !== me.id && w.role !== "OWNER" && !retired;
  const prev = manageable ? await previewRemoval(tenantId, w.id) : null;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{w.name}</h1>
        <Link href="/settings/users" className="text-sm underline">← Trabajadores</Link>
      </div>
      <p className="text-sm text-muted-foreground">{ROLE[w.role]} · {retired ? "Cuenta dada de baja (conserva su historial)" : w.isActive ? "Activo" : "Inactivo"}</p>
      {!manageable ? (
        <p className="rounded-md border border-border p-4 text-sm" data-testid="not-manageable">
          {retired ? "Esta cuenta fue dada de baja: ya no tiene acceso y su correo está libre." : w.id === me.id ? "Esta es tu propia cuenta: tu contraseña la cambias desde tu perfil, y no puedes eliminarte." : "La cuenta del propietario no se edita ni se elimina desde aquí."}
        </p>
      ) : (
        <>
          <section className="space-y-2"><h2 className="font-semibold">Datos y correo</h2><EditWorkerForm id={w.id} name={w.name} email={w.email} /></section>
          <section className="space-y-2"><h2 className="font-semibold">Contraseña</h2><ResetPasswordForm id={w.id} /></section>
          <section className="space-y-2"><h2 className="font-semibold text-danger-fg">Eliminar cuenta</h2>
            <p className="text-sm text-muted-foreground">Para un cambio de personal. Si solo quieres suspender el acceso un tiempo, usa «Desactivar» en la lista.</p>
            <RemoveWorkerForm id={w.id} name={w.name} willDelete={prev?.willDelete ?? false} hasOpenShift={prev?.hasOpenShift ?? false} />
          </section>
        </>
      )}
    </div>
  );
}
