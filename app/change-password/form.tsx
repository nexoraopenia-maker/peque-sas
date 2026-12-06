"use client";
import { useActionState } from "react";
import { changePasswordAction } from "@/actions/password";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export function ChangePasswordForm() {
  const [s, action, pending] = useActionState(changePasswordAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-3">
      <Field label="Contraseña actual"><Input name="current" type="password" autoComplete="current-password" required /></Field>
      <Field label="Nueva contraseña"><Input name="next" type="password" placeholder="mín. 10" autoComplete="new-password" required minLength={10} /></Field>
      <Field label="Confirmar contraseña"><Input name="confirm" type="password" autoComplete="new-password" required /></Field>
      <div aria-live="polite">{s?.error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger-fg">{s.error}</p>}</div>
      <Button disabled={pending}>{pending ? "Guardando…" : "Guardar"}</Button>
    </form>
  );
}
