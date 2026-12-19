"use client";
import * as React from "react";
import { saveMenuSettingsAction } from "@/actions/menu";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { onColor } from "@/lib/menu/color";

type Settings = { slug: string; title: string; tagline: string; contactPhone: string; primaryColor: string; accentColor: string; note: string; enabled: boolean; orderingEnabled: boolean; takeawayEnabled: boolean };

/** Ajustes de la carta con vista previa en vivo de los colores (lo que verá el cliente en la cabecera y en los botones). Guarda con la misma acción validada en el servidor. */
export function AppearanceForm({ s, base }: { s: Settings; base: string }) {
  const [primary, setPrimary] = React.useState(s.primaryColor);
  const [accent, setAccent] = React.useState(s.accentColor);
  const [title, setTitle] = React.useState(s.title);
  const [tagline, setTagline] = React.useState(s.tagline);
  return (
    <form action={saveMenuSettingsAction} className="grid gap-6 lg:grid-cols-[1fr_20rem]" data-testid="menu-settings-form">
      <div className="space-y-6">
        <fieldset className="space-y-2 rounded-xl border border-border p-4"><legend className="px-1 text-sm font-semibold">Publicación</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={s.enabled} className="size-4" /> Carta publicada</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="orderingEnabled" defaultChecked={s.orderingEnabled} className="size-4" /> Recibir pedidos por QR</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="takeawayEnabled" defaultChecked={s.takeawayEnabled} className="size-4" /> Admitir pedidos para llevar (sin mesa)</label>
        </fieldset>
        <fieldset className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">Identidad</legend>
          <Field label="Dirección pública (letras, números y guiones)" hint={`${base}/carta/…`}><Input name="slug" required defaultValue={s.slug} maxLength={40} /></Field>
          <Field label="Título de la carta"><Input name="title" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Frase corta"><Input name="tagline" maxLength={120} value={tagline} onChange={(e) => setTagline(e.target.value)} /></Field>
          <Field label="Teléfono de contacto"><Input name="contactPhone" maxLength={20} defaultValue={s.contactPhone} /></Field>
        </fieldset>
        <fieldset className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2"><legend className="px-1 text-sm font-semibold">Colores y aviso</legend>
          <Field label="Color principal"><Input name="primaryColor" type="color" value={primary} onChange={(e) => setPrimary(e.target.value)} className="h-11 w-24 p-1" /></Field>
          <Field label="Color de botones"><Input name="accentColor" type="color" value={accent} onChange={(e) => setAccent(e.target.value)} className="h-11 w-24 p-1" /></Field>
          <Field label="Aviso para los clientes (opcional)" className="sm:col-span-2"><Input name="note" maxLength={300} defaultValue={s.note} placeholder="Ej.: Los domingos atendemos hasta las 8 p. m." /></Field>
        </fieldset>
        <Button className="w-full sm:w-auto">Guardar ajustes</Button>
      </div>
      <aside className="space-y-2" aria-label="Vista previa de colores">
        <p className="text-sm font-semibold">Vista previa</p>
        <div className="overflow-hidden rounded-2xl border border-border bg-background shadow-sm" data-testid="appearance-preview">
          <div className="px-4 py-5 text-center" style={{ background: primary, color: onColor(primary) }}>
            <p className="text-lg font-bold">{title || "Mi carta"}</p>{tagline && <p className="text-xs opacity-90">{tagline}</p>}
          </div>
          <div className="space-y-3 p-3">
            {["Helado artesanal", "Café especial"].map((n, i) => (
              <div key={n} className="flex items-center gap-3 rounded-xl border border-border p-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- ilustración estática */}
                <img src={i ? "/food/illustrations/cafe.svg" : "/food/illustrations/helado.svg"} alt="" className="size-12 rounded-lg" />
                <div className="flex-1 text-sm"><p className="font-medium">{n}</p><p className="text-xs text-muted-foreground">S/ {i ? "8.00" : "4.00"}</p></div>
                <span className="rounded-lg px-3 py-1.5 text-xs font-semibold" style={{ background: accent, color: onColor(accent) }}>{i ? "Agregar" : "Armar"}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Así verán tus clientes la cabecera y los botones. Los cambios se aplican al guardar.</p>
      </aside>
    </form>
  );
}
