import Link from "next/link";
import { requireSuperAdmin } from "@/lib/rbac";
import { listClients } from "@/lib/superadmin/clients";
import { CLIENT_STATES, STATE_LABEL, type ClientState } from "@/lib/superadmin/clients-pure";
import { reactivateTenantAction } from "@/actions/superadmin";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export const dynamic = "force-dynamic";
const TONE: Record<ClientState, "info" | "success" | "danger" | "warning"> = { TRIAL: "info", ACTIVE: "success", EXPIRED: "warning", SUSPENDED: "danger" };
const day = (d: Date | null) => (d ? d.toLocaleDateString("es-PE", { timeZone: "America/Lima" }) : "—");

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; state?: string; plan?: string; page?: string }> }) {
  const admin = await requireSuperAdmin();
  const sp = await searchParams;
  const r = await listClients(admin.id, { q: sp.q, state: sp.state, planId: sp.plan, page: Number(sp.page) });
  const link = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ q: sp.q, state: r.state ?? undefined, plan: sp.plan, ...over }).filter(([, v]) => v) as [string, string][]);
    return `/superadmin/clients${p.size ? `?${p}` : ""}`;
  };
  const filtered = Boolean(sp.q || r.state || sp.plan);

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Clientes</h1>
        <Link href="/superadmin/clients/new" className={buttonVariants()}>Nuevo cliente</Link>
      </div>

      <form method="GET" action="/superadmin/clients" role="search" className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-[1fr_12rem_14rem_auto] sm:items-end">
        <Field label="Buscar cliente" hint="Nombre, razón social, RUC, propietario o plan."><Input name="q" defaultValue={sp.q ?? ""} autoComplete="off" /></Field>
        <Field label="Estado"><Select name="state" defaultValue={r.state ?? ""}><option value="">Todos</option>{CLIENT_STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}</Select></Field>
        <Field label="Plan"><Select name="plan" defaultValue={sp.plan ?? ""}><option value="">Todos</option>{r.plans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isDemo ? " (demo)" : ""}</option>)}</Select></Field>
        <div className="flex items-center gap-3"><Button type="submit">Filtrar</Button>{filtered && <Link href="/superadmin/clients" className="text-sm underline">Quitar filtros</Link>}</div>
      </form>

      <nav aria-label="Estados" className="flex flex-wrap gap-2 text-sm">
        <Link href={link({ state: undefined, page: undefined })} className={`rounded-full border px-3 py-1 ${!r.state ? "border-primary bg-accent font-medium" : "border-border"}`}>Todos <b>{Object.values(r.counts).reduce((a, b) => a + b, 0)}</b></Link>
        {CLIENT_STATES.map((s) => <Link key={s} href={link({ state: s, page: undefined })} aria-current={r.state === s ? "true" : undefined} className={`rounded-full border px-3 py-1 ${r.state === s ? "border-primary bg-accent font-medium" : "border-border"}`}>{STATE_LABEL[s]} <b>{r.counts[s]}</b></Link>)}
      </nav>

      <p aria-live="polite" className="text-sm text-muted-foreground">{r.total} {r.total === 1 ? "cliente" : "clientes"}{filtered ? ` de ${r.grand}` : ""}{r.pages > 1 ? ` · página ${r.page} de ${r.pages}` : ""}</p>

      {r.rows.length === 0 ? (
        <EmptyState title={filtered ? "Ningún cliente coincide" : "Aún no hay clientes"} description={filtered ? "Prueba con otra palabra o quita los filtros." : "Crea el primero con «Nuevo cliente»."} action={filtered ? <Link href="/superadmin/clients" className={buttonVariants({ variant: "outline" })}>Quitar filtros</Link> : <Link href="/superadmin/clients/new" className={buttonVariants()}>Nuevo cliente</Link>} />
      ) : (
        <Table aria-label="Clientes">
          <THead><TR><TH>Cliente</TH><TH>Estado</TH><TH>Plan</TH><TH>Vence</TH><TH>Uso</TH><TH>Acciones</TH></TR></THead>
          <TBody>
            {r.rows.map((c) => (
              <TR key={c.id} data-testid="client-row">
                <TD><Link href={`/superadmin/tenants/${c.id}`} className="font-medium underline">{c.name}</Link><p className="text-xs text-muted-foreground">{[c.ruc && `RUC ${c.ruc}`, c.ownerEmail].filter(Boolean).join(" · ")}</p></TD>
                <TD><Badge tone={TONE[c.state]}>{STATE_LABEL[c.state]}</Badge><p className="text-xs text-muted-foreground">{c.stateDetail}</p></TD>
                <TD>{c.planName}{c.planIsDemo ? " (demo)" : ""}</TD>
                <TD>{day(c.expiresAt)}</TD>
                <TD className="text-xs">{c.usersActive}/{c.usersMax} usuarios<br />{c.children} menores · {c.salesMonth} ventas este mes</TD>
                <TD>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/superadmin/tenants/${c.id}`} className="underline">Ficha</Link>
                    <Link href={`/superadmin/tenants/${c.id}#exportar`} className="underline">Exportar</Link>
                    {c.state === "SUSPENDED" && <form action={reactivateTenantAction}><input type="hidden" name="tenantId" value={c.id} /><Button size="sm" variant="outline">Reactivar</Button></form>}
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      {r.pages > 1 && (
        <nav aria-label="Paginación" className="flex items-center justify-between gap-3 text-sm">
          {r.page > 1 ? <Link href={link({ page: String(r.page - 1) })} className="font-medium underline">← Anterior</Link> : <span />}
          <span className="text-muted-foreground">Página {r.page} de {r.pages}</span>
          {r.page < r.pages ? <Link href={link({ page: String(r.page + 1) })} className="font-medium underline">Siguiente →</Link> : <span />}
        </nav>
      )}
    </div>
  );
}
