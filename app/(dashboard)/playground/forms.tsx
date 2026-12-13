"use client";
import { useActionState } from "react";
import { createIncidentAction, createRateAction } from "@/actions/playground";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

const sel = "h-9 rounded-md border border-input bg-background px-3 text-sm";

export function RateForm() {
  const [s, action, pending] = useActionState(createRateAction, undefined);
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-5">
      <Field label="Nombre"><Input name="name" placeholder="ej. 1 hora" required /></Field>
      <Field label="Minutos"><Input name="minutes" type="number" min="5" required /></Field>
      <Field label="Precio S/"><Input name="priceCents" type="number" step="0.01" min="0" required /></Field>
      <Field label="S/ por minuto extra"><Input name="extraMinuteCents" type="number" step="0.01" min="0" defaultValue="0" required /></Field>
      <Button disabled={pending}>Crear tarifa</Button>
      {s?.error && <p role="alert" className="text-sm text-danger-fg sm:col-span-5">{s.error}</p>}
    </form>
  );
}

export function IncidentForm({ childId, sessionId }: { childId: string; sessionId?: string }) {
  const [s, action, pending] = useActionState(createIncidentAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="childId" value={childId} />
      {sessionId && <input type="hidden" name="sessionId" value={sessionId} />}
      <Field label="Tipo"><select name="type" className={sel + " h-8"}>
        <option value="FALL">Caída</option><option value="ALLERGY">Alergia</option><option value="BEHAVIOR">Conducta</option>
        <option value="HEALTH">Salud</option><option value="OTHER">Otro</option>
      </select></Field>
      <Field label="Gravedad"><select name="severity" defaultValue="LOW" className={sel + " h-8"}><option value="LOW">Leve</option><option value="MEDIUM">Media</option><option value="HIGH">Grave</option></select></Field>
      <Field label="Incidencia"><Input name="description" required className="h-8 w-48" /></Field>
      <Button size="sm" variant="outline" disabled={pending}>Registrar</Button>
      {s?.ok && <span className="text-xs text-success-fg">Registrada</span>}
      {s?.error && <span role="alert" className="text-xs text-danger-fg">{s.error}</span>}
    </form>
  );
}
