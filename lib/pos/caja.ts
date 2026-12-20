import "server-only";
import { db } from "@/lib/db";
import { quotePlayground } from "@/lib/billing/service";
import { getTimeSettings } from "@/lib/playground/settings";
import { sessionState, stateTimeline, remainingMs, type SessionState } from "@/lib/playground/time";

/**
 * Lecturas de la Caja simplificada (V2-22). No hay columna «estado» de mesa: el estado se DERIVA de las cuentas abiertas de la mesa (`tableState`).
 * Por eso, cuando un cobro cierra la cuenta, la mesa pasa sola a «Disponible» (si no le quedan otras cuentas abiertas), sin migración ni doble escritura.
 */

/** Mesa y cuentas abiertas que le quedan (todo filtrado por establecimiento). */
export async function tableOpenCount(tenantId: string, tableId: string): Promise<{ name: string; openTabs: number } | null> {
  const table = await db.diningTable.findFirst({ where: { id: tableId, tenantId }, select: { name: true } });
  if (!table) return null;
  const infos = await db.tabInfo.findMany({ where: { tenantId, tableId }, select: { accountId: true } });
  const openTabs = infos.length ? await db.account.count({ where: { tenantId, id: { in: infos.map((i) => i.accountId) }, status: "OPEN" } }) : 0;
  return { name: table.name, openTabs };
}

/** Mesa de una cuenta de mesa o pedido (el servidor la lee de la cuenta: nunca se confía en la mesa que envía el navegador). */
export async function tabTable(tenantId: string, accountId: string): Promise<{ label: string; tableId: string | null } | null> {
  const info = await db.tabInfo.findFirst({ where: { tenantId, accountId }, select: { tableId: true } });
  if (!info) return null;
  const acc = await db.account.findFirst({ where: { id: accountId, tenantId }, select: { label: true } });
  return acc ? { label: acc.label, tableId: info.tableId } : null;
}

export type CashierSession = {
  id: string; childName: string; bracelet: string; state: SessionState; remainingMin: number; contractedMinutes: number; checkInAt: Date;
  /** estimado al momento (tarifa + excedente + consumos cargados a la sesión); null si no se calculó */
  estimateCents: number | null;
};
const ESTIMATES = 10;

/** Sesiones abiertas de ludoteca, las que vencen primero arriba. El importe estimado se calcula solo para las más urgentes (cada cálculo es una consulta transaccional). */
export async function cashierSessions(tenantId: string, now = new Date()): Promise<CashierSession[]> {
  const [rows, rules] = await Promise.all([
    db.playgroundSession.findMany({ where: { tenantId, status: "OPEN" }, orderBy: { checkInAt: "asc" }, take: 60, select: { id: true, braceletCode: true, checkInAt: true, contractedMinutes: true, child: { select: { fullName: true } } } }),
    getTimeSettings(tenantId),
  ]);
  const ordered = [...rows].sort((a, b) => stateTimeline(a, rules).dueAt - stateTimeline(b, rules).dueAt);
  const est = await Promise.allSettled(ordered.slice(0, ESTIMATES).map((s) => quotePlayground(tenantId, s.id, now)));
  return ordered.map((s, i) => {
    const q = i < ESTIMATES ? est[i] : null;
    return { id: s.id, childName: s.child.fullName, bracelet: s.braceletCode, state: sessionState(s, now, rules), remainingMin: Math.ceil(remainingMs(s, now) / 60_000), contractedMinutes: s.contractedMinutes, checkInAt: s.checkInAt, estimateCents: q && q.status === "fulfilled" ? q.value.totalCents : null };
  });
}
