"use client";
import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { createClientAction } from "@/actions/superadmin";
import { BUSINESS_TYPES, DEMO_PACKAGES, DEMO_RATES, DEMO_SPACES } from "@/lib/superadmin/pure";
import { explainSet, moduleLabel, type ModuleKey } from "@/lib/plans/modules";
import { TEMPLATES, matchTemplate } from "@/lib/plans/templates";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { InviteResult } from "@/components/superadmin/invite-result";
import { ModulePicker } from "@/components/superadmin/module-picker";

const BT: Record<string, string> = { ludoteca: "Ludoteca", guarderia: "Guardería", ludoteca_guarderia: "Ludoteca + guardería", otro: "Otro" };
export type PlanOpt = { id: string; name: string; priceCents: number; modules: ModuleKey[] };
const STEPS = ["Negocio", "Propietario", "Plan y prueba", "Módulos", "Datos de ejemplo", "Revisar y crear"] as const;
const soles = (c: number) => (c > 0 ? `S/ ${(c / 100).toFixed(2)}` : "gratis");
const addDays = (d: number) => { const t = new Date(Date.now() - 5 * 3600_000 + d * 86_400_000); return t.toISOString().slice(0, 10); };      // fecha de Lima (UTC-5)
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

/**
 * Asistente «Nuevo cliente» en 6 pasos: negocio → propietario → plan, prueba y vencimiento → módulos (plantillas e interruptores con dependencias)
 * → datos de ejemplo (opcional, desactivado) → revisar y crear. Todos los pasos son parte de UN formulario: lo escrito se conserva al ir y volver.
 * Cada paso se valida antes de avanzar; el servidor vuelve a validar todo al crear.
 */
