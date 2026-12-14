import { requirePermission } from "@/lib/rbac";
import { hasPermission } from "@/lib/rbac/permissions";
import { tenantDb } from "@/lib/db/tenant";
import { FamilyForm, PickupForm } from "./form";
import { revokeAuthorizedPickupAction, setCanPickupAction, setPickupValidityAction } from "@/actions/pickups";
import { validityMap } from "@/lib/safety/validity";
import { isStillValid } from "@/lib/safety/verify";
import { limaDate } from "@/lib/utils/date";
import { randomUUID } from "node:crypto";
import { sellPackageAction } from "@/actions/prepaid";
import { tenantHasModule } from "@/lib/plans/modules";
import { formatSoles } from "@/lib/billing/money";
import { PaymentFields } from "@/components/dashboard/payment-fields";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { AccessCodeForm } from "@/components/portal/access-code-form";
import { loadActive } from "@/lib/whatsapp/service";
import { setConsentAction } from "@/actions/marketing";
import { blockGuardianAction, revokeAccessAction } from "@/actions/portal-admin";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { EmptyState } from "@/components/ui/empty-state";
import { Alert } from "@/components/ui/alert";
import { searchChildIds } from "@/lib/search/children";
import { isSearchable } from "@/lib/search/pure";
import Link from "next/link";

const PAGE_SIZE = 20;

