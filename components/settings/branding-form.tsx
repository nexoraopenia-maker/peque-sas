"use client";
/* eslint-disable @next/next/no-img-element -- logo propio (ruta privada, URL https elegida por el dueño o vista previa local) */
import * as React from "react";
import { ImageUp, Link2, RotateCcw, Trash2 } from "lucide-react";
import { removeLogoAction, resetBrandColorsAction, saveBrandColorsAction, setLogoUrlAction, uploadLogoAction } from "@/actions/branding";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { brandTheme } from "@/lib/branding/colors";

const DEFAULT_PRIMARY = "#c2410c", DEFAULT_ACCENT = "#f59e0b";
const MAX = 150 * 1024;

/** Reduce el logo en el navegador (máx. 512 px, WebP; si aún pesa, baja la calidad) para guardarlo ligero en la base sin depender de S3. */
async function optimize(file: File): Promise<{ blob: Blob; note: string }> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("No se pudo leer la imagen: usa PNG, JPG o WebP");
  const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  for (const q of [0.9, 0.8, 0.7, 0.55, 0.4]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
    if (blob && blob.type === "image/webp" && blob.size <= MAX) return { blob, note: `${canvas.width}×${canvas.height} px · ${Math.ceil(blob.size / 1024)} KB (WebP)` };
  }
  const png = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
  if (png && png.size <= MAX) return { blob: png, note: `${canvas.width}×${canvas.height} px · ${Math.ceil(png.size / 1024)} KB (PNG)` };
  throw new Error("No se pudo dejar el logo por debajo de 150 KB: usa una imagen más simple");
}

function BrandPreview({ dark, t, preview, tenantName }: { dark: boolean; t: ReturnType<typeof brandTheme>; preview: string | null; tenantName: string }) {
  const v = dark ? t.dark : t.light;
  return (
    <div className={`${dark ? "bg-[#1f1a16] text-[#f5efe6]" : "bg-[#fbf8f2] text-[#2b2118]"} overflow-hidden rounded-xl border border-border text-sm`} data-testid={dark ? "brand-preview-dark" : "brand-preview-light"}>
      <div className="flex">
        <div className={`w-28 space-y-1 p-2 ${dark ? "bg-[#26201b]" : "bg-[#f6f0e6]"}`}>
          <div className="flex items-center gap-1.5 pb-1">{preview ? <img src={preview} alt="" referrerPolicy="no-referrer" className="size-6 rounded object-contain" /> : <span className="size-6 rounded" style={{ background: v.primary }} />}<span className="truncate text-[10px] font-bold">{tenantName}</span></div>
          <div className="rounded px-1.5 py-1 text-[10px] font-semibold" style={{ background: `color-mix(in oklab, ${t.accent} ${dark ? 26 : 16}%, ${dark ? "#26201b" : "#f6f0e6"})` }}>Ludoteca</div>
          <div className="px-1.5 text-[10px] opacity-80">Caja</div><div className="px-1.5 text-[10px] opacity-80">Reservas</div>
        </div>
        <div className="flex-1 space-y-2 p-3">
          <p className="font-semibold">{dark ? "Tema oscuro" : "Tema claro"}</p>
          <button type="button" className="rounded-lg px-3 py-1.5 text-xs font-semibold" style={{ background: v.primary, color: v.text }}>Registrar ingreso</button>
          <p className="text-xs">Un <span className="font-semibold underline" style={{ color: v.primary }}>enlace</span> y un <span className="rounded px-1" style={{ background: `color-mix(in oklab, ${t.accent} ${dark ? 22 : 12}%, transparent)` }}>resaltado</span>.</p>
        </div>
      </div>
    </div>
  );
}