export function ClientForm({ plans }: { plans: PlanOpt[] }) {
  const [s, action, pending] = useActionState(createClientAction, undefined);
  const [step, setStep] = useState(0);
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  // V2-16: plan existente o plan A MEDIDA (si aún no hay planes comerciales, se empieza por el plan a medida en lugar de bloquear el alta)
  const [mode, setMode] = useState<"EXISTING" | "CUSTOM">(plans.length ? "EXISTING" : "CUSTOM");
  const [price, setPrice] = useState("0");
  const [days, setDays] = useState(7);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ k: string; v: string }[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const panes = useRef<(HTMLDivElement | null)[]>([]);
  const plan = mode === "EXISTING" ? plans.find((p) => p.id === planId) : undefined;
  const customCents = Math.round((Number(price.replace(",", ".")) || 0) * 100);
  const paid = mode === "CUSTOM" ? customCents > 0 : (plan?.priceCents ?? 0) > 0;

  if (s?.created) {
    const c = s.created;
    return (
      <div className="space-y-4 rounded-lg border border-border p-4">
        <p className="font-semibold">Cliente creado: {c.tenantName}</p>
        {c.trialEndsAt && <p className="text-sm text-muted-foreground">Prueba hasta el {new Date(c.trialEndsAt).toLocaleDateString("es-PE", { timeZone: "America/Lima" })}; luego se genera el cobro del plan.</p>}
        {c.sample && <p className="text-sm text-muted-foreground" data-testid="sample-result">Datos de ejemplo cargados: {c.sample.rates} tarifas, {c.sample.packages} paquetes de cuponera y {c.sample.spaces} espacios (editables).</p>}
        <InviteResult r={c} />
        <Link href={`/superadmin/tenants/${c.tenantId}`} className="inline-block underline">Ver establecimiento</Link>
      </div>
    );
  }

  const checked = () => [...(form.current?.querySelectorAll<HTMLInputElement>('input[name="modules"]:checked') ?? [])].map((i) => i.value as ModuleKey);
  const val = (n: string) => String(new FormData(form.current!).get(n) ?? "").trim();

  /** Valida el paso actual: campos del navegador y, en «Módulos», dependencias y pertenencia al plan. Devuelve el mensaje si no se puede avanzar. */
  function problem(i: number): string | null {
    const inputs = panes.current[i]?.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select") ?? [];
    for (const el of inputs) if (!el.checkValidity()) { el.reportValidity(); return "Revisa los campos marcados."; }
    if (i === 3) {
      const m = checked();
      if (m.length === 0) return "Elige al menos un módulo.";
      const dep = explainSet(m)[0];
      if (dep) return dep;
      const outside = mode === "CUSTOM" ? [] : m.filter((k) => !plan?.modules.includes(k));
      if (outside.length) return `«${moduleLabel(outside[0]!)}» no está incluido en el plan «${plan?.name}». Desmárcalo o elige otro plan en el paso anterior.`;
    }
    return null;
  }
  function go(to: number) {
    if (to > step) { const p = problem(step); if (p) { setError(p); return; } }
    setError(null);
    if (to === STEPS.length - 1) {
      const m = checked(), tpl = TEMPLATES.find((t) => t.key === matchTemplate(m))?.label ?? "Personalizado";
      setSummary([
        { k: "Negocio", v: `${val("name")} · ${BT[val("businessType")] ?? ""}${val("ruc") ? ` · RUC ${val("ruc")}` : ""}` },
        { k: "Propietario", v: `${val("ownerName")} · ${val("ownerEmail")}` },
        { k: "Plan", v: mode === "CUSTOM" ? `A medida · ${soles(customCents)} cada ${val("customPeriodDays") || 30} días · hasta ${val("customMaxUsers") || 5} usuarios` : `${plan?.name} · ${soles(plan?.priceCents ?? 0)}` },
        { k: "Usuarios", v: "Solo el propietario (sin usuarios de ejemplo). El equipo se agrega después desde «Trabajadores»." },
        { k: "Prueba y vencimiento", v: paid ? `${days} días · vence el ${fmtDate(addDays(days))}` : "Plan gratuito: sin cobro ni vencimiento" },
        { k: "Módulos", v: `${m.map(moduleLabel).join(", ")} (plantilla: ${tpl})` },
        { k: "Datos de ejemplo", v: (form.current!.elements.namedItem("seedSample") as HTMLInputElement).checked ? `Sí: ${m.includes("PLAYGROUND") ? DEMO_RATES.length : 0} tarifas, ${m.includes("PLAYGROUND") ? DEMO_PACKAGES.length : 0} paquetes de cuponera, ${m.includes("RESERVATIONS") ? DEMO_SPACES.length : 0} espacios (solo de los módulos activos)` : "No" },
      ]);
    }
    setStep(to);
  }
  const hide = (i: number) => (step === i ? "space-y-4" : "hidden");

  return (
    <form ref={form} action={action} noValidate onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && step < STEPS.length - 1) { e.preventDefault(); go(step + 1); } }} className="space-y-5">
      <ol aria-label="Pasos" className="flex flex-wrap gap-2 text-sm">
        {STEPS.map((n, i) => (
          <li key={n} aria-current={i === step ? "step" : undefined} className={`rounded-full border px-3 py-1 ${i === step ? "border-primary bg-accent font-medium" : i < step ? "border-border text-foreground" : "border-border text-muted-foreground"}`}>{i + 1}. {n}</li>
        ))}
      </ol>

      <div ref={(el) => { panes.current[0] = el; }} className={hide(0)}>
        <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">Datos del negocio</legend>
          <Field label="Nombre comercial"><Input name="name" required minLength={3} maxLength={80} /></Field>
          <Field label="Tipo de negocio"><Select name="businessType" defaultValue="ludoteca">{BUSINESS_TYPES.map((b) => <option key={b} value={b}>{BT[b]}</option>)}</Select></Field>
          <Field label="Razón social (opcional)"><Input name="legalName" maxLength={120} /></Field>
          <Field label="RUC (opcional)" hint="11 dígitos; se valida el dígito verificador."><Input name="ruc" inputMode="numeric" maxLength={11} /></Field>
          <Field label="Dirección (opcional)" className="sm:col-span-2"><Input name="address" maxLength={200} /></Field>
          <Field label="Teléfono del negocio (opcional)"><Input name="phone" type="tel" maxLength={30} /></Field>
        </fieldset>
      </div>

      <div ref={(el) => { panes.current[1] = el; }} className={hide(1)}>
        <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">Propietario</legend>
          <Field label="Nombre del propietario"><Input name="ownerName" required maxLength={80} /></Field>
          <Field label="Correo del propietario" hint="Aquí llega la invitación de activación."><Input name="ownerEmail" type="email" required /></Field>
          <Field label="Celular (opcional)" hint="Solo para armar el enlace de WhatsApp; no se guarda."><Input name="ownerPhone" type="tel" inputMode="tel" maxLength={30} /></Field>
        </fieldset>
      </div>

      <div ref={(el) => { panes.current[2] = el; }} className={hide(2)}>
        <fieldset className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">Plan, prueba y vencimiento</legend>
          <input type="hidden" name="planMode" value={mode} />
          <div role="radiogroup" aria-label="Tipo de plan" className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
            <label className={`flex items-start gap-3 rounded-lg border p-3 ${mode === "EXISTING" ? "border-primary" : "border-border"} ${plans.length ? "" : "opacity-60"}`}>
              <input type="radio" name="planModeChoice" value="EXISTING" checked={mode === "EXISTING"} disabled={!plans.length} onChange={() => setMode("EXISTING")} className="mt-1 size-5" />
              <span><span className="font-medium">Plan existente</span><span className="block text-sm text-muted-foreground">{plans.length ? `${plans.length} plan(es) comercial(es) disponibles.` : "Aún no hay planes comerciales."}</span></span>
            </label>
            <label className={`flex items-start gap-3 rounded-lg border p-3 ${mode === "CUSTOM" ? "border-primary" : "border-border"}`}>
              <input type="radio" name="planModeChoice" value="CUSTOM" checked={mode === "CUSTOM"} onChange={() => setMode("CUSTOM")} className="mt-1 size-5" />
              <span><span className="font-medium">Plan a medida para este cliente</span><span className="block text-sm text-muted-foreground">Precio, periodo y usuarios propios; sus módulos son los que marques en el paso siguiente.</span></span>
            </label>
          </div>
          {mode === "EXISTING" ? (
            <Field label="Plan" className="sm:col-span-2"><Select name="planId" required value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {soles(p.priceCents)} · {p.modules.length} módulos</option>)}</Select></Field>
          ) : (
            <>
              <Field label="Precio del plan a medida (S/ por periodo)" hint="0 si no se cobra."><Input name="customPrice" inputMode="decimal" required pattern="^\d+([.,]\d{1,2})?$" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
              <Field label="Días del periodo"><Input name="customPeriodDays" type="number" min={1} max={366} defaultValue={30} required /></Field>
              <Field label="Usuarios máximos" hint="Incluye al propietario."><Input name="customMaxUsers" type="number" min={1} max={500} defaultValue={5} required /></Field>
            </>
          )}
          {paid ? (
            <>
              <Field label="Días de prueba" hint="De 1 a 60. Pasado ese plazo se genera el primer cobro."><Input name="trialDays" type="number" min={1} max={60} value={days} onChange={(e) => setDays(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} required /></Field>
              <Field label="La prueba vence el" hint="Se calcula desde hoy; si eliges otra fecha se ajustan los días."><Input type="date" min={addDays(1)} max={addDays(60)} value={addDays(days)} onChange={(e) => { const d = Math.round((new Date(`${e.target.value}T12:00:00Z`).getTime() - new Date(`${addDays(0)}T12:00:00Z`).getTime()) / 86_400_000); if (d >= 1 && d <= 60) setDays(d); }} /></Field>
              <p className="text-sm text-muted-foreground sm:col-span-2">Durante la prueba el cliente usa todos sus módulos sin cobro. Vence el <b data-testid="trial-end">{fmtDate(addDays(days))}</b>.</p>
            </>
          ) : <p className="text-sm text-muted-foreground sm:col-span-2">Plan gratuito: no hay cobro, prueba ni vencimiento.</p>}
        </fieldset>
      </div>

      <div ref={(el) => { panes.current[3] = el; }} className={hide(3)}>
        <fieldset className="space-y-3 rounded-lg border border-border p-4"><legend className="px-1 text-sm font-semibold">Módulos</legend>
          <p className="text-sm text-muted-foreground">{mode === "CUSTOM" ? "Marca los módulos que tendrá este cliente: el plan a medida incluye exactamente esos." : "Parte de los módulos del plan elegido."} Usa una plantilla o ajusta módulo por módulo; las dependencias se validan al avanzar y de nuevo al crear.</p>
          <ModulePicker key={`${mode}-${planId}`} create initial={plan?.modules ?? []} planModules={plan?.modules} />
        </fieldset>
      </div>

      <div ref={(el) => { panes.current[4] = el; }} className={hide(4)}>
        <fieldset className="space-y-2 rounded-lg border border-border p-4"><legend className="px-1 text-sm font-semibold">Datos de ejemplo (opcional)</legend>
          <label className="flex items-start gap-3"><input type="checkbox" name="seedSample" className="mt-1 size-5" />
            <span><span className="font-medium">Cargar datos de ejemplo</span><span className="block text-sm text-muted-foreground">Crea una configuración típica para empezar: {DEMO_RATES.length} tarifas de ludoteca, {DEMO_PACKAGES.length} paquetes de cuponera y {DEMO_SPACES.length} espacios para reservas (solo de los módulos activos). Todo se puede editar después. <b>No</b> se cargan familias, menores ni productos.</span></span></label>
          <p className="text-xs text-muted-foreground">Viene desactivado: si lo dejas así, el cliente empieza con la configuración vacía.</p>
        </fieldset>
      </div>

      <div className={step === 5 ? "space-y-3" : "hidden"}>
        <section aria-label="Resumen" className="rounded-lg border border-border p-4"><h2 className="mb-2 text-sm font-semibold">Revisa antes de crear</h2>
          <dl className="space-y-2 text-sm">{summary.map((r) => <div key={r.k} className="grid gap-1 sm:grid-cols-[11rem_1fr]"><dt className="text-muted-foreground">{r.k}</dt><dd data-testid={`sum-${r.k}`}>{r.v}</dd></div>)}</dl>
          <p className="mt-3 text-xs text-muted-foreground">Al crear, el propietario recibe un enlace para elegir su contraseña (tú nunca la conoces). La cuenta es REAL: empieza sin familias, productos ni usuarios de ejemplo.</p>
        </section>
      </div>

      {(error || s?.error) && <Alert tone="danger">{error ?? s?.error}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" onClick={() => go(step - 1)} disabled={step === 0}>Atrás</Button>
        {/* Claves distintas: si React reutilizara el mismo <button>, al llegar al último paso pasaría de type="button" a "submit" DURANTE el clic y el navegador enviaría el formulario */}
        {step < STEPS.length - 1 ? <Button key="next" type="button" onClick={() => go(step + 1)}>Siguiente</Button> : <Button key="create" type="submit" disabled={pending}>{pending ? "Creando…" : "Crear cliente"}</Button>}
      </div>
    </form>
  );
}
