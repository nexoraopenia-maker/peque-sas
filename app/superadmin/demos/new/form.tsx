"use client";
import Link from "next/link";
import { useActionState } from "react";
import { createDemoAction } from "@/actions/superadmin";
import { BUSINESS_TYPES } from "@/lib/superadmin/pure";
import { ModulePicker } from "@/components/superadmin/module-picker";
import { templateModules } from "@/lib/plans/templates";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const BT: Record<string, string> = { ludoteca: "Ludoteca", guarderia: "Guardería", ludoteca_guarderia: "Ludoteca + guardería", otro: "Otro" };

export function DemoForm({ defaultExpiry }: { defaultExpiry: string }) {
  const [s, action, pending] = useActionState(createDemoAction, undefined);
  const label = "block text-sm";
  if (s?.created) {
    const c = s.created;
    return (
      <div className="space-y-3 rounded-lg border border-border p-4 text-sm">
        <p className="font-semibold">Demo creada (vence el {c.expiresAt}). {Object.entries(c.counts).map(([k, v]) => `${v} ${k}`).join(" · ")}</p>
        <div className="rounded-md bg-warning/10 p-3">
          <p className="mb-2 font-semibold">Credenciales (se muestran UNA sola vez; cada usuario debe cambiarla en su primer ingreso):</p>
          {c.credentials.map((x) => <p key={x.email}>{x.role} · {x.name} · {x.email} · <code className="font-bold">{x.password}</code></p>)}
        </div>
        <Link href={`/superadmin/tenants/${c.tenantId}`} className="underline">Ver establecimiento</Link>
      </div>
    );
  }
  return (
    <form action={action} className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2">
      <label className={label}>Nombre comercial<Input name="name" required minLength={3} maxLength={80} /></label>
      <label className={label}>Tipo de negocio
        <select name="businessType" className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">{BUSINESS_TYPES.map((b) => <option key={b} value={b}>{BT[b]}</option>)}</select></label>
      <label className={label}>Correo empresarial del administrador<Input name="adminEmail" type="email" required /></label>
      <label className={label}>Nombre del administrador<Input name="adminName" required maxLength={80} /></label>
      <label className={label}>Contraseña temporal (vacío = generar una segura)<Input name="password" type="text" autoComplete="off" minLength={12} maxLength={100} /></label>
      <label className={label}>Vence (máx. 90 días)<Input name="expiresAt" type="date" required defaultValue={defaultExpiry} /></label>
      <fieldset className="sm:col-span-2"><legend className="mb-2 text-sm font-medium">Módulos habilitados</legend><ModulePicker initial={templateModules("LUDOTECA_GUARDERIA") ?? []} /></fieldset>
      <label className={label}>Usuarios máx. (3–20)<Input name="maxUsers" type="number" min={3} max={20} defaultValue={5} /></label>
      <fieldset className="sm:col-span-2 rounded-lg border border-border p-3" data-testid="demo-extra-users"><legend className="px-1 text-sm font-medium">Usuarios extra de la demo (opcional)</legend>
        <p className="mb-2 text-xs text-muted-foreground">Siempre se crea el administrador. Marca solo los usuarios de ejemplo que quieras mostrar; por defecto no se crea ninguno.</p>
        <div className="flex flex-wrap gap-4">
          {[["RECEPTION", "Recepción"], ["TEACHER", "Docente"], ["ADMIN", "Administración"]].map(([v, l]) => <label key={v} className="flex items-center gap-2 text-sm"><input type="checkbox" name="extraRoles" value={v} /> {l}</label>)}
        </div>
      </fieldset>
      <label className={label}>Almacenamiento (MB)<Input name="storageMb" type="number" min={50} max={5000} defaultValue={200} /></label>
      <label className={label}>Respuestas del bot / mes<Input name="botMonthlyReplies" type="number" min={0} max={5000} defaultValue={300} /></label>
      {s?.error && <p role="alert" className="text-sm text-danger-fg sm:col-span-2">{s.error}</p>}
      <Button disabled={pending} className="sm:col-span-2 sm:w-fit">{pending ? "Creando…" : "Crear demo"}</Button>
    </form>
  );
}
