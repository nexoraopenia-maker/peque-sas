import Link from "next/link";
import { requirePermission } from "@/lib/rbac";
import { applyFamiliesImportAction, discardFamiliesPreviewAction, undoFamiliesImportAction, uploadFamiliesCsvAction } from "@/actions/family-import";
import { getPreview, importsReady, listBatches } from "@/lib/import/service";
import { TEMPLATE_CSV } from "@/lib/import/families";
import { MAX_IMPORT_ROWS } from "@/lib/import/csv";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";

export const dynamic = "force-dynamic";
const when = (d: Date | null) => (d ? d.toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" }) : "—");
const STATUS = { PREVIEW: ["Vista previa", "info"], APPLIED: ["Aplicada", "success"], UNDONE: ["Deshecha", "neutral"] } as const;
const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`;

export default async function FamilyImportPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; batch?: string }> }) {
  const { tenantId } = await requirePermission("families:write");
  const q = await searchParams;
  const ready = await importsReady();
  const [preview, batches] = await Promise.all([q.batch ? getPreview(tenantId, q.batch) : null, listBatches(tenantId)]);
  const canApply = preview?.status === "PREVIEW" && preview.validRows > 0 && preview.newChildren + preview.newGuardians > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Importar familias (CSV)</h1><Link href="/families" className="text-sm underline">← Familias</Link></div>
      <ErrorBanner message={q.e} /><OkBanner message={q.ok} />
      {!ready && <Alert tone="warning" data-testid="import-migration-warning">Falta aplicar la migración <b>0024</b> en la base de datos: la importación aún no está disponible. El resto de Familias funciona con normalidad.</Alert>}

      <section className="space-y-3 rounded-lg border border-border p-4" aria-labelledby="up-h">
        <h2 id="up-h" className="font-semibold">1. Sube tu archivo</h2>
        <p className="text-sm text-muted-foreground">Una fila por menor, con los datos de su apoderado. Columnas: <code>apoderado</code> y <code>menor</code> son obligatorias; opcionales: <code>dni</code>, <code>telefono</code>, <code>correo</code>, <code>fecha_nacimiento</code>, <code>alergias</code>, <code>alertas_medicas</code> y <code>parentesco</code>. Máximo {MAX_IMPORT_ROWS} filas y 1 MB; en Excel o Google Sheets usa «Guardar como CSV UTF-8».
          {" "}<a className="underline" href={templateHref} download="plantilla-familias.csv" data-testid="template-link">Descargar plantilla de ejemplo</a>.</p>
        <form action={uploadFamiliesCsvAction} className="flex flex-wrap items-end gap-3">
          <label className="block space-y-1 text-sm"><span className="font-medium">Archivo CSV</span><input type="file" name="file" accept=".csv,.txt,text/csv" required disabled={!ready} className="block w-full max-w-sm text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-card file:px-3 file:py-2" /></label>
          <Button disabled={!ready}>Revisar archivo</Button>
        </form>
        <p className="text-xs text-muted-foreground">Antes de crear nada verás una vista previa con los errores. Importar <b>no</b> registra consentimiento de marketing, y los apoderados importados quedan autorizados a recoger a sus hijos (como al crear una familia a mano): revísalo en Familias. Tratamos estos datos según la Ley 29733: úsalos solo si cuentas con el consentimiento de las familias.</p>
      </section>

      {preview && (
        <section className="space-y-3 rounded-lg border border-border p-4" aria-labelledby="pv-h" data-testid="import-preview">
          <div className="flex flex-wrap items-center gap-2"><h2 id="pv-h" className="font-semibold">2. Revisa la vista previa</h2><Badge tone={STATUS[preview.status as keyof typeof STATUS]?.[1] ?? "neutral"}>{STATUS[preview.status as keyof typeof STATUS]?.[0] ?? preview.status}</Badge><span className="text-sm text-muted-foreground">{preview.fileName}</span></div>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {([["total", "Filas leídas", preview.totalRows], ["valid", "Filas válidas", preview.validRows], ["errors", "Filas con errores", preview.errorRows], ["skipped", "Filas omitidas (repetidas)", preview.skippedRows],
              ["children", "Menores nuevos", preview.newChildren], ["guardians", "Apoderados nuevos", preview.newGuardians], ["linked", "Apoderados existentes (se vinculan)", preview.linkedGuardians]] as const).map(([key, label, value]) => (
              <div key={key} className="rounded-md border border-border p-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-lg font-semibold" data-testid={`pv-${key}`}>{value}</dd></div>
            ))}
          </dl>
          {preview.errors.length > 0 && (
            <div className="space-y-1" data-testid="import-errors"><h3 className="text-sm font-semibold">Errores y filas omitidas</h3>
              <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-1">Fila</th><th>Qué corregir</th></tr></thead><tbody>{preview.errors.map((e, i) => <tr key={i} className="border-t border-border"><td className="p-1">{e.line}</td><td>{e.message}</td></tr>)}</tbody></table></div>
              <p className="text-xs text-muted-foreground">Corrige el archivo y súbelo de nuevo; las filas con errores no se importan.</p></div>
          )}
          {preview.sample.length > 0 && (
            <div className="space-y-1"><h3 className="text-sm font-semibold">Primeras filas que se importarán</h3>
              <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="import-sample"><thead className="text-left text-muted-foreground"><tr><th className="p-1">Fila</th><th>Apoderado</th><th>DNI</th><th>Teléfono</th><th>Menor</th><th>Nacimiento</th></tr></thead>
                <tbody>{preview.sample.map((r) => <tr key={r.line} className="border-t border-border"><td className="p-1">{r.line}</td><td>{r.guardianName}</td><td>{r.guardianDni ?? "—"}</td><td>{r.guardianPhone ?? "—"}</td><td>{r.childName}</td><td>{r.childBirthDate ?? "—"}</td></tr>)}</tbody></table></div></div>
          )}
          {preview.status === "PREVIEW" && (
            <div className="flex flex-wrap items-center gap-3">
              <form action={applyFamiliesImportAction}><input type="hidden" name="batch" value={preview.id} />
                <ConfirmSubmit message={`Se crearán ${preview.newChildren} menores y ${preview.newGuardians} apoderados. ¿Confirmar la importación?`} disabled={!canApply}>Confirmar importación</ConfirmSubmit></form>
              <form action={discardFamiliesPreviewAction}><input type="hidden" name="batch" value={preview.id} /><Button variant="outline">Descartar</Button></form>
              {!canApply && <span className="text-sm text-warning-fg">No hay nada nuevo que importar.</span>}
            </div>
          )}
        </section>
      )}

      <section className="space-y-2" aria-labelledby="hist-h">
        <h2 id="hist-h" className="font-semibold">Importaciones anteriores</h2>
        {batches.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="no-batches">Aún no hay importaciones.</p> : (
          <ul className="divide-y divide-border rounded-lg border border-border text-sm" data-testid="batch-list">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 p-3" data-testid={`batch-${b.status}`}>
                <span><b>{b.fileName}</b> · {when(b.createdAt)} · {b.by} <Badge tone={STATUS[b.status as keyof typeof STATUS]?.[1] ?? "neutral"}>{STATUS[b.status as keyof typeof STATUS]?.[0] ?? b.status}</Badge>
                  <span className="text-muted-foreground"> · {b.newChildren} menores, {b.newGuardians} apoderados nuevos{b.linkedGuardians ? `, ${b.linkedGuardians} vinculados` : ""}</span></span>
                <span className="flex gap-2">
                  {b.status === "PREVIEW" && <Link className="underline" href={`/families/import?batch=${b.id}`}>Abrir</Link>}
                  {b.status === "APPLIED" && <form action={undoFamiliesImportAction}><input type="hidden" name="batch" value={b.id} /><ConfirmSubmit size="sm" variant="outline" message="Se eliminarán los menores y apoderados que creó esta importación. ¿Deshacer?">Deshacer importación</ConfirmSubmit></form>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
