"use client";
import Link from "next/link";
import { useActionState } from "react";
import { createClientAction } from "@/actions/superadmin";
import { BUSINESS_TYPES, MODULE_KEYS, MODULE_LABEL } from "@/lib/superadmin/pure";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { InviteResult } from "@/components/superadmin/invite-result";

const BT: Record<string, string> = { ludoteca: "Ludoteca", guarderia: "Guardería", ludoteca_guarderia: "Ludoteca + guardería", otro: "Otro" };
type PlanOpt = { id: string; name: string; priceCents: number; modules: string[] };

export function ClientForm({ plans }: { plans: PlanOpt[] }) {
  const [s, action, pending] = useActionState(createClientAction, undefined);
  if (s?.created) {
    const c = s.created;
    return (
      <div className="space-y-4 rounded-lg border border-border p-4">
        <p className="font-semibold">Cliente creado: {c.tenantName}</p>
        {c.trialEndsAt && <p className="text-sm text-muted-foreground">Prueba hasta el {new Date(c.trialEndsAt).toLocaleDateString("es-PE", { timeZone: "America/Lima" })}; luego se genera el cobro del plan.</p>}
        <InviteResult r={c} />
        <Link href={`/superadmin/tenants/${c.tenantId}`} className="inline-block underline">Ver establecimiento</Link>
      </div>
    );
  }
  if (plans.length === 0) return <EmptyState title="Aún no hay planes comerciales" description="Crea un plan (precio, módulos y límites) en el panel antes de dar de alta clientes." action={<Link href="/superadmin/dashboard" className="underline">Ir al panel</Link>} />;
  return (
    <form action={action} className="space-y-6">
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">1. Datos del negocio</legend>
        <Field label="Nombre comercial"><Input name="name" required minLength={3} maxLength={80} /></Field>
        <Field label="Tipo de negocio"><Select name="businessType" defaultValue="ludoteca">{BUSINESS_TYPES.map((b) => <option key={b} value={b}>{BT[b]}</option>)}</Select></Field>
        <Field label="Razón social (opcional)"><Input name="legalName" maxLength={120} /></Field>
        <Field label="RUC (opcional)" hint="11 dígitos; se valida el dígito verificador."><Input name="ruc" inputMode="numeric" maxLength={11} /></Field>
        <Field label="Dirección (opcional)" className="sm:col-span-2"><Input name="address" maxLength={200} /></Field>
        <Field label="Teléfono del negocio (opcional)"><Input name="phone" type="tel" maxLength={30} /></Field>
      </fieldset>
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">2. Propietario</legend>
        <Field label="Nombre"><Input name="ownerName" required maxLength={80} /></Field>
        <Field label="Correo" hint="Aquí llega la invitación."><Input name="ownerEmail" type="email" required /></Field>
        <Field label="Celular (opcional)" hint="Solo para armar el enlace de WhatsApp; no se guarda."><Input name="ownerPhone" type="tel" inputMode="tel" maxLength={30} /></Field>
      </fieldset>
      <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">3. Plan y módulos</legend>
        <Field label="Plan"><Select name="planId" required defaultValue={plans[0]!.id}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.priceCents > 0 ? `S/ ${(p.priceCents / 100).toFixed(2)}` : "gratis"} · {p.modules.map((m) => MODULE_LABEL[m as keyof typeof MODULE_LABEL] ?? m).join(", ") || "sin módulos"}</option>)}</Select></Field>
        <Field label="Días de prueba" hint="Solo aplica a planes de pago."><Input name="trialDays" type="number" min={1} max={60} defaultValue={7} /></Field>
        <div className="space-y-1.5 sm:col-span-2">
          <p className="text-sm font-medium">Módulos</p>
          <div className="flex flex-wrap gap-4 text-sm">{MODULE_KEYS.map((k) => <label key={k} className="flex items-center gap-2"><input type="checkbox" name="modules" value={k} /> {MODULE_LABEL[k]}</label>)}</div>
          <p className="text-xs text-muted-foreground">Si no marcas ninguno se activan todos los del plan. No se pueden activar módulos que el plan no incluye.</p>
        </div>
      </fieldset>
      {s?.error && <Alert tone="danger">{s.error}</Alert>}
      <Button disabled={pending} className="h-10">{pending ? "Creando…" : "Crear cliente"}</Button>
    </form>
  );
}
