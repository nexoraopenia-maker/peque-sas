import "server-only";
import { db } from "@/lib/db";
import { limaDate } from "@/lib/utils/date";
import { assertSuperAdmin } from "./service";
import { CLIENT_STATES, clientState, matchesSearch, type ClientState } from "./clients-pure";

export const CLIENTS_PAGE_SIZE = 25;
export type ClientRow = {
  id: string; name: string; legalName: string | null; ruc: string | null; ownerEmail: string | null; ownerName: string | null; planId: string; planName: string; planIsDemo: boolean; createdAt: Date;
  state: ClientState; stateDetail: string; expiresAt: Date | null; usersActive: number; usersMax: number; children: number; salesMonth: number;
};
export type ClientFilters = { q?: string; state?: string; planId?: string; page?: number };

/**
 * Lista de clientes con estado, plan, vencimiento y uso (solo agregados: nunca datos de menores). Filtra por estado y plan y busca por nombre, razón
 * social, RUC, propietario o teléfono (sin tildes). Pensada para cientos de clientes: carga una fila por cliente más cuatro agregados.
 */
export async function listClients(actorId: string, f: ClientFilters = {}, now = new Date()) {
  await assertSuperAdmin(actorId);
  const month = limaDate(now).slice(0, 7), from = new Date(`${month}-01T00:00:00.000-05:00`);
  const [tenants, owners, users, children, sales, paid] = await Promise.all([
    db.tenant.findMany({ include: { plan: true, subscription: true }, orderBy: { createdAt: "desc" } }),
    db.user.findMany({ where: { role: "OWNER", tenantId: { not: null } }, select: { tenantId: true, email: true, name: true, createdAt: true }, orderBy: { createdAt: "asc" } }),
    db.user.groupBy({ by: ["tenantId"], where: { isActive: true, tenantId: { not: null } }, _count: { _all: true } }),
    db.child.groupBy({ by: ["tenantId"], _count: { _all: true } }),
    db.sale.groupBy({ by: ["tenantId"], where: { createdAt: { gte: from } }, _count: { _all: true } }),
    db.saasInvoice.groupBy({ by: ["tenantId"], where: { status: "PAID" }, _count: { _all: true } }),
  ]);
  const owner = new Map<string, { email: string; name: string }>();
  for (const o of owners) if (o.tenantId && !owner.has(o.tenantId)) owner.set(o.tenantId, { email: o.email, name: o.name });
  const n = (rows: { tenantId: string | null; _count: { _all: number } }[]) => new Map(rows.map((r) => [r.tenantId ?? "", r._count._all]));
  const uc = n(users), cc = n(children), sc = n(sales), pc = n(paid);

  const all: ClientRow[] = tenants.map((t) => {
    const st = clientState({ status: t.status, suspensionSource: t.suspensionSource, planIsDemo: t.plan.isDemo, planPriceCents: t.plan.priceCents, demoExpiresAt: t.demoExpiresAt, sub: t.subscription ? { status: t.subscription.status, currentPeriodEnd: t.subscription.currentPeriodEnd } : null, hasPaidInvoice: (pc.get(t.id) ?? 0) > 0, now });
    const o = owner.get(t.id);
    return { id: t.id, name: t.name, legalName: t.legalName, ruc: t.ruc, ownerEmail: o?.email ?? null, ownerName: o?.name ?? null, planId: t.planId, planName: t.plan.name, planIsDemo: t.plan.isDemo, createdAt: t.createdAt,
      state: st.state, stateDetail: st.detail, expiresAt: st.expiresAt, usersActive: uc.get(t.id) ?? 0, usersMax: t.plan.maxUsers, children: cc.get(t.id) ?? 0, salesMonth: sc.get(t.id) ?? 0 };
  });

  const text = (f.q ?? "").slice(0, 80);
  const bySearch = all.filter((r) => matchesSearch(text, [r.name, r.legalName, r.ruc, r.ownerEmail, r.ownerName, r.planName]));
  // Los totales por estado respetan la búsqueda y el plan, pero no el estado elegido (para poder cambiar de filtro con el número a la vista)
  const byPlan = f.planId ? bySearch.filter((r) => r.planId === f.planId) : bySearch;
  const counts = Object.fromEntries(CLIENT_STATES.map((s) => [s, byPlan.filter((r) => r.state === s).length])) as Record<ClientState, number>;
  const state = CLIENT_STATES.includes(f.state as ClientState) ? (f.state as ClientState) : null;
  const rows = state ? byPlan.filter((r) => r.state === state) : byPlan;
  const pages = Math.max(1, Math.ceil(rows.length / CLIENTS_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(f.page ?? 1) || 1));
  const plans = [...new Map(tenants.map((t) => [t.planId, { id: t.planId, name: t.plan.name, isDemo: t.plan.isDemo }])).values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
  return { rows: rows.slice((page - 1) * CLIENTS_PAGE_SIZE, page * CLIENTS_PAGE_SIZE), total: rows.length, grand: all.length, counts, page, pages, plans, state };
}
