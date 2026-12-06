"use client";
import { useActionState } from "react";
import { createFamilyAction } from "@/actions/families";
import { addAuthorizedPickupAction } from "@/actions/pickups";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export function FamilyForm() {
  const [s, action, pending] = useActionState(createFamilyAction, undefined);
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
      <Field label="Apoderado"><Input name="guardianName" placeholder="nombre completo" required /></Field>
      <Field label="DNI"><Input name="guardianDni" /></Field>
      <Field label="Teléfono"><Input name="guardianPhone" /></Field>
      <Field label="Correo"><Input name="guardianEmail" type="email" /></Field>
      <Field label="Menor"><Input name="childName" placeholder="nombre completo" required /></Field>
      <Field label="Fecha de nacimiento"><Input name="childBirthDate" type="date" /></Field>
      <Field label="Parentesco"><Input name="relationship" /></Field>
      <Field label="Alergias"><Input name="allergies" /></Field>
      <Field label="Alertas médicas"><Input name="medicalAlerts" className="sm:col-span-2" /></Field>
      {s?.error && <p role="alert" className="text-sm text-danger-fg sm:col-span-2">{s.error}</p>}
      {s?.ok && <p className="text-sm text-success-fg sm:col-span-2">Familia registrada</p>}
      <Button disabled={pending} className="sm:col-span-2">{pending ? "Guardando…" : "Registrar familia"}</Button>
    </form>
  );
}

export function PickupForm({ childId }: { childId: string }) {
  const [s, action, pending] = useActionState(addAuthorizedPickupAction, undefined);
  return (
    <form action={action} className="mt-1 flex flex-wrap items-center gap-2">
      <input type="hidden" name="childId" value={childId} />
      <Field label="Autorizar a recoger (nombre)"><Input name="fullName" required className="h-8 w-48" /></Field>
      <Field label="DNI"><Input name="dni" className="h-8 w-24" /></Field>
      <Field label="Parentesco"><Input name="relationship" className="h-8 w-28" /></Field>
      <Button size="sm" variant="outline" disabled={pending}>Autorizar</Button>
      {s?.error && <span role="alert" className="text-xs text-danger-fg">{s.error}</span>}
    </form>
  );
}
