"use client";
import { useActionState, useState } from "react";
import { removeWorkerAction, resetWorkerPasswordAction, updateWorkerAction } from "@/actions/workers";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

const msg = (s?: { error?: string; ok?: string }) => (
  <>
    {s?.error && <p role="alert" className="text-sm text-danger-fg sm:col-span-2" data-testid="worker-error">{s.error}</p>}
    {s?.ok && <p role="status" className="text-sm text-success-fg sm:col-span-2" data-testid="worker-ok">{s.ok}</p>}
  </>
);

export function EditWorkerForm({ id, name, email }: { id: string; name: string; email: string }) {
  const [s, action, pending] = useActionState(updateWorkerAction, undefined);
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2" data-testid="edit-worker">
      <input type="hidden" name="id" value={id} />
      <Field label="Nombre"><Input name="name" defaultValue={name} required className="h-11" /></Field>
      <Field label="Correo (con el que inicia sesión)"><Input name="email" type="email" defaultValue={email} required className="h-11" /></Field>
      <p className="text-xs text-muted-foreground sm:col-span-2">Si cambias el correo, se cierran sus sesiones abiertas. El correo no puede estar en uso por otra cuenta.</p>
      <div><Button disabled={pending} className="h-11">Guardar cambios</Button></div>
      {msg(s)}
    </form>
  );
}

export function ResetPasswordForm({ id }: { id: string }) {
  const [s, action, pending] = useActionState(resetWorkerPasswordAction, undefined);
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2" data-testid="reset-password">
      <input type="hidden" name="id" value={id} />
      <Field label="Contraseña nueva (opcional)"><Input name="password" type="text" autoComplete="off" placeholder="Vacío = generar una temporal segura" minLength={10} className="h-11" /></Field>
      <p className="text-xs text-muted-foreground sm:self-end">Mínimo 10 caracteres. Se cierran todas sus sesiones y deberá cambiarla al entrar.</p>
      <div><Button disabled={pending} className="h-11">Restablecer contraseña</Button></div>
      {msg(s)}
      {s?.tempPassword && (
        <p className="rounded-md bg-warning/10 p-3 text-sm sm:col-span-2" data-testid="temp-password">
          Contraseña temporal de {s.email}: <code className="font-bold">{s.tempPassword}</code><br />Se muestra una sola vez.
        </p>
      )}
    </form>
  );
}

export function RemoveWorkerForm({ id, name, willDelete, hasOpenShift }: { id: string; name: string; willDelete: boolean; hasOpenShift: boolean }) {
  const [s, action, pending] = useActionState(removeWorkerAction, undefined);
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant="outline" className="h-11 border-danger text-danger-fg" onClick={() => setOpen(true)} data-testid="remove-open">Eliminar cuenta…</Button>;
  return (
    <form action={action} className="space-y-3 rounded-lg border border-danger/50 bg-danger/5 p-4" data-testid="remove-worker">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm font-medium">¿Eliminar la cuenta de {name}?</p>
      <p className="text-sm text-muted-foreground" data-testid="remove-effect">
        {hasOpenShift ? "Tiene un turno de caja abierto: ciérralo antes de eliminar la cuenta."
          : willDelete ? "No tiene ventas, turnos ni registros vinculados: la cuenta se borra definitivamente y su correo queda libre."
          : "Tiene historial (auditoría, caja o tickets): la cuenta se da de BAJA. Pierde el acceso, se cierran sus sesiones y su correo queda libre, pero su nombre se conserva en los registros pasados."}
      </p>
      <Field label={`Escribe ELIMINAR para confirmar`}><Input name="confirm" autoComplete="off" className="h-11 max-w-xs" /></Field>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || hasOpenShift} className="h-11 bg-danger text-white" data-testid="remove-confirm">Eliminar definitivamente</Button>
        <Button type="button" variant="outline" className="h-11" onClick={() => setOpen(false)}>Cancelar</Button>
      </div>
      {s?.error && <p role="alert" className="text-sm text-danger-fg" data-testid="worker-error">{s.error}</p>}
    </form>
  );
}
