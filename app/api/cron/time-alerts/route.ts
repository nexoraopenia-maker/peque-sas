import { isAuthorizedCron } from "@/lib/security/cron";
import { ensureSchemaFlags } from "@/lib/db/schema";
import { runTimeAlerts } from "@/lib/automations/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Fase 5, regla «faltan N minutos». Necesita invocarse cada pocos minutos, algo que Vercel Hobby NO permite (solo tareas diarias; un cron más
 * frecuente hace fallar el despliegue). Por eso NO está en vercel.json: está en vercel.pro.json (cada 5 minutos) para cuando se contrate Pro, y
 * mientras tanto se puede invocar a mano o desde un programador externo con `Authorization: Bearer <CRON_SECRET>`. Idempotente: cada sesión avisa
 * una sola vez por destinatario y por tiempo contratado.
 */
export async function GET(req: Request) {
  if (!isAuthorizedCron(req)) return new Response("Unauthorized", { status: 401 });
  await ensureSchemaFlags();
  return Response.json(await runTimeAlerts());
}
