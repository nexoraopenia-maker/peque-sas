import { isAuthorizedCron } from "@/lib/security/cron";
import { slotResponse } from "@/lib/automations/cron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Fase 5. Vercel Cron (GET con Authorization: Bearer CRON_SECRET), UNA vez al día (Vercel Hobby no admite más): mensualidades, cumpleaños, encuestas y (los lunes) reporte semanal al propietario.
 * Idempotente: repetirlo o invocarlo a mano (curl con el CRON_SECRET) no duplica avisos.
 */
export async function GET(req: Request) {
  if (!isAuthorizedCron(req)) return new Response("Unauthorized", { status: 401 });
  return slotResponse("morning");
}
