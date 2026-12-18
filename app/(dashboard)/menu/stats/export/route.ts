import { NextResponse } from "next/server";
import { getCurrentUser, userCan } from "@/lib/rbac";
import { foodReport } from "@/lib/menu/report";
import { centsToDecimal, toCsv } from "@/lib/reports/csv";
import { validateRange } from "@/lib/reports/pure";
import { limaDate } from "@/lib/utils/date";

/** CSV de las estadísticas de Food Experience. Autoriza por permiso y módulo (POS) en servidor; solo lee datos del establecimiento de la sesión. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !user.tenantId || !userCan(user, "menu:manage")) return new NextResponse("No autorizado", { status: 403 });
  const u = new URL(req.url), today = limaDate();
  const from = u.searchParams.get("from") ?? `${today.slice(0, 7)}-01`, to = u.searchParams.get("to") ?? today;
  const bad = validateRange(from, to);
  if (bad) return new NextResponse(bad, { status: 400 });
  const r = await foodReport(user.tenantId, from, to);
  const M = centsToDecimal;
  const csv = toCsv([
    ["Food Experience", user.tenant?.name ?? ""], ["Desde", from], ["Hasta", to], ["Moneda", "PEN (S/)"], ["Nota", "Valor pedido = lo que valían los platos al pedirlos; NO es lo cobrado"], [],
    ["RESUMEN"], ["Comandas con platos armados", r.totals.orders], ["Platos armados", r.totals.units], ["Valor pedido", M(r.totals.valueCents)], ["Extras de pago", M(r.totals.extrasCents)], ["Pedidos QR sin confirmar", r.pendingQr], [],
    ["POR CANAL"], ["Canal", "Comandas", "Platos", "Valor pedido"], ...r.channels.map((c) => [c.label, c.orders, c.units, M(c.valueCents)]), [],
    ["POR TIPO DE PLATO"], ["Tipo", "Platos", "Valor pedido"], ...r.templates.map((t) => [t.label, t.units, M(t.valueCents)]), [],
    ["PLATOS"], ["Plato", "Unidades", "Valor pedido", "Extras"], ...r.dishes.map((d) => [d.name, d.units, M(d.valueCents), M(d.extrasCents)]), [],
    ["OPCIONES"], ["Grupo", "Opción", "Veces", "Extras"], ...r.options.map((o) => [o.group, o.name, o.units, M(o.extrasCents)]), [],
    ["QUITADOS"], ["Ingrediente", "Veces"], ...r.removals.map((x) => [x.name, x.units]), [],
    ["INSUMOS CONSUMIDOS"], ["Insumo", "Cantidad", "Unidad", "Costo estimado"], ...r.consumption.map((c) => [c.name, c.quantity, c.unit, c.costCents === null ? "sin costo" : M(c.costCents)]),
  ]);
  return new NextResponse(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="food-experience-${from}_${to}.csv"`, "Cache-Control": "no-store" } });
}
