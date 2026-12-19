"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireModule, requirePermission } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { BillingError } from "@/lib/billing/service";
import { detectImage } from "@/lib/storage/image";
import { readSheet, MAX_SHEET_BYTES } from "@/lib/menu/import-file";
import { createMenuVision, readMenuPhoto } from "@/lib/menu/import-ai";
import { applyMenuImport, importIndex, photoUsage, PHOTO_ACTION } from "@/lib/menu/import-service";
import { finalize, MAX_PHOTO_BYTES, MAX_ROWS, REPLACE_WORD, type AiItem } from "@/lib/menu/import-pure";

/**
 * Importación masiva de la carta. Mismo permiso que el resto de la carta (módulo POS + menu:manage), comprobado en el servidor en CADA acción.
 * El establecimiento sale SIEMPRE de la sesión; nada de lo que manda el navegador decide a qué establecimiento se escribe.
 * Estas acciones no redirigen: devuelven un estado para que la pantalla muestre el resultado o el error en su sitio.
 */
async function guard() { await requireModule("MENU"); return requirePermission("menu:manage"); }

export type SheetState = { ok: true; rows: string[][]; sheet: string | null; format: "xlsx" | "xls" | "csv" } | { ok: false; error: string };
export async function readMenuSheetAction(form: FormData): Promise<SheetState> {
  await guard();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Elige un archivo Excel (.xlsx, .xls) o CSV" };
  if (!/\.(xlsx|xls|csv|txt)$/i.test(file.name)) return { ok: false, error: "Formato no admitido: sube un archivo .xlsx, .xls o .csv" };
  if (file.size > MAX_SHEET_BYTES) return { ok: false, error: "El archivo supera 900 KB: guarda solo la hoja de la carta o divídelo en varios archivos" };
  return readSheet(new Uint8Array(await file.arrayBuffer()), file.name);
}

export type PhotoState = { ok: true; items: AiItem[]; warning: string | null; remaining: { hour: number; day: number } } | { ok: false; error: string };
export async function readMenuPhotoAction(form: FormData): Promise<PhotoState> {
  const { user, tenantId } = await guard();
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Toma o elige una foto de la carta" };
  if (file.size > MAX_PHOTO_BYTES) return { ok: false, error: "La foto es demasiado pesada (máx. 950 KB después de reducirla). Prueba con otra foto." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detectImage(bytes);
  if (!kind) return { ok: false, error: "Solo se aceptan fotos JPG, PNG o WebP" };
  const u = await photoUsage(tenantId);
  if (u.perHour === 0 || u.perDay === 0) return { ok: false, error: "La lectura de cartas por foto está desactivada en este sistema. Usa la importación por Excel." };
  if (u.hour >= u.perHour) return { ok: false, error: `Llegaste al límite de ${u.perHour} lecturas por foto por hora. Inténtalo más tarde o usa Excel.` };
  if (u.day >= u.perDay) return { ok: false, error: `Llegaste al límite de ${u.perDay} lecturas por foto por día. Inténtalo mañana o usa Excel.` };
  const vision = createMenuVision();
  if (vision) await audit({ tenantId, actorId: user.id, action: PHOTO_ACTION, entity: "MenuSettings", entityId: tenantId, metadata: { bytes: bytes.length, mime: kind.mime } });   // cada intento cuenta para el límite
  const r = await readMenuPhoto({ data: Buffer.from(bytes).toString("base64"), mime: kind.mime }, vision);
  if (r.usage) await audit({ tenantId, actorId: user.id, action: `${PHOTO_ACTION}.result`, entity: "MenuSettings", entityId: tenantId, metadata: { ok: r.ok, code: r.ok ? "OK" : r.code, items: r.ok ? r.items.length : 0, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, model: r.usage.model } });
  if (!r.ok) return { ok: false, error: r.error };
  const after = vision ? 1 : 0;
  return { ok: true, items: r.items, warning: r.warning, remaining: { hour: Math.max(0, u.perHour - u.hour - after), day: Math.max(0, u.perDay - u.day - after) } };
}

const Row = z.object({
  key: z.string().max(40), name: z.string().max(400), category: z.string().max(400), price: z.string().max(40),
  description: z.string().max(2000), available: z.boolean(),
});
const Payload = z.object({
  mode: z.enum(["merge", "replace"]), source: z.enum(["excel", "photo"]),
  confirm: z.string().max(40).optional(), expectRetire: z.number().int().min(0).max(100_000).optional(),
  rows: z.array(Row).min(1).max(MAX_ROWS),
});
export type ApplyState = { ok: true; created: number; updated: number; unchanged: number; retired: number; categoriesCreated: number } | { ok: false; error: string };

export async function applyMenuImportAction(input: unknown): Promise<ApplyState> {
  const { user, tenantId } = await guard();
  const p = Payload.safeParse(input);
  if (!p.success) return { ok: false, error: `Datos inválidos: revisa la tabla (máx. ${MAX_ROWS} productos)` };
  const { mode, source, rows } = p.data;
  if (mode === "replace" && (p.data.confirm ?? "").trim().toUpperCase() !== REPLACE_WORD) return { ok: false, error: `Para reemplazar la carta completa escribe ${REPLACE_WORD} y confirma` };
  if (mode === "replace" && p.data.expectRetire === undefined) return { ok: false, error: "Falta confirmar cuántos platos se retirarán" };
  const idx = await importIndex(tenantId);
  if (!idx.ready) return { ok: false, error: "Faltan migraciones de la carta o del catálogo en la base de datos" };
  const f = finalize(rows, new Map(idx.existing));
  if (!f.ok) return f;
  let r: Awaited<ReturnType<typeof applyMenuImport>>;
  try { r = await applyMenuImport(tenantId, user.id, f.rows, { mode, expectRetire: p.data.expectRetire }); }
  catch (e) { if (e instanceof BillingError) return { ok: false, error: e.message }; throw e; }
  // Solo conteos e ids en la auditoría (sin nombres ni precios)
  await audit({ tenantId, actorId: user.id, action: mode === "replace" ? "menu.import.replace" : "menu.import.merge", entity: "MenuSettings", entityId: tenantId,
    metadata: { source, rows: rows.length, created: r.created, updated: r.updated, unchanged: r.unchanged, retired: r.retired, categoriesCreated: r.categoriesCreated, retiredIds: r.retiredIds.join(",").slice(0, 4000) || null } });
  for (const path of ["/menu", "/products", "/pos", "/kitchen"]) revalidatePath(path);
  return { ok: true, created: r.created, updated: r.updated, unchanged: r.unchanged, retired: r.retired, categoriesCreated: r.categoriesCreated };
}
