"use server";
import { requireUser } from "@/lib/rbac";
import { globalSearch, type GlobalResults } from "@/lib/search/global";

/** Búsqueda global de la paleta Ctrl/Cmd+K. Autenticada; solo devuelve lo que el rol y los módulos del establecimiento permiten ver. */
export async function globalSearchAction(q: string): Promise<GlobalResults> {
  const user = await requireUser();
  return globalSearch(user, String(q ?? ""));
}
