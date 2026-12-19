import { NextResponse } from "next/server";
import { getCurrentUser, userCan } from "@/lib/rbac";
import { templateCsv, templateXlsx } from "@/lib/menu/import-file";
import { downloadHeaders } from "@/lib/utils/download";

/** Plantilla de ejemplo para importar la carta (?f=csv para CSV; por defecto Excel). Mismo permiso que la carta; no contiene datos del establecimiento. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user || !user.tenantId || !userCan(user, "menu:manage")) return new NextResponse("No autorizado", { status: 403 });
  if (new URL(req.url).searchParams.get("f") === "csv") {
    return new NextResponse(templateCsv(), { headers: downloadHeaders("plantilla-carta.csv", "text/csv; charset=utf-8") });
  }
  return new NextResponse(Buffer.from(templateXlsx()), { headers: downloadHeaders("plantilla-carta.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") });
}