export default async function FamiliesPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; q?: string; page?: string }> }) {
  const { user, tenantId } = await requirePermission("families:read");
  const sp = await searchParams;
  const e = sp.e;
  const q = (sp.q ?? "").slice(0, 80).trim();
  const page = Math.min(500, Math.max(1, Math.floor(Number(sp.page)) || 1));
  const waActive = !!(await loadActive(tenantId));
  const sellPackages = hasPermission(user.role, "cash:use") && tenantHasModule(user.tenant?.modules, "PLAYGROUND");
  const packages = sellPackages ? await tenantDb(tenantId).prepaidPackage.findMany({ where: { isActive: true }, orderBy: { minutes: "asc" } }) : [];
  const tdb = tenantDb(tenantId);
  const include = { guardians: { include: { guardian: true } }, authorizedPickups: { where: { isActive: true } } } as const;
  const searching = q.length > 0 && isSearchable(q);
  let total = 0;
  let children;
  if (searching) {
    // Búsqueda en la base de datos (menor, apoderado, DNI o teléfono; sin tildes ni mayúsculas); el orden de la búsqueda se conserva
    const found = (await searchChildIds(tenantId, q, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }))!;
    total = found.total;
    const rows = await tdb.child.findMany({ where: { id: { in: found.ids } }, include });
    const byId = new Map(rows.map((c) => [c.id, c]));
    children = found.ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  } else {
    total = await tdb.child.count();
    children = await tdb.child.findMany({ orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include });
  }
  const validity = await validityMap(tenantId, children.flatMap((c) => c.authorizedPickups.map((a) => a.id)));
  const todayLima = limaDate();
  const canWrite = hasPermission(user.role, "families:write");
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (n: number) => `/families?${new URLSearchParams({ ...(q ? { q } : {}), ...(n > 1 ? { page: String(n) } : {}) }).toString()}`;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Familias</h1>{canWrite && <Link href="/families/import" className="text-sm underline">Importar familias (CSV)</Link>}</div>
      <ErrorBanner message={e} /><OkBanner message={sp.ok} />
      <form method="GET" action="/families" role="search" className="flex flex-wrap items-end gap-2">
        <Field label="Buscar familia" hint="Menor, apoderado, DNI o teléfono. No importan las tildes ni las mayúsculas." className="min-w-64 flex-1"><Input name="q" defaultValue={q} autoComplete="off" /></Field>
        <Button type="submit">Buscar</Button>
        {q && <Link href="/families" className="pb-3 text-sm underline">Quitar búsqueda</Link>}
      </form>
      {q && !searching && <Alert tone="info">Escribe al menos 2 letras o números para buscar.</Alert>}
      <p aria-live="polite" className="text-sm text-muted-foreground">{searching ? `${total} ${total === 1 ? "resultado" : "resultados"} para «${q}»` : `${total} ${total === 1 ? "familia registrada" : "familias registradas"}`}{pages > 1 ? ` · página ${page} de ${pages}` : ""}</p>
      {hasPermission(user.role, "families:write") && <FamilyForm />}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {children.length === 0 && <li className="p-2">{searching ? <EmptyState title="Sin resultados" description="Prueba con otra parte del nombre, con el DNI o con el teléfono." className="border-0" /> : <EmptyState title="Aún no hay familias registradas" description="Registra la primera con el formulario de arriba." className="border-0" />}</li>}
        {children.map((c) => (
          <li key={c.id} className="p-4">
            <p className="font-medium">{c.fullName}</p>
            <p className="text-sm text-muted-foreground">
              {c.guardians.map((g) => `${g.guardian.fullName}${g.guardian.phone ? ` · ${g.guardian.phone}` : ""}`).join(", ")}
            </p>
            {hasPermission(user.role, "families:write") && user.tenant?.portalEnabled && tenantHasModule(user.tenant?.modules, "PARENT_PORTAL") && (
              <div className="mt-2 space-y-1 text-sm">
                <p className="text-muted-foreground">Portal de padres:</p>
                {c.guardians.map((g) => (
                  <div key={g.guardianId} className="flex flex-wrap items-center gap-2">
                    <span>{g.guardian.fullName}{g.guardian.portalBlocked ? " (bloqueado)" : ""}</span>
                    <AccessCodeForm guardianId={g.guardianId} enabled={!g.guardian.portalBlocked} waActive={waActive} />
                    <form action={revokeAccessAction}><input type="hidden" name="guardianId" value={g.guardianId} /><button className="text-xs underline">Cerrar sesiones</button></form>
                    <form action={blockGuardianAction}><input type="hidden" name="guardianId" value={g.guardianId} /><input type="hidden" name="block" value={String(!g.guardian.portalBlocked)} /><button className="text-xs underline">{g.guardian.portalBlocked ? "Desbloquear" : "Bloquear acceso"}</button></form>
                  </div>
                ))}
              </div>
            )}
            {hasPermission(user.role, "families:write") && tenantHasModule(user.tenant?.modules, "MARKETING") && (
              <div className="mt-2 space-y-1 text-sm">
                <p className="text-muted-foreground">Promociones por WhatsApp (consentimiento, Ley 29733):</p>
                {c.guardians.map((g) => (
                  <form key={g.guardianId} action={setConsentAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="guardianId" value={g.guardianId} />
                    <input type="hidden" name="granted" value={g.guardian.marketingConsent ? "0" : "1"} />
                    <input type="hidden" name="source" value="FORM" />
                    <span>{g.guardian.fullName}: {g.guardian.marketingConsent ? `autorizó (${g.guardian.marketingConsentSource ?? ""}${g.guardian.marketingConsentAt ? ` · ${g.guardian.marketingConsentAt.toLocaleDateString("es-PE", { timeZone: "America/Lima" })}` : ""})` : g.guardian.marketingRevokedAt ? "revocó" : "sin autorización"}</span>
                    {!g.guardian.marketingConsent && <Field label="Cómo lo autorizó"><input name="evidence" required minLength={3} maxLength={200} placeholder="ej. formulario firmado" className="h-8 w-64 rounded-md border border-input bg-background px-2 text-xs" /></Field>}
                    <button className="text-xs underline">{g.guardian.marketingConsent ? "Revocar" : "Registrar autorización"}</button>
                  </form>
                ))}
              </div>
            )}
            <div className="mt-2 text-sm">
              <p className="text-muted-foreground">Quién puede recoger al menor:</p>
              {c.guardians.map((g) => (
                <form key={g.guardianId} action={setCanPickupAction} className="flex flex-wrap items-center gap-2" data-testid={`guardian-pickup-${g.guardianId}`}>
                  <input type="hidden" name="childId" value={c.id} /><input type="hidden" name="guardianId" value={g.guardianId} /><input type="hidden" name="allow" value={g.canPickup ? "0" : "1"} />
                  <span>{g.guardian.fullName} (apoderado): <b className={g.canPickup ? "" : "text-warning-fg"}>{g.canPickup ? "puede recoger" : "no puede recoger"}</b></span>
                  {canWrite && <button className="text-xs underline">{g.canPickup ? "Quitar permiso de recoger" : "Permitir recoger"}</button>}
                </form>
              ))}
              {c.authorizedPickups.map((a) => {
                const until = validity.get(a.id), valid = isStillValid(until, todayLima);
                return (
                  <div key={a.id} className="flex flex-wrap items-center gap-2" data-testid={`authorized-${a.id}`}>
                    <form action={revokeAuthorizedPickupAction} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <span>{a.fullName}{a.relationship ? ` (${a.relationship})` : ""}{a.dni ? ` · DNI ${a.dni}` : " · sin DNI registrado"}</span>
                      {canWrite && <ConfirmSubmit variant="ghost" size="sm" className="h-auto p-1 text-xs underline" message={`¿Quitar a ${a.fullName} de las personas autorizadas a recoger?`}>Quitar</ConfirmSubmit>}
                    </form>
                    <span className={valid ? "text-muted-foreground" : "font-medium text-danger-fg"}>{until ? (valid ? `vigente hasta ${until}` : `venció el ${until}: no puede recoger`) : "sin vencimiento"}</span>
                    {canWrite && (
                      <form action={setPickupValidityAction} className="flex items-center gap-1">
                        <input type="hidden" name="id" value={a.id} />
                        <label className="flex items-center gap-1 text-xs"><span>Vigente hasta</span><input type="date" name="validUntil" defaultValue={until ?? ""} className="h-8 rounded-md border border-input bg-background px-2 text-xs" /></label>
                        <button className="text-xs underline">Guardar</button>
                      </form>
                    )}
                  </div>
                );
              })}
              {hasPermission(user.role, "families:write") && <PickupForm childId={c.id} />}
            </div>
            {sellPackages && (
              <div className="mt-2 text-sm">
                <p className="text-muted-foreground">Cuponera: saldo {c.prepaidMinutes} min</p>
                {packages.length > 0 && (
                  <form action={sellPackageAction} className="mt-1 flex flex-wrap items-center gap-2">
                    <input type="hidden" name="childId" value={c.id} /><input type="hidden" name="key" value={randomUUID()} />
                    <Field label="Cuponera"><select name="packageId" required className="h-8 rounded-md border border-input bg-background px-2 text-sm">
                      {packages.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.minutes} min · {formatSoles(p.priceCents)}</option>)}
                    </select></Field>
                    <PaymentFields />
                    <button className="h-8 rounded-md border border-input px-3 text-sm">Vender cuponera</button>
                  </form>
                )}
              </div>
            )}
            {(c.allergies || c.medicalAlerts) && (
              <p className="mt-1 text-sm text-warning-fg">⚠ {[c.allergies, c.medicalAlerts].filter(Boolean).join(" · ")}</p>
            )}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <nav aria-label="Paginación" className="flex items-center justify-between gap-3 text-sm">
          {page > 1 ? <Link href={link(page - 1)} className="font-medium underline">← Anterior</Link> : <span />}
          <span className="text-muted-foreground">Página {page} de {pages}</span>
          {page < pages ? <Link href={link(page + 1)} className="font-medium underline">Siguiente →</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
