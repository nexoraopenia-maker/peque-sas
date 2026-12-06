import "server-only";
import { db } from "@/lib/db";
import { foldSql, likeEscape, searchTokens, isSearchable } from "./pure";

/**
 * Busca menores de UN establecimiento por nombre del menor, nombre/DNI/teléfono de sus apoderados. Todas las palabras deben coincidir
 * (cada una en el menor o en algún apoderado). Se filtra en la base de datos: al navegador solo llegan los resultados, no la lista completa.
 * Todos los valores van como parámetros enlazados (nada del usuario se concatena en el SQL) y el tenantId es el primer filtro.
 */
const ESC = "ESCAPE '\\'";
function where(tenantId: string, q: string): { sql: string; params: string[] } | null {
  const tokens = searchTokens(q);
  if (!isSearchable(q)) return null;
  const params: string[] = [tenantId];
  const conds = tokens.map((t) => {
    const like = `%${likeEscape(t)}%`;
    params.push(like, like, like, like, like);
    return `(${foldSql('c."fullName"')} LIKE ? ${ESC} OR EXISTS (SELECT 1 FROM "ChildGuardian" cg JOIN "Guardian" g ON g."tenantId" = cg."tenantId" AND g."id" = cg."guardianId"
      WHERE cg."tenantId" = c."tenantId" AND cg."childId" = c."id" AND (${foldSql('g."fullName"')} LIKE ? ${ESC} OR g."dni" LIKE ? ${ESC} OR g."phoneDigits" LIKE ? ${ESC} OR g."phone" LIKE ? ${ESC})))`;
  });
  return { sql: `c."tenantId" = ? AND ${conds.join(" AND ")}`, params };
}

/** Ids de los menores que coinciden (ordenados por nombre) y el total. `null` si la búsqueda es demasiado corta. */
export async function searchChildIds(tenantId: string, q: string, opts: { limit: number; offset?: number }): Promise<{ ids: string[]; total: number } | null> {
  const w = where(tenantId, q);
  if (!w) return null;
  const rows = await db.$queryRawUnsafe<{ id: string }[]>(`SELECT c."id" AS id FROM "Child" c WHERE ${w.sql} ORDER BY c."fullName" COLLATE NOCASE ASC, c."id" ASC LIMIT ? OFFSET ?`, ...w.params, opts.limit, opts.offset ?? 0);
  const total = await db.$queryRawUnsafe<{ n: number | bigint }[]>(`SELECT COUNT(*) AS n FROM "Child" c WHERE ${w.sql}`, ...w.params);
  return { ids: rows.map((r) => r.id), total: Number(total[0]?.n ?? 0) };
}
