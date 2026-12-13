import "server-only";
import { ensureSchemaFlags } from "@/lib/db/schema";
import { runSlot } from "./run";
import type { Slot } from "./rules";

/**
 * Respuesta común de los dos cron diarios de automatizaciones (las rutas ya comprobaron el CRON_SECRET).
 * Sin la migración 0021 responde «skipped» con 200 (no es un error: simplemente aún no hay reglas que ejecutar).
 */
export async function slotResponse(slot: Slot): Promise<Response> {
  await ensureSchemaFlags();
  return Response.json(await runSlot(slot));
}
