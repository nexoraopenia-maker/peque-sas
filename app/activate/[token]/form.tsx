"use client";
import { useActionState } from "react";
import { activateAccountAction } from "@/actions/activate";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function ActivateForm({ token }: { token: string }) {
  const [s, action, pending] = useActionState(activateAccountAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Field label="Contraseña" hint="Mínimo 12 caracteres."><Input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={100} /></Field>
      <Field label="Repite la contraseña"><Input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={100} /></Field>
      {s?.error && <Alert tone="danger">{s.error}</Alert>}
      <Button disabled={pending} className="h-10">{pending ? "Activando…" : "Activar y entrar"}</Button>
    </form>
  );
}