export function BrandingForm({ primary, accent, logoSrc, tenantName, ready, hint }: { primary: string | null; accent: string | null; logoSrc: string | null; tenantName: string; ready: boolean; hint: string | null }) {
  const [p, setP] = React.useState(primary ?? DEFAULT_PRIMARY);
  const [a, setA] = React.useState(accent ?? DEFAULT_ACCENT);
  const [preview, setPreview] = React.useState<string | null>(logoSrc);
  const [note, setNote] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const fileForm = React.useRef<HTMLFormElement>(null);
  const t = brandTheme(p, a);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; setErr(null); setNote(null);
    if (!f) return;
    setBusy(true);
    try {
      const { blob, note } = await optimize(f);
      const url = URL.createObjectURL(blob); setPreview(url); setNote(note);
      const fd = new FormData(); fd.set("logo", new File([blob], blob.type === "image/png" ? "logo.png" : "logo.webp", { type: blob.type }));
      await uploadLogoAction(fd);
    } catch (x) {
      if (x && typeof x === "object" && "digest" in x) throw x;      // redirección de Next tras guardar
      setErr(x instanceof Error ? x.message : "No se pudo procesar la imagen");
    } finally { setBusy(false); fileForm.current?.reset(); }
  };


  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
      <div className="space-y-6">
        {!ready && hint && <Alert tone="warning">{hint}</Alert>}
        <section className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="logo-title">
          <h2 id="logo-title" className="font-semibold">Logo</h2>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex size-24 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted" data-testid="logo-preview">{preview ? <img src={preview} alt={`Logo de ${tenantName}`} referrerPolicy="no-referrer" className="size-full object-contain" /> : <span className="px-2 text-center text-xs text-muted-foreground">Sin logo</span>}</div>
            <div className="space-y-2 text-sm">
              <form ref={fileForm} onSubmit={(e) => e.preventDefault()}>
                <Field label="Subir imagen (PNG, JPG o WebP)" hint="Se optimiza sola: máx. 512 px y 150 KB. Ideal: fondo transparente."><Input type="file" accept="image/png,image/jpeg,image/webp" onChange={onFile} disabled={!ready || busy} data-testid="logo-file" /></Field>
              </form>
              {busy && <p className="text-xs text-muted-foreground" role="status">Optimizando y guardando…</p>}
              {note && <p className="text-xs text-success-fg" role="status">Optimizado: {note}</p>}
              {err && <p className="text-xs text-danger-fg" role="alert">{err}</p>}
            </div>
          </div>
          <form action={setLogoUrlAction} className="flex flex-wrap items-end gap-2">
            <Field label="…o usar una dirección https" hint="Se muestra tal cual; si esa web la cambia o la quita, el logo deja de verse." className="min-w-64 flex-1"><Input name="logoUrl" type="url" placeholder="https://mi-negocio.pe/logo.png" disabled={!ready} /></Field>
            <Button variant="outline" disabled={!ready}><Link2 className="size-4" aria-hidden />Usar dirección</Button>
          </form>
          {logoSrc && <form action={removeLogoAction}><Button variant="ghost" size="sm" disabled={!ready}><Trash2 className="size-4" aria-hidden />Quitar logo</Button></form>}
        </section>

        <form action={saveBrandColorsAction} className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="colors-title" data-testid="brand-colors-form">
          <h2 id="colors-title" className="font-semibold">Colores del sistema</h2>
          <div className="flex flex-wrap gap-4">
            <Field label="Color principal (botones y enlaces)"><Input name="primaryColor" type="color" value={p} onChange={(e) => setP(e.target.value)} className="h-11 w-24 p-1" disabled={!ready} /></Field>
            <Field label="Color de acento (resaltados)"><Input name="accentColor" type="color" value={a} onChange={(e) => setA(e.target.value)} className="h-11 w-24 p-1" disabled={!ready} /></Field>
          </div>
          {(t.adjusted.light || t.adjusted.dark) ? (
            <p className="text-xs text-warning-fg" data-testid="contrast-note">Para que se lea bien (contraste AA), el color principal se ajusta un poco{t.adjusted.light ? " en el tema claro" : ""}{t.adjusted.light && t.adjusted.dark ? " y" : ""}{t.adjusted.dark ? " en el oscuro" : ""}: así lo verán tus usuarios.</p>
          ) : <p className="text-xs text-success-fg" data-testid="contrast-note">Contraste correcto en los dos temas (AA).</p>}
          <div className="flex flex-wrap gap-2"><Button disabled={!ready}>Guardar colores</Button>
            {(primary || accent) && <Button formAction={resetBrandColorsAction} variant="ghost" disabled={!ready}><RotateCcw className="size-4" aria-hidden />Volver a los de PequesSaaS</Button>}</div>
        </form>
      </div>
      <aside className="space-y-3" aria-label="Vista previa">
        <h2 className="flex items-center gap-2 font-semibold"><ImageUp className="size-4" aria-hidden />Vista previa</h2>
        <BrandPreview dark={false} t={t} preview={preview} tenantName={tenantName} /><BrandPreview dark t={t} preview={preview} tenantName={tenantName} />
        <p className="text-xs text-muted-foreground">Se aplica al menú, botones, enlaces y resaltados de todo el sistema y al encabezado de la carta QR. Los colores de estado (éxito, alerta, error) no cambian.</p>
      </aside>
    </div>
  );
}
