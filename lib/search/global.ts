import "server-only";
import { db } from "@/lib/db";
import { userCan } from "@/lib/rbac";
import type { Role } from "@/lib/rbac/permissions";
import { SERVICE_LABEL } from "@/lib/reservations/status";
import { searchChildIds } from "./children";
import { foldSql, isSearchable, likeEscape, searchTokens } from "./pure";

/**
 * Búsqueda global (paleta Ctrl/Cmd+K). Solo busca lo que el usuario puede ver: familias con `families:read` y reservas con `reservations:read`,
 * cada una exigiendo además su módulo (userCan = rol + módulo). Todo va filtrado por el establecimiento de la sesión y limitado a pocos resultados;
 * al navegador no llegan listas completas. Mínimo 2 caracteres.
 */
export type SearchResult = { id: string; label: string; sub: string; href: string };
export type GlobalResults = { families: SearchResult[]; reservations: SearchResult[]; tooShort: boolean };
type User = { role: Role; tenantId: string | null; tenant?: { modules: unknown } | null };

const LIMIT = 6;

export async function globalSearch(user: User, raw: string): Promise<GlobalResults> {
  const q = raw.trim().slice(0, 80);
  const out: GlobalResults = { families: [], reservations: [], tooShort: !isSearchable(q) };
  if (out.tooShort || !userCan(user, "dashboard:view")) return out;       // SUPERADMIN y cuentas sin establecimiento no buscan aquí
  const tenantId = user.tenantId!;

  if (userCan(user, "families:read")) {
    const found = await searchChildIds(tenantId, q, { limit: LIMIT });
    if (found?.ids.length) {
      const kids = await db.child.findMany({ where: { tenantId, id: { in: found.ids } }, select: { id: true, fullName: true, guardians: { select: { guardian: { select: { fullName: true } } }, take: 2 } } });
      const byId = new Map(kids.map((k) => [k.id, k]));
      out.families = found.ids.flatMap((id) => { const k = byId.get(id); return k ? [{ id, label: k.fullName, sub: k.guardians.map((g) => g.guardian.fullName).join(", ") || "Sin apoderado", href: `/families?q=${encodeURIComponent(k.fullName)}` }] : []; });
    }
  }

  if (userCan(user, "reservations:read")) {
    // Mismo criterio que las familias: todas las palabras deben coincidir (sin tildes ni mayúsculas) en el nombre del contacto o en el teléfono
    const params: string[] = [tenantId];
    const conds = searchTokens(q).map((t) => { const like = `%${likeEscape(t)}%`; params.push(like, like); return `(${foldSql('r."contactName"')} LIKE ? ESCAPE '\\' OR r."contactPhone" LIKE ? ESCAPE '\\')`; });
    const ids = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT r."id" AS id FROM "Reservation" r WHERE r."tenantId" = ? AND ${conds.join(" AND ")} ORDER BY r."date" DESC, r."startTime" DESC LIMIT ${LIMIT}`, ...params);
    const rows = ids.length ? await db.reservation.findMany({ where: { tenantId, id: { in: ids.map((r) => r.id) } }, select: { id: true, serviceType: true, contactName: true, date: true, startTime: true } }) : [];
    rows.sort((a, b) => ids.findIndex((x) => x.id === a.id) - ids.findIndex((x) => x.id === b.id));
    out.reservations = rows.map((r) => ({ id: r.id, label: `${r.contactName} · ${SERVICE_LABEL[r.serviceType]}`, sub: `${r.date} ${r.startTime}`, href: `/reservations/${r.id}` }));
  }
  return out;
}
