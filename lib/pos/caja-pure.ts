/** Caja simplificada (V2-22). Lógica PURA, sin base de datos: vistas, orden de cobro y mensajes. */

/** «cobrar» = la pantalla rápida de cobro; «resumen» = KPIs, ingresos/retiros, gastos, arqueo y cierre del turno. */
export type CajaView = "cobrar" | "resumen";
export const parseView = (v: unknown): CajaView => (v === "resumen" ? "resumen" : "cobrar");

/** «Mesa 1»; si el nombre ya empieza por «Mesa», no se repite. */
export const tableTitle = (name: string) => (/^mesa\b/i.test(name.trim()) ? name.trim() : `Mesa ${name.trim()}`);

type Sortable = { billRequested: boolean; openedAt: Date; totalCents: number };
/** Orden para quien cobra: primero la cuenta solicitada, luego las que ya tienen cargos, y entre iguales la más antigua. No muta el arreglo. */
export function orderForCashier<T extends Sortable>(tabs: T[]): T[] {
  return [...tabs].sort((a, b) => Number(b.billRequested) - Number(a.billRequested) || Number(b.totalCents > 0) - Number(a.totalCents > 0) || a.openedAt.getTime() - b.openedAt.getTime());
}

/** Aviso tras cobrar una cuenta: la mesa queda «Disponible» solo si no le quedan otras cuentas abiertas. */
export function settledMessage(label: string, table: { name: string; openTabs: number } | null): string {
  if (!table) return `${label} cobrada.`;
  const t = tableTitle(table.name);
  return table.openTabs === 0 ? `${label} cobrada. ${t} quedó Disponible.` : `${label} cobrada. ${t} sigue ocupada: tiene ${table.openTabs} cuenta${table.openTabs === 1 ? "" : "s"} abierta${table.openTabs === 1 ? "" : "s"}.`;
}

/** Aviso tras cargar una cuenta a la sesión de un menor o a un evento (la cuenta de mesa se cierra sin cobro). */
export function chargedMessage(dest: string, lines: number, table: { name: string; openTabs: number } | null): string {
  const base = `La cuenta pasó a ${dest} (${lines} cargo${lines === 1 ? "" : "s"}); se cobra junto con ella.`;
  if (!table) return base;
  const t = tableTitle(table.name);
  return table.openTabs === 0 ? `${base} ${t} quedó Disponible.` : `${base} ${t} sigue ocupada: tiene ${table.openTabs} cuenta${table.openTabs === 1 ? "" : "s"} abierta${table.openTabs === 1 ? "" : "s"}.`;
}

/** Id de la venta que viene en la URL: solo caracteres de un id (nunca se confía en él: la página de la venta vuelve a validar el establecimiento). */
export const safeSaleId = (v: unknown): string | null => (typeof v === "string" && /^[\w-]{8,64}$/.test(v) ? v : null);

/** URL de Caja con los parámetros que tengan valor (sirve para volver a la pantalla de cobro con la mesa elegida y un aviso). */
export function cajaUrl(p: { vista?: CajaView; mesa?: string | null; pedido?: string | null; ok?: string; e?: string; venta?: string | null }): string {
  const q = new URLSearchParams();
  if (p.vista === "resumen") q.set("vista", "resumen");
  if (p.mesa) q.set("mesa", p.mesa);
  if (p.pedido) q.set("pedido", p.pedido);
  if (p.venta) q.set("venta", p.venta);
  if (p.ok) q.set("ok", p.ok);
  if (p.e) q.set("e", p.e);
  const s = q.toString();
  return s ? `/cash-register?${s}` : "/cash-register";
}
