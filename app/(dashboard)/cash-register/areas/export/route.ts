import { NextResponse } from "next/server";
import { getCurrentUser, userCan } from "@/lib/rbac";
import { areaReport } from "@/lib/pos/report";
import { centsToDecimal, toCsv } from "@/lib/reports/csv";
import { validateRange } from "@/lib/reports/pure";
import { limaDate } from "@/lib/utils/date";

/** CSV de la caja por áreas (ventas, devoluciones, medios, trabajadores y días del rango). Autoriza por rol y módulo en servidor. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !userCan(user, "cash:use")) return new NextResponse("No autorizado", { status: 403 });
  const u = new URL(req.url), today = limaDate();
  const from = u.searchParams.get("from") ?? today, to = u.searchParams.get("to") ?? today;
  const bad = validateRange(from, to);
  if (bad) return new NextResponse(bad, { status: 400 });
  const r = await areaReport(user.tenantId!, from, to);
  const M = centsToDecimal;
  const csv = toCsv([
    ["Caja por áreas", user.tenant?.name ?? ""], ["Desde", from], ["Hasta", to], ["Moneda", "PEN (S/)"], [],
    ["RESUMEN"], ["Ventas", M(r.salesCents)], ["Devoluciones", M(r.refundsCents)], ["Neto", M(r.netCents)], ["Ingresos de efectivo", M(r.deposits)], ["Retiros de efectivo", M(r.withdrawals)], [],
    ["POR ÁREA"], ["Área", "Ventas", "Devoluciones", "Neto", "Operaciones"], ...r.areas.map((a) => [a.label, M(a.salesCents), M(a.refundsCents), M(a.netCents), a.sales]), [],
    ["POR MEDIO DE PAGO"], ["Medio", "Suma en caja como", "Cobrado", "Devuelto"], ...r.methods.map((m) => [m.label, m.base, M(m.cents), M(m.refundsCents)]), [],
    ["POR TRABAJADOR"], ["Trabajador", "Ventas", "Monto"], ...r.workers.map((w) => [w.name, w.sales, M(w.cents)]), [],
    ["POR DÍA"], ["Día", "Ventas", "Devoluciones"], ...r.days.map((d) => [d.day, M(d.salesCents), M(d.refundsCents)]),
  ]);
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="caja-por-areas-${from}_${to}.csv"`, "Cache-Control": "no-store" } });
}
