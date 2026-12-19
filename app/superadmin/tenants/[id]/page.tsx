import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/rbac";
import { getTenantDetail, listPlans } from "@/lib/superadmin/service";
import { getModuleHistory } from "@/lib/superadmin/modules";
import { listSupportSessions } from "@/lib/superadmin/support";
import { SupportSection } from "./support-section";
import { ConvertDemoForm } from "./convert-form";
import { previewDemoConversion } from "@/lib/superadmin/convert";
import { moduleSet, moduleLabel, sortModules } from "@/lib/plans/modules";
import { ModulePicker } from "@/components/superadmin/module-picker";
import { Badge } from "@/components/ui/badge";
import { confirmPaymentAction, reactivateTenantAction, registerPaymentAction, rejectPaymentAction, setDemoExpiryAction, setTenantModulesAction, suspendTenantAction } from "@/actions/superadmin";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { ResetOwnerForm } from "./reset-form";
import { ReinviteForm } from "./reinvite-form";
import { PlanChangeForm } from "./plan-change-form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");

export default async function TenantDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  const admin = await requireSuperAdmin();
  const { id } = await params, q = await searchParams;
  const [d, plans, history, sessions] = await Promise.all([getTenantDetail(admin.id, id), listPlans(admin.id), getModuleHistory(admin.id, id), listSupportSessions(admin.id, id)]);
  if (!d) notFound();
  const t = d.tenant;
  const expired = t.status === "DEMO" && t.demoExpiresAt && t.demoExpiresAt < new Date();
  const active = sortModules(moduleSet(t.modules));
  const modules = active.map(moduleLabel).join(", ") || "ninguno";
  const planModules = sortModules(moduleSet(t.plan.modules));
  const isDemo = t.plan.isDemo || t.status === "DEMO";
  const convertPreview = isDemo && t.status !== "SUSPENDED" ? await previewDemoConversion(admin.id, id) : null;
  const eligible = d.users.filter((u) => u.isActive && !u.mustChangePassword);
  const supportBlocked = t.status === "SUSPENDED" ? "El establecimiento está suspendido: reactívalo antes de entrar como cliente." : expired ? "La demo está vencida: extiende su vencimiento antes de entrar como cliente." : eligible.length === 0 ? "Ningún usuario activó su cuenta todavía: no hay una sesión que ver." : null;
  const status = expired ? "Demo vencida" : t.status === "SUSPENDED" ? "Suspendido" : t.status === "DEMO" ? "Demo" : "Activo";
  const tone = expired || t.status === "SUSPENDED" ? "danger" : t.status === "DEMO" ? "warning" : "success";
  const NAV = [["resumen", "Resumen"], ["plan", "Plan y cobros"], ["modulos", "Módulos"], ["usuarios", "Usuarios y acceso"], ["soporte", "Soporte"], ["datos", "Datos y exportación"], ...(convertPreview ? [["convertir", "Convertir en real"]] : []), ["critica", "Zona crítica"], ["historial", "Historial"]] as const;
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <p className="text-sm"><Link href="/superadmin/dashboard" className="underline">← Panel</Link></p>
      <header id="resumen" className="space-y-3">
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-2xl font-bold">{t.name}</h1><Badge tone={tone} data-testid="tenant-status">{status}</Badge>{isDemo && <Badge>Demo</Badge>}</div>
        <ErrorBanner message={q.e} /><OkBanner message={q.ok} />
        {convertPreview && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-info/40 bg-info/10 p-4 text-sm" data-testid="convert-callout">
            <p><b>Esta cuenta es una demo.</b> Cuando el cliente contrate, conviértela en cuenta real: se conserva su configuración y se borran solo los datos ficticios.</p>
            <a href="#convertir" className="rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground">Convertir en cuenta real</a>
          </div>
        )}
        <section className="grid gap-x-6 gap-y-1 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-2">
          <p>Estado: <b>{status}</b> · Tipo: {t.businessType} · Alta: {when(t.createdAt)}</p>
          <p>Plan: <b>{t.plan.name}</b> · {t.plan.maxUsers} usuarios · {t.plan.storageMb} MB · bot {t.plan.botMonthlyReplies}/mes</p>
          <p className="sm:col-span-2">Módulos: {modules}</p>
          {(t.legalName || t.ruc || t.address || t.phone) && <p className="sm:col-span-2">Negocio: {[t.legalName, t.ruc && `RUC ${t.ruc}`, t.address, t.phone].filter(Boolean).join(" · ")}</p>}
          {t.demoExpiresAt && <p>Vence la demo: {when(t.demoExpiresAt)}</p>}
          {t.suspendedAt && <p className="text-danger-fg sm:col-span-2">Suspendido el {when(t.suspendedAt)}: {t.suspendedReason}</p>}
          <p className="sm:col-span-2">Uso: {d.counts.sales} ventas · {d.counts.documents} comprobantes · {d.tokensMonth} tokens IA este mes · {(d.storageBytes / 1024 / 1024).toFixed(2)} MB · {d.counts.children} menores y {d.counts.guardians} apoderados (solo conteos) · <span data-testid="config-counts">{d.counts.rates} tarifas, {d.counts.packages} paquetes de cuponera, {d.counts.spaces} espacios</span></p>
        </section>
        <nav aria-label="Secciones del cliente" className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto bg-background/95 px-1 py-2 backdrop-blur">
          {NAV.map(([id, label]) => <a key={id} href={`#${id}`} className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium hover:bg-muted ${id === "critica" ? "border-danger/40 text-danger-fg" : "border-border"}`}>{label}</a>)}
        </nav>
      </header>

      <div id="plan" className="scroll-mt-16 space-y-3">
        <div className="border-b border-border pb-1"><p className="text-xs font-bold tracking-wide uppercase text-muted-foreground">Plan, vencimiento y cobros</p><p className="text-xs text-muted-foreground">Cambiar de plan nunca borra datos históricos.</p></div>
      <section className="flex flex-wrap gap-3 rounded-lg border border-border p-3 text-sm">
        <PlanChangeForm tenantId={t.id} currentPlan={t.plan.name} currentModules={active} activeUsers={d.users.filter((u) => u.isActive).length}
          plans={plans.filter((p) => p.id !== t.planId).map((p) => ({ id: p.id, name: p.name, isDemo: p.isDemo, priceCents: p.priceCents, maxUsers: p.maxUsers, modules: sortModules(moduleSet(p.modules)) }))} />
        {(t.plan.isDemo || t.demoExpiresAt) && (
          <form action={setDemoExpiryAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tenantId" value={t.id} />
            <Field label="Nuevo vencimiento"><input type="date" name="day" required className="h-9 rounded-md border border-input bg-background px-2 text-sm" /></Field>
            <Button size="sm" variant="outline">Cambiar vencimiento</Button>
          </form>
        )}
      </section>
      <section className="space-y-2 rounded-lg border border-border p-3 text-sm">
        <h2 className="font-semibold">Suscripción y cobros</h2>
        {d.subscription ? <p>Estado: <b>{d.subscription.status === "PAST_DUE" ? "Vencida" : d.subscription.status === "CANCELED" ? "Cancelada" : "Al día"}</b> · Periodo hasta {when(d.subscription.currentPeriodEnd)}{d.subscription.graceUntil ? ` · gracia hasta ${when(d.subscription.graceUntil)}` : ""}{t.suspensionSource ? ` · suspensión: ${t.suspensionSource === "BILLING" ? "por impago" : "manual"}` : ""}</p> : <p className="text-muted-foreground">Sin suscripción (plan gratuito o demo).</p>}
        {d.invoices.map((i) => (
          <div key={i.id} className="space-y-1 rounded-md border border-border p-2">
            <p className="flex flex-wrap justify-between gap-2"><span>{i.planName} · {when(i.periodStart)} → {when(i.periodEnd)}</span><span><b>S/ {(i.amountCents / 100).toFixed(2)}</b> · {i.status === "PAID" ? `Pagado ${i.method ?? ""} (${i.provider ?? ""})` : i.status === "VOID" ? "Anulado" : "Pendiente"}</span></p>
            {i.status === "PENDING" && i.reportedAt && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-warning-fg">Reportado: {i.reportedMethod} · ref. {i.reportedRef}</span>
                <form action={confirmPaymentAction}><input type="hidden" name="tenantId" value={t.id} /><input type="hidden" name="invoiceId" value={i.id} /><Button size="sm">Confirmar pago</Button></form>
                <form action={rejectPaymentAction} className="flex items-center gap-1"><input type="hidden" name="tenantId" value={t.id} /><input type="hidden" name="invoiceId" value={i.id} /><Field label="Motivo"><Input name="reason" required minLength={3} maxLength={200} className="w-48" /></Field><Button size="sm" variant="destructive">Rechazar</Button></form>
              </div>
            )}
            {i.status === "PENDING" && (
              <form action={registerPaymentAction} className="flex flex-wrap items-center gap-1">
                <input type="hidden" name="tenantId" value={t.id} /><input type="hidden" name="invoiceId" value={i.id} />
                <Field label="Método de pago"><select name="method" className="h-9 rounded-md border border-input bg-background px-2 text-sm"><option value="YAPE">Yape</option><option value="PLIN">Plin</option><option value="TRANSFER">Transferencia</option><option value="CARD">Tarjeta</option><option value="OTHER">Otro</option></select></Field>
                <Field label="Referencia"><Input name="ref" required minLength={3} maxLength={80} className="w-40" /></Field><Button size="sm" variant="outline">Registrar pago recibido</Button>
              </form>
            )}
          </div>
        ))}
      </section>
      </div>

      <div id="modulos" className="scroll-mt-16 space-y-3">
        <div className="border-b border-border pb-1"><p className="text-xs font-bold tracking-wide uppercase text-muted-foreground">Módulos</p></div>
      <section aria-labelledby="mods" className="space-y-3 rounded-lg border border-border p-4 text-sm">
        <h2 id="mods" className="text-base font-semibold">Módulos del cliente</h2>
        <p className="text-muted-foreground">Lo que el cliente ve y puede usar. Al desactivar un módulo se oculta del menú y el servidor responde 403, pero <b>los datos se conservan</b>: al volver a activarlo todo sigue ahí. El cambio rige desde la siguiente petición del cliente. Núcleo siempre activo: dashboard, familias y caja.</p>
        <form action={setTenantModulesAction} className="space-y-3">
          <input type="hidden" name="tenantId" value={t.id} />
          <ModulePicker initial={active} planModules={planModules} submitLabel="Guardar módulos" />
        </form>
        <div>
          <h3 className="mb-1 font-medium">Historial de módulos</h3>
          {history.length === 0 ? <p className="text-muted-foreground">Sin cambios registrados.</p> : (
            <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Historial de módulos">
              {history.map((h, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 p-2">
                  <span><Badge tone={h.action === "enable" ? "success" : "warning"}>{h.action === "enable" ? "Activó" : "Desactivó"}</Badge> <b>{h.label}</b> · {h.actor}</span>
                  <span className="text-muted-foreground">{when(h.at)} · {h.source === "plan" ? "por cambio de plan" : h.source === "alta" || h.source === "demo" ? "al crear la cuenta" : "desde el panel"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      </div>

      <div id="usuarios" className="scroll-mt-16 space-y-3">
        <div className="border-b border-border pb-1"><p className="text-xs font-bold tracking-wide uppercase text-muted-foreground">Usuarios y acceso</p><p className="text-xs text-muted-foreground">Restablecer la contraseña del propietario o reenviar su invitación.</p></div>
      <section className="rounded-lg border border-border p-3 text-sm">
        <h2 className="mb-1 font-semibold">Usuarios</h2>
        {d.users.map((u) => <p key={u.id} className="flex flex-wrap justify-between gap-2"><span>{u.name} · {u.email}</span><span className="text-muted-foreground">{u.role}{u.isActive ? "" : " · inactivo"}{u.mustChangePassword ? " · cambio de contraseña pendiente" : ""}</span></p>)}
      </section>
      {d.users.some((u) => u.role === "OWNER" && u.mustChangePassword) && !t.plan.isDemo ? <ReinviteForm tenantId={t.id} /> : null}
      <ResetOwnerForm tenantId={t.id} />
      </div>

      <div id="soporte" className="scroll-mt-16 space-y-3">
        <div className="border-b border-border pb-1"><p className="text-xs font-bold tracking-wide uppercase text-muted-foreground">Soporte</p><p className="text-xs text-muted-foreground">Entrar como el cliente: con motivo, por tiempo limitado, de solo lectura por defecto y auditado.</p></div>
      <SupportSection tenantId={t.id} users={eligible.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role }))} blocked={supportBlocked} sessions={sessions} />
      </div>

      <div id="datos" className="scroll-mt-16 space-y-3">
        <div className="border-b border-border pb-1"><p className="text-xs font-bold tracking-wide uppercase text-muted-foreground">Datos y exportación</p></div>
      <section id="exportar" aria-labelledby="exp" className="space-y-3 rounded-lg border border-border p-4 text-sm">
        <h2 id="exp" className="text-base font-semibold">Exportar datos del cliente</h2>
        <p className="text-muted-foreground">Descarga un archivo JSON con los datos del establecimiento (familias, menores, ventas, reservas, inventario, gastos, usuarios sin contraseñas…). <b>Nunca</b> incluye credenciales, tokens, mensajes de WhatsApp ni PDF/XML. Contiene datos personales de familias y menores (Ley 29733): queda registrado quién lo descargó y por qué.</p>
        <form method="GET" action={`/superadmin/tenants/${t.id}/export`} className="flex flex-wrap items-end gap-3">
          <Field label="Motivo (queda registrado)" hint="Ej.: solicitud del titular, cierre de cuenta" className="min-w-72 flex-1"><Input name="reason" required minLength={10} maxLength={300} autoComplete="off" /></Field>
          <Button type="submit" variant="outline">Descargar datos (JSON)</Button>
        </form>
      </section>
      </div>
      {convertPreview && (
      <div className="scroll-mt-16 space-y-3">
      {convertPreview && (
        <section id="convertir" aria-labelledby="conv" className="space-y-3 rounded-lg border border-border p-4 text-sm">
          <h2 id="conv" className="text-base font-semibold">Convertir en cuenta real</h2>
          <p className="text-muted-foreground">Pasa esta demo a un cliente de verdad <b>sin perder su configuración</b>: se conservan módulos, tarifas, paquetes, espacios, ajustes y el propietario, y se borran solo los datos ficticios de la demo (familias, productos y usuarios de ejemplo). Antes de confirmar verás las cifras exactas.</p>
          <ConvertDemoForm tenantId={t.id} preview={convertPreview} plans={plans.filter((p) => !p.isDemo).map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents, maxUsers: p.maxUsers }))} />
        </section>
      )}
      </div>
      )}

      <div id="critica" className="scroll-mt-16 space-y-3">
        <div className="border-b border-danger/40 pb-1"><p className="text-xs font-bold tracking-wide uppercase text-danger-fg">Zona crítica</p><p className="text-xs text-muted-foreground">Acciones que cortan el acceso del cliente. Quedan auditadas.</p></div>
      <section className="flex flex-wrap gap-3 rounded-lg border border-danger/40 bg-danger/5 p-3 text-sm" data-testid="critical-zone">
        {t.status === "SUSPENDED" ? (
          <form action={reactivateTenantAction}><input type="hidden" name="tenantId" value={t.id} /><Button size="sm">Reactivar acceso</Button></form>
        ) : (
          <form action={suspendTenantAction} className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tenantId" value={t.id} />
            <Field label="Motivo de la suspensión"><Input name="reason" required minLength={5} maxLength={300} className="w-72" /></Field>
            <Button size="sm" variant="destructive">Suspender acceso</Button>
          </form>
        )}
      </section>
      </div>

      <div id="historial" className="scroll-mt-16 space-y-3">
        <div className="border-b border-border pb-1"><p className="text-xs font-bold tracking-wide uppercase text-muted-foreground">Historial</p></div>
      <section className="rounded-lg border border-border p-3 text-sm">
        <h2 className="mb-1 font-semibold">Historial de acciones de SuperAdmin</h2>
        {d.events.map((e) => <p key={e.id} className="flex justify-between gap-2"><span>{e.action}</span><span className="text-muted-foreground">{when(e.createdAt)}</span></p>)}
        {d.events.length === 0 && <p className="text-muted-foreground">Sin acciones registradas.</p>}
      </section>
      </div>
    </div>
  );
}
