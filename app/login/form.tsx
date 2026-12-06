"use client";
import { useActionState } from "react";
import { loginAction } from "@/actions/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Correo"><Input name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Contraseña"><Input name="password" type="password" autoComplete="current-password" required /></Field>
      {state?.error && <Alert tone="danger">{state.error}</Alert>}
      <Button disabled={pending} className="h-10">{pending ? "Ingresando…" : "Ingresar"}</Button>
    </form>
  );
}
