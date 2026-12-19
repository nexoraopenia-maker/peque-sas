"use client";
import * as React from "react";
import Link from "next/link";
import { Camera, Download, FileSpreadsheet, ImagePlus, Plus, Sparkles, Trash2, Upload } from "lucide-react";
import { applyMenuImportAction, readMenuPhotoAction, readMenuSheetAction, type ApplyState } from "@/actions/menu-import";
import {
  buildDrafts, checkRows, draftsFromAi, FIELD_LABEL, FIELDS, guessMapping, MAX_PHOTO_BYTES, MAX_ROWS, newKey, PHOTO_MAX_SIDE, REPLACE_WORD, retiredBy,
  type DraftRow, type Mapping,
} from "@/lib/menu/import-pure";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

type Source = "excel" | "photo";
type Sheet = { rows: string[][]; name: string | null; format: string; file: string };
const col = (i: number) => { let s = "", n = i + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const SHEET_ACCEPT = ".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv";

/** Reduce la foto en el navegador (lado mayor 1568 px, JPEG) para subirla rápido y por debajo del límite. Respeta la orientación de la cámara. */
async function shrinkPhoto(file: File): Promise<{ blob: Blob; small: boolean }> {
  let src: ImageBitmap | HTMLImageElement;
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch {
    src = await new Promise<HTMLImageElement>((ok, fail) => { const img = new Image(); const url = URL.createObjectURL(file); img.onload = () => { URL.revokeObjectURL(url); ok(img); }; img.onerror = () => { URL.revokeObjectURL(url); fail(new Error("decode")); }; img.src = url; });
  }
  const w = src.width, h = src.height;
  if (!w || !h) throw new Error("decode");
  const s = Math.min(1, PHOTO_MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * s)); canvas.height = Math.max(1, Math.round(h * s));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  if ("close" in src) src.close();
  for (const q of [0.85, 0.72, 0.6, 0.5]) {
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", q));
    if (blob && blob.size <= MAX_PHOTO_BYTES) return { blob, small: Math.max(w, h) < 700 };
  }
  throw new Error("big");
}

