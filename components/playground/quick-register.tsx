"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { UserCheck, UserPlus } from "lucide-react";
import { findGuardianAction, quickRegisterChildAction, type ChildHit } from "@/actions/playground";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

type Found = { id: string; fullName: string; children: string[] };
const RELATIONS = ["Madre", "Padre", "Abuela", "Abuelo", "Tía", "Tío", "Hermana", "Hermano", "Otro"];

/**
 * Alta rápida en el ingreso: menor + apoderado (+ autorizado para recoger) sin salir de recepción. Si el DNI o el teléfono ya pertenecen a un apoderado,
 * lo avisa y lo reutiliza (no se duplica la familia). Al terminar devuelve al menor ya elegido para registrar su ingreso.
 */
export function QuickRegister({ guardian, initialName, onDone, onCancel }: { guardian?: { id: string; name: string } | null; initialName?: string; onDone: (child: ChildHit, message: string) => void; onCancel: () => void }) {
  const [state, action, pending] = useActionState(quickRegisterChildAction, undefined);
  const [chosen, setChosen] = useState<{ id: string; name: string } | null>(guardian ?? null);
  const [found, setFound] = useState<Found | null>(null);
  const [dni, setDni] = useState(""), [phone, setPhone] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => { if (state?.child) onDone(state.child, state.message ?? "Registrado"); }, [state, onDone]);

  const lookup = async () => {
    if (chosen || (dni.replace(/\D/g, "").length !== 8 && phone.replace(/\D/g, "").length < 9)) { setFound(null); return; }
    const mine = ++seq.current;
    const g = await findGuardianAction({ dni, phone }).catch(() => null);
    if (mine === seq.current) setFound(g);
  };

  return (
    <form action={action} className="space-y-4 rounded-xl border border-primary/40 bg-card p-4 shadow-sm" data-testid="quick-register">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><UserPlus className="size-5" aria-hidden />Nuevo cliente</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Volver a buscar</Button>
      </div>

      <fieldset className="grid gap-3 sm:grid-cols-3"><legend className="mb-1 text-sm font-semibold text-muted-foreground">Menor</legend>
        <Field label="Nombre completo del menor" className="sm:col-span-2"><Input ref={first} name="childName" required maxLength={120} defaultValue={initialName ?? ""} autoComplete="off" /></Field>
        <Field label="Fecha de nacimiento (opcional)"><Input name="childBirthDate" type="date" /></Field>
        <Field label="Alergias o alertas médicas (opcional)" className="sm:col-span-3"><Input name="allergies" maxLength={500} placeholder="ej. Alergia al maní" /></Field>
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-3"><legend className="mb-1 text-sm font-semibold text-muted-foreground">Apoderado</legend>
        {chosen ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 p-3 sm:col-span-3" data-testid="quick-guardian-chosen">
            <input type="hidden" name="guardianId" value={chosen.id} />
            <span className="flex items-center gap-2 text-sm"><UserCheck className="size-4 text-success-fg" aria-hidden /><span><b>{chosen.name}</b> · ya registrado (no se duplica)</span></span>
            {!guardian && <Button type="button" size="sm" variant="ghost" onClick={() => setChosen(null)}>Cambiar</Button>}
          </div>
        ) : (
          <>
            <Field label="Nombre del apoderado" className="sm:col-span-3"><Input name="guardianName" maxLength={120} autoComplete="off" /></Field>
            <Field label="Teléfono" hint="Para encontrarlo en la próxima visita"><Input name="guardianPhone" inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} onBlur={lookup} /></Field>
            <Field label="DNI (opcional)"><Input name="guardianDni" inputMode="numeric" maxLength={12} value={dni} onChange={(e) => setDni(e.target.value)} onBlur={lookup} /></Field>
            <Field label="Parentesco"><Select name="relationship" defaultValue="Madre">{RELATIONS.map((r) => <option key={r} value={r}>{r}</option>)}</Select></Field>
            {found && (
              <Alert tone="info" className="sm:col-span-3" data-testid="quick-guardian-found">
                <p><b>{found.fullName}</b> ya está registrado{found.children.length ? ` (menores: ${found.children.join(", ")})` : ""}.</p>
                <Button type="button" size="sm" className="mt-2" onClick={() => { setChosen({ id: found.id, name: found.fullName }); setFound(null); }}>Usar este apoderado</Button>
              </Alert>
            )}
          </>
        )}
      </fieldset>

      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-semibold">Otra persona autorizada para recoger (opcional)</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Nombre de quien recoge"><Input name="pickupName" maxLength={120} /></Field>
          <Field label="DNI de quien recoge"><Input name="pickupDni" inputMode="numeric" maxLength={12} /></Field>
          <Field label="Teléfono de quien recoge"><Input name="pickupPhone" inputMode="tel" maxLength={20} /></Field>
        </div>
      </details>

      <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" required className="mt-0.5 size-4" /> <span>El apoderado autoriza registrar estos datos para la atención del menor en el local (Ley 29733).</span></label>
      {state?.error && <Alert tone="danger" data-testid="quick-register-error">{state.error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={pending} data-testid="quick-register-submit">{pending ? "Registrando…" : "Registrar y continuar al ingreso"}</Button>
        <Button type="button" variant="outline" size="lg" onClick={onCancel}>Cancelar</Button>
      </div>
    </form>
  );
}
