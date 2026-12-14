"use server";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/rbac";
import { done, doneOk } from "@/lib/utils/flow";
import { audit } from "@/lib/audit";
import { ImportError, applyFamilies, discardPreview, previewFamilies, undoFamilies } from "@/lib/import/service";
import { MAX_IMPORT_BYTES } from "@/lib/import/csv";

const BACK = "/families/import";
const fail = (e: unknown): never => { if (e instanceof ImportError) done(BACK, e.message); throw e; };

/** Importar familias es una acción de familias (families:write, del núcleo): solo propietario, administrador y recepción. */
export async function uploadFamiliesCsvAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) done(BACK, "Elige un archivo CSV");
  if (file.size > MAX_IMPORT_BYTES) done(BACK, "El archivo supera 1 MB");
  if (!/\.(csv|txt)$/i.test(file.name)) done(BACK, "El archivo debe ser .csv (guarda tu hoja de cálculo como «CSV UTF-8»)");
  let id = "";
  try { id = await previewFamilies(tenantId, user.id, file.name, await file.text()); } catch (e) { fail(e); }
  // Sin nombres ni datos de las familias en la auditoría
  await audit({ tenantId, actorId: user.id, action: "family.import.preview", entity: "ImportBatch", entityId: id });
  done(`${BACK}?batch=${encodeURIComponent(id)}`);
}

export async function applyFamiliesImportAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const id = String(form.get("batch") ?? "");
  let r: Awaited<ReturnType<typeof applyFamilies>>;
  try { r = await applyFamilies(tenantId, id); } catch (e) { return fail(e); }
  await audit({ tenantId, actorId: user.id, action: "family.import.apply", entity: "ImportBatch", entityId: id, metadata: { guardians: r.newGuardians, children: r.newChildren, linked: r.linkedGuardians, skipped: r.skipped } });
  revalidatePath("/families"); revalidatePath(BACK);
  doneOk(BACK, `Importación aplicada: ${r.newChildren} menores y ${r.newGuardians} apoderados nuevos${r.linkedGuardians ? `, ${r.linkedGuardians} apoderados existentes vinculados` : ""}${r.skipped ? `, ${r.skipped} filas omitidas` : ""}. Puedes deshacerla mientras nada de lo importado se use.`);
}

export async function discardFamiliesPreviewAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const id = String(form.get("batch") ?? "");
  try { await discardPreview(tenantId, id); } catch (e) { fail(e); }
  await audit({ tenantId, actorId: user.id, action: "family.import.discard", entity: "ImportBatch", entityId: id });
  doneOk(BACK, "Vista previa descartada. No se creó nada.");
}

export async function undoFamiliesImportAction(form: FormData) {
  const { user, tenantId } = await requirePermission("families:write");
  const id = String(form.get("batch") ?? "");
  let r: Awaited<ReturnType<typeof undoFamilies>>;
  try { r = await undoFamilies(tenantId, user.id, id); } catch (e) { return fail(e); }
  await audit({ tenantId, actorId: user.id, action: "family.import.undo", entity: "ImportBatch", entityId: id, metadata: { guardians: r.guardians, children: r.children } });
  revalidatePath("/families"); revalidatePath(BACK);
  doneOk(BACK, `Importación deshecha: se eliminaron ${r.children} menores y ${r.guardians} apoderados que había creado.`);
}