export function MenuImporter({ existing, published, ai }: {
  existing: [string, "carta" | "other"][]; published: { key: string; name: string }[];
  ai: { enabled: boolean; configured: boolean; remainingHour: number; remainingDay: number };
}) {
  const [tab, setTab] = React.useState<Source>("excel");
  const [sheet, setSheet] = React.useState<Sheet | null>(null);
  const [mapping, setMapping] = React.useState<Mapping | null>(null);
  const [hasHeader, setHasHeader] = React.useState(true);
  const [rows, setRows] = React.useState<DraftRow[]>([]);
  const [source, setSource] = React.useState<Source | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [photo, setPhoto] = React.useState<{ blob: Blob; url: string; small: boolean } | null>(null);
  const [quota, setQuota] = React.useState({ hour: ai.remainingHour, day: ai.remainingDay });
  const [onlyProblems, setOnlyProblems] = React.useState(false);
  const [mode, setMode] = React.useState<"merge" | "replace">("merge");
  const [ack, setAck] = React.useState(false);
  const [word, setWord] = React.useState("");
  const [result, setResult] = React.useState<Extract<ApplyState, { ok: true }> | null>(null);
  const [busy, setBusy] = React.useState<null | "sheet" | "photo" | "save">(null);

  const existingMap = React.useMemo(() => new Map(existing), [existing]);
  const checks = React.useMemo(() => checkRows(rows, existingMap), [rows, existingMap]);
  const counts = React.useMemo(() => ({ new: checks.filter((c) => c.status === "new").length, update: checks.filter((c) => c.status === "update").length, blocked: checks.filter((c) => c.status === "blocked").length }), [checks]);
  const retire = React.useMemo(() => { const keys = retiredBy(published.map((p) => p.key), rows); const left = new Set(keys); return published.filter((p) => left.has(p.key)); }, [published, rows]);
  const categories = React.useMemo(() => [...new Set(rows.map((r) => r.category.trim()).filter(Boolean))].sort(), [rows]);
  React.useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const startOver = (next: Source) => {
    if (rows.length && source !== next && !window.confirm("Se descartará la lista que estás revisando. ¿Continuar?")) return false;
    if (source !== next) { setRows([]); setSheet(null); setMapping(null); }
    setResult(null); setError(null); setNotice(null); setMode("merge"); setAck(false); setWord("");
    return true;
  };

  // ---------- Excel / CSV ----------
  async function onSheet(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file || !startOver("excel")) return;
    setBusy("sheet");
    try {
      const fd = new FormData(); fd.set("file", file);
      const r = await readMenuSheetAction(fd);
      if (!r.ok) { setError(r.error); return; }
      const g = guessMapping(r.rows);
      setSheet({ rows: r.rows, name: r.sheet, format: r.format, file: file.name });
      setMapping(g.mapping); setHasHeader(g.hasHeader); setSource("excel");
      const drafts = buildDrafts(r.rows, g.mapping, g.hasHeader);
      setRows(drafts);
      if (g.mapping.name < 0 || g.mapping.price < 0) setNotice("No reconocimos todas las columnas: elige abajo cuál es el Nombre y cuál el Precio.");
      else if (drafts.length > MAX_ROWS) setError(`El archivo tiene ${drafts.length} productos: el máximo por importación es ${MAX_ROWS}.`);
    } catch { setError("No se pudo subir el archivo. Revisa tu conexión e inténtalo de nuevo."); }
    finally { setBusy(null); }
  }
  function remap(next: Mapping, header: boolean) {
    if (!sheet) return;
    setMapping(next); setHasHeader(header); setRows(buildDrafts(sheet.rows, next, header)); setNotice(null);
  }

  // ---------- Foto ----------
  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    setError(null); setNotice(null); setResult(null);
    if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) { setError("Elige una imagen (JPG, PNG o WebP)"); return; }
    try {
      const s = await shrinkPhoto(file);
      if (photo) URL.revokeObjectURL(photo.url);
      setPhoto({ blob: s.blob, url: URL.createObjectURL(s.blob), small: s.small });
    } catch { setError("No se pudo abrir la foto. Usa una imagen JPG, PNG o WebP (o toma la foto de nuevo)."); }
  }
  async function readPhoto() {
    if (!photo) return;
    if (source === "excel" && !startOver("photo")) return;
    setBusy("photo"); setError(null); setNotice(null);
    try {
      const fd = new FormData(); fd.set("photo", new File([photo.blob], "carta.jpg", { type: "image/jpeg" }));
      const r = await readMenuPhotoAction(fd);
      if (!r.ok) { setError(r.error); return; }
      const drafts = draftsFromAi(r.items);
      setRows((prev) => (source === "photo" ? [...prev, ...drafts] : drafts).slice(0, MAX_ROWS));
      setSource("photo"); setQuota(r.remaining);
      setNotice(`Se leyeron ${drafts.length} productos. Revísalos con calma: la IA puede equivocarse en nombres o precios.${r.warning ? ` ${r.warning}` : ""}`);
      URL.revokeObjectURL(photo.url); setPhoto(null);
    } catch { setError("No se pudo enviar la foto. Revisa tu conexión e inténtalo de nuevo."); }
    finally { setBusy(null); }
  }

  // ---------- Tabla ----------
  const edit = (key: string, patch: Partial<DraftRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, note: "available" in patch ? undefined : r.note } : r)));
  const remove = (key: string) => setRows((rs) => rs.filter((r) => r.key !== key));
  const addRow = () => setRows((rs) => [...rs, { key: newKey(), name: "", category: rs.at(-1)?.category ?? "", price: "", description: "", available: true }]);
  const visible = rows.map((r, i) => ({ r, c: checks[i]!, i })).filter((x) => !onlyProblems || x.c.errors.length > 0 || x.c.warnings.length > 0);

  // ---------- Guardar ----------
  const canSave = rows.length > 0 && rows.length <= MAX_ROWS && counts.blocked === 0 && (mode === "merge" || (ack && word.trim().toUpperCase() === REPLACE_WORD));
  async function save() {
    if (!canSave || !source) return;
    if (mode === "replace" && !window.confirm(`Última confirmación: la carta quedará con ${rows.length} productos y se retirarán ${retire.length} platos publicados (se ocultan y desactivan; no se borran). ¿Reemplazar la carta completa?`)) return;
    setBusy("save"); setError(null);
    try {
      const r = await applyMenuImportAction({ mode, source, rows: rows.map(({ key, name, category, price, description, available }) => ({ key, name, category, price, description, available })), ...(mode === "replace" ? { confirm: word, expectRetire: retire.length } : {}) });
      if (!r.ok) { setError(r.error); return; }
      setResult(r); setRows([]); setSheet(null); setMapping(null); setSource(null); setNotice(null); setAck(false); setWord(""); setMode("merge");
    } catch { setError("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo: no se guardó nada a medias."); }
    finally { setBusy(null); }
  }

  return (
    <div className="space-y-5" data-testid="menu-importer">
      <div role="tablist" aria-label="Cómo importar" className="flex gap-1 border-b border-border">
        {([{ key: "excel", label: "Excel o CSV", icon: FileSpreadsheet }, { key: "photo", label: "Foto de la carta (IA)", icon: Camera }] as const).map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} data-testid={`import-tab-${t.key}`} onClick={() => setTab(t.key)}
            className={cn("-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium", tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="size-4" aria-hidden />{t.label}
          </button>
        ))}
      </div>

      {tab === "excel" ? (
        <section className="space-y-4 rounded-xl border border-border p-4" aria-label="Importar desde Excel">
          <div className="flex flex-wrap items-center gap-2">
            <label className={cn("relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground", busy && "pointer-events-none opacity-50")}>
              <Upload className="size-4" aria-hidden />{busy === "sheet" ? "Leyendo archivo…" : "Subir Excel o CSV"}
              <input type="file" accept={SHEET_ACCEPT} className="sr-only" onChange={onSheet} disabled={!!busy} data-testid="sheet-input" />
            </label>
            <Link href="/menu/import/plantilla" prefetch={false} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-muted" data-testid="template-xlsx"><Download className="size-4" aria-hidden />Plantilla Excel</Link>
            <Link href="/menu/import/plantilla?f=csv" prefetch={false} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-muted"><Download className="size-4" aria-hidden />Plantilla CSV</Link>
          </div>
          <p className="text-xs text-muted-foreground">Columnas: <b>Nombre</b>, <b>Categoría</b>, <b>Precio</b>, Descripción (opcional) y Disponible (Sí/No). Si usas tu propio Excel, elige abajo qué columna es cada cosa. Una fila con solo un texto (por ejemplo «BEBIDAS») se toma como título de sección. Máximo {MAX_ROWS} productos y 900 KB.</p>
          {sheet && mapping && (
            <div className="space-y-3 rounded-lg bg-muted/40 p-3" data-testid="mapping">
              <p className="text-sm"><b>{sheet.file}</b>{sheet.name ? ` · hoja «${sheet.name}»` : ""} · {sheet.rows.length} filas. ¿Qué columna es cada dato?</p>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {FIELDS.map((f) => (
                  <Field key={f} label={`${FIELD_LABEL[f]}${f === "name" || f === "price" ? " *" : ""}`}>
                    <Select value={mapping[f]} onChange={(e) => remap({ ...mapping, [f]: Number(e.target.value) }, hasHeader)} data-testid={`map-${f}`}>
                      <option value={-1}>— Ninguna —</option>
                      {(sheet.rows[0] ?? []).map((h, i) => <option key={i} value={i}>{`Columna ${col(i)}${hasHeader && h ? `: ${h.slice(0, 30)}` : ""}`}</option>)}
                    </Select>
                  </Field>
                ))}
              </div>
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={hasHeader} onChange={(e) => remap(mapping, e.target.checked)} />La primera fila tiene los títulos de las columnas</label>
              <p className="text-xs text-muted-foreground">Cambiar las columnas vuelve a armar la tabla (se pierden las correcciones hechas abajo).</p>
            </div>
          )}
        </section>
      ) : (
        <section className="space-y-4 rounded-xl border border-border p-4" aria-label="Importar desde una foto">
          {!ai.enabled ? (
            <Alert tone="warning" data-testid="ai-disabled">{ai.configured ? "La lectura por foto está desactivada en este sistema." : "La lectura de cartas por foto aún no está configurada (falta la clave de IA del sistema)."} Mientras tanto usa la importación por Excel.</Alert>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <label className={cn("relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground", busy && "pointer-events-none opacity-50")}>
                  <Camera className="size-4" aria-hidden />Tomar foto
                  <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} disabled={!!busy} data-testid="photo-camera" />
                </label>
                <label className={cn("relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border px-4 text-sm hover:bg-muted", busy && "pointer-events-none opacity-50")}>
                  <ImagePlus className="size-4" aria-hidden />Elegir de la galería
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/*" className="sr-only" onChange={onPhoto} disabled={!!busy} data-testid="photo-input" />
                </label>
                <span className="text-xs text-muted-foreground" data-testid="ai-quota">Te quedan {Math.min(quota.hour, quota.day)} lecturas esta hora ({quota.day} hoy).</span>
              </div>
              <p className="text-xs text-muted-foreground">Consejos: carta completa y de frente, buena luz, sin reflejos. Si la carta tiene varias páginas, lee una foto por página: los productos se van sumando a la misma lista. La foto no se guarda.</p>
              {photo && (
                <div className="flex flex-wrap items-end gap-3" data-testid="photo-preview">
                  {/* eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:) */}
                  <img src={photo.url} alt="Foto de la carta a leer" className="max-h-56 rounded-lg border border-border object-contain" />
                  <div className="space-y-2">
                    {photo.small && <p className="text-xs text-warning-fg">La foto es pequeña: puede que no se lean bien los precios.</p>}
                    <Button type="button" onClick={readPhoto} disabled={!!busy || Math.min(quota.hour, quota.day) <= 0} data-testid="photo-read" className="min-h-11">
                      <Sparkles aria-hidden />{busy === "photo" ? "Leyendo la carta… (hasta 1 minuto)" : rows.length && source === "photo" ? "Leer y agregar a la lista" : "Leer carta con IA"}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <div aria-live="polite" className="space-y-2">
        {error && <Alert tone="danger" data-testid="import-error">{error}</Alert>}
        {notice && <Alert tone="info" data-testid="import-notice">{notice}</Alert>}
        {result && (
          <Alert tone="success" data-testid="import-result">
            Carta guardada: {result.created} productos nuevos, {result.updated} actualizados{result.unchanged ? `, ${result.unchanged} sin cambios` : ""}{result.categoriesCreated ? `, ${result.categoriesCreated} categorías nuevas` : ""}{result.retired ? `, ${result.retired} platos retirados de la carta` : ""}.{" "}
            <Link href="/menu" className="font-medium underline">Ver la carta</Link>
          </Alert>
        )}
      </div>

      {rows.length > 0 && (
        <section className="space-y-3" aria-label="Vista previa" data-testid="import-preview">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Vista previa · {rows.length} productos</h2>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone="success" data-testid="count-new">{counts.new} nuevos</Badge>
              <Badge tone="info" data-testid="count-update">{counts.update} actualizan</Badge>
              {counts.blocked > 0 && <Badge tone="danger" data-testid="count-blocked">{counts.blocked} con errores</Badge>}
              <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />Solo filas con problemas</label>
            </div>
          </div>
          <datalist id="import-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          <div className="relative overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="w-10 p-2">#</th><th className="p-2">Nombre</th><th className="p-2">Categoría</th><th className="w-32 p-2">Precio (S/)</th><th className="p-2">Descripción</th><th className="w-20 p-2 text-center">Disponible</th><th className="w-14 p-2"><span className="sr-only">Borrar</span></th></tr>
              </thead>
              <tbody>
                {visible.map(({ r, c, i }) => {
                  const priceBad = c.errors.some((x) => /precio/i.test(x)), nameBad = c.errors.some((x) => /nombre|duplicado|insumo/i.test(x));
                  return (
                    <React.Fragment key={r.key}>
                      <tr className={cn("border-t border-border align-top", c.errors.length && "bg-danger/5")} data-testid="import-row" data-status={c.status}>
                        <td className="p-2 pt-4 text-xs text-muted-foreground">{i + 1}</td>
                        <td className="p-2"><span id={`imp-${r.key}-name`} className="sr-only">Nombre, fila {i + 1}</span><Input value={r.name} onChange={(e) => edit(r.key, { name: e.target.value })} aria-labelledby={`imp-${r.key}-name`} aria-invalid={nameBad || undefined} className="font-semibold" data-testid="cell-name" /></td>
                        <td className="p-2"><span id={`imp-${r.key}-cat`} className="sr-only">Categoría, fila {i + 1}</span><Input value={r.category} list="import-categories" onChange={(e) => edit(r.key, { category: e.target.value })} aria-labelledby={`imp-${r.key}-cat`} /></td>
                        <td className="p-2"><span id={`imp-${r.key}-price`} className="sr-only">Precio, fila {i + 1}</span><Input value={r.price} inputMode="decimal" onChange={(e) => edit(r.key, { price: e.target.value })} aria-labelledby={`imp-${r.key}-price`} aria-invalid={priceBad || undefined} data-testid="cell-price" /></td>
                        <td className="p-2"><span id={`imp-${r.key}-desc`} className="sr-only">Descripción, fila {i + 1}</span><Input value={r.description} onChange={(e) => edit(r.key, { description: e.target.value })} aria-labelledby={`imp-${r.key}-desc`} /></td>
                        <td className="p-2 text-center"><span id={`imp-${r.key}-avail`} className="sr-only">Disponible, fila {i + 1}</span><input type="checkbox" className="mt-3 size-5" checked={r.available} onChange={(e) => edit(r.key, { available: e.target.checked })} aria-labelledby={`imp-${r.key}-avail`} /></td>
                        <td className="p-2"><Button type="button" variant="ghost" size="icon" onClick={() => remove(r.key)} aria-label={`Borrar fila ${i + 1}`} data-testid="row-delete"><Trash2 aria-hidden /></Button></td>
                      </tr>
                      {(c.errors.length > 0 || c.warnings.length > 0 || c.status === "update") && (
                        <tr className={cn(c.errors.length && "bg-danger/5")}>
                          <td />
                          <td colSpan={6} className="px-2 pb-2 text-xs" data-testid="row-messages">
                            {c.errors.map((x) => <span key={x} className="mr-3 inline-block font-medium text-danger-fg">✕ {x}</span>)}
                            {c.status === "update" && <span className="mr-3 inline-block text-info-fg">↻ Ya existe: se actualizará</span>}
                            {c.warnings.map((x) => <span key={x} className="mr-3 inline-block text-warning-fg">⚠ {x}</span>)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Button type="button" variant="outline" onClick={addRow} disabled={rows.length >= MAX_ROWS} className="min-h-11"><Plus aria-hidden />Agregar fila</Button>

          <fieldset className="space-y-3 rounded-xl border border-border p-4" data-testid="import-mode">
            <legend className="px-1 font-semibold">¿Cómo guardar?</legend>
            <label className="flex min-h-11 items-start gap-3 text-sm"><input type="radio" name="mode" className="mt-1 size-5" checked={mode === "merge"} onChange={() => setMode("merge")} data-testid="mode-merge" />
              <span><b>Agregar a la carta actual</b><span className="block text-muted-foreground">Crea los productos nuevos y actualiza precio, categoría, descripción y disponibilidad de los que ya existen con el mismo nombre. No duplica ni retira nada.</span></span></label>
            <label className="flex min-h-11 items-start gap-3 text-sm"><input type="radio" name="mode" className="mt-1 size-5" checked={mode === "replace"} onChange={() => setMode("replace")} data-testid="mode-replace" />
              <span><b>Reemplazar carta completa</b><span className="block text-muted-foreground">Igual que agregar y, además, retira de la carta los platos publicados que no estén en esta lista (se ocultan y desactivan; no se borran: las ventas y el historial se conservan y puedes reactivarlos desde Inventario).</span></span></label>
            {mode === "replace" && (
              <div className="space-y-3 rounded-lg border border-danger/40 bg-danger/5 p-3" data-testid="replace-confirm">
                <p className="text-sm font-medium">Se retirarán <b data-testid="retire-count">{retire.length}</b> platos publicados{retire.length ? ":" : "."}</p>
                {retire.length > 0 && <p className="text-xs text-muted-foreground">{retire.slice(0, 30).map((p) => p.name).join(" · ")}{retire.length > 30 ? ` y ${retire.length - 30} más` : ""}</p>}
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="replace-ack" />Entiendo que la carta quedará solo con los productos de esta lista</label>
                <Field label={`Escribe ${REPLACE_WORD} para confirmar`}><Input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" autoCapitalize="characters" className="max-w-xs" data-testid="replace-word" /></Field>
              </div>
            )}
            {counts.blocked > 0 && <p className="text-sm text-danger-fg">Corrige o borra las {counts.blocked} filas con errores para poder guardar.</p>}
            <Button type="button" onClick={save} disabled={!canSave || !!busy} variant={mode === "replace" ? "destructive" : "default"} className="min-h-11" data-testid="import-save">
              {busy === "save" ? "Guardando…" : mode === "replace" ? `Reemplazar carta (${rows.length} productos)` : `Guardar en la carta (${rows.length} productos)`}
            </Button>
          </fieldset>
        </section>
      )}
    </div>
  );
}
