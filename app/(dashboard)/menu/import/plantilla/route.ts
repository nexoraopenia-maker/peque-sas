import { NextResponse } from "next/server";
import { getCurrentUser, userCan } from "@/lib/rbac";
import { templateCsv, templateXlsx } from "@/lib/menu/import-file";

/** Plantilla de ejemplo para importar la carta (?f=csv para CSV; por defecto Excel). Mismo permiso que la carta; no contiene datos del establecimiento. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !user.tenantId || !userCan(user, "menu:manage")) return new NextResponse("No autorizado", { status: 403 });
  if (new URL(req.url).searchParams.get("f") === "csv") {
    return new NextResponse(templateCsv(), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="plantilla-carta.csv"', "Cache-Control": "no-store" } });
  }
  return new NextResponse(Buffer.from(templateXlsx()), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="plantilla-carta.xlsx"', "Cache-Control": "no-store" } });
}
