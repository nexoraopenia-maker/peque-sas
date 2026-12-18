"use client";
/* eslint-disable @next/next/no-img-element -- miniaturas de ingredientes ya optimizadas y pequeñas */
import { useMemo, useState } from "react";
import { blockedBy, evaluate, openingSelection, setPlacement, setQuantity, summarize, toggleOption, type EngineConfig, type Placement, type Selection } from "@/lib/menu/engine";
import { visualChoices } from "@/lib/menu/composition";
import { thumbnailOf, type Template } from "@/lib/menu/presets";
import { StageView } from "@/components/menu/stage-view";

export type CfgGroup = { id: string; name: string; minSelect: number; maxSelect: number; allowHalves: boolean; options: { id: string; name: string; priceCents: number; includedQuantity: number; maxQuantity: number; isRequired: boolean; isAvailable: boolean; presetKey: string | null }[] };
const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
const BLOCK = { SOLD_OUT: "Agotado", CONFLICT: (o: string) => `No va con ${o}`, MAX: (n: number) => `Máximo ${n}` };

/**
 * Configurador del plato: elige opciones, mira cómo cambia el dibujo y ve el precio al instante. El precio mostrado es una VISTA PREVIA con las mismas reglas del servidor;
 * al pedir, el servidor lo vuelve a calcular y es el que vale. Las ilustraciones son de referencia, no fotografías.
 */
export function Configurator({ name, template, config, groups, accent, accentText, onAdd, addLabel = "Agregar al pedido" }: { name: string; template: Template; config: EngineConfig; groups: CfgGroup[]; accent?: string; accentText?: string; onAdd?: (r: { selections: Selection[]; quantity: number; unitPriceCents: number; summary: string }) => void; addLabel?: string }) {
  const [selections, setSelections] = useState<Selection[]>(() => openingSelection(config));
  const [quantity, setQ] = useState(1);
  const ev = useMemo(() => evaluate(config, selections, name), [config, selections, name]);
  const choices = useMemo(() => visualChoices(groups, selections), [groups, selections]);
  const sel = (id: string) => selections.find((s) => s.id === id);
  const total = ev.unitPriceCents * quantity;
  const lines = ev.rows.filter((r) => r.isRemoval || r.priceCents > 0);
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]" data-testid="configurator">
      <div className="space-y-2">
        {template !== "GENERIC" && (
          <div className="food-stage relative overflow-hidden rounded-xl p-2"><StageView template={template} choices={choices} label={`Ilustración de ${name} con lo que elegiste`} /></div>
        )}
        <p className="text-center text-2xl font-bold" data-testid="cfg-price" aria-live="polite">{soles(total)}</p>
      </div>
      <div className="space-y-3">
        {groups.map((g) => {
          const chosen = g.options.filter((o) => sel(o.id));
          const err = ev.errors.find((e) => e.groupId === g.id);
          return (
            <fieldset key={g.id} className="space-y-1 rounded-lg border border-border p-3" data-testid="cfg-group">
              <legend className="px-1 text-sm font-semibold">{g.name} <span className="font-normal text-muted-foreground">{g.minSelect > 0 ? "(obligatorio)" : "(opcional)"}{g.maxSelect > 1 ? ` · hasta ${g.maxSelect}` : ""}</span></legend>
              <ul className="grid gap-1 sm:grid-cols-2">
                {g.options.map((o) => {
                  const s = sel(o.id), blocked = blockedBy(config, selections, o.id);
                  const disabled = !s && blocked !== null;
                  const thumb = thumbnailOf(o.presetKey);
                  return (
                    <li key={o.id} className={`rounded-md border p-2 text-sm ${s ? "border-primary bg-primary/5" : "border-border"} ${disabled ? "opacity-60" : ""}`} data-testid="cfg-option">
                      <label className="flex cursor-pointer items-center gap-2">
                        <input type={g.maxSelect === 1 ? "radio" : "checkbox"} name={`g-${g.id}`} checked={!!s} disabled={disabled} onChange={() => setSelections((cur) => toggleOption(config, cur, o.id))} aria-label={o.name} />
                        {thumb && <img src={thumb} alt="" className="size-8 object-contain" loading="lazy" />}
                        <span className="flex-1">{o.name}</span>
                        <span className="text-xs text-muted-foreground">{o.includedQuantity > 0 && !o.priceCents ? "incluido" : o.priceCents > 0 ? `+ ${soles(o.priceCents)}${o.includedQuantity > 0 ? " c/u extra" : ""}` : ""}</span>
                      </label>
                      {blocked && !s && <p className="text-xs text-warning-fg">{blocked.reason === "SOLD_OUT" ? BLOCK.SOLD_OUT : blocked.reason === "CONFLICT" ? BLOCK.CONFLICT(blocked.other) : BLOCK.MAX(blocked.max)}</p>}
                      {s && o.maxQuantity > 1 && (
                        <div className="mt-1 flex items-center gap-2"><button type="button" className="size-7 rounded border border-border" aria-label={`Menos ${o.name}`} onClick={() => setSelections((cur) => (s.quantity > 1 ? setQuantity(cur, o.id, s.quantity - 1) : cur))}>−</button>
                          <span data-testid="cfg-qty" className="min-w-5 text-center font-semibold">{s.quantity}</span>
                          <button type="button" className="size-7 rounded border border-border" aria-label={`Más ${o.name}`} onClick={() => setSelections((cur) => (s.quantity < o.maxQuantity ? setQuantity(cur, o.id, s.quantity + 1) : cur))}>+</button></div>
                      )}
                      {s && g.allowHalves && (
                        <div className="mt-1 flex gap-1 text-xs" role="group" aria-label={`Dónde va ${o.name}`}>{(["WHOLE", "LEFT", "RIGHT"] as Placement[]).map((p) => <button key={p} type="button" className={`rounded border px-2 py-0.5 ${(s.placement ?? "WHOLE") === p ? "border-primary bg-primary/10" : "border-border"}`} onClick={() => setSelections((cur) => setPlacement(cur, o.id, p))}>{p === "WHOLE" ? "Toda" : p === "LEFT" ? "Mitad izq." : "Mitad der."}</button>)}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
              {g.minSelect > 0 && chosen.length < g.minSelect && <p className="text-xs text-warning-fg">Elige {g.minSelect === 1 ? "una opción" : `al menos ${g.minSelect}`}.</p>}
              {err && err.code !== "MIN" && <p className="text-xs text-danger-fg" role="alert">{err.message}</p>}
            </fieldset>
          );
        })}
        {lines.length > 0 && <ul className="space-y-0.5 rounded-lg bg-muted/50 p-2 text-xs" data-testid="cfg-lines">{lines.map((r) => <li key={r.optionId} className="flex justify-between"><span className={r.isRemoval ? "text-danger-fg" : ""}>{r.optionName}{!r.isRemoval && r.quantity > 1 ? ` ×${r.quantity}` : ""}</span><span>{r.priceCents > 0 ? `+ ${soles(r.priceCents)}` : ""}</span></li>)}</ul>}
        {onAdd && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-2">
            <div className="flex items-center gap-2"><button type="button" className="size-9 rounded border border-border" aria-label="Menos unidades" onClick={() => setQ((q) => Math.max(1, q - 1))}>−</button><span className="min-w-6 text-center font-semibold" data-testid="cfg-units">{quantity}</span><button type="button" className="size-9 rounded border border-border" aria-label="Más unidades" onClick={() => setQ((q) => Math.min(20, q + 1))}>+</button></div>
            <button type="button" disabled={ev.errors.length > 0} className="h-11 flex-1 rounded-lg px-4 font-semibold disabled:opacity-50" style={{ background: accent ?? "var(--primary)", color: accent ? accentText : "var(--primary-foreground)" }} onClick={() => onAdd({ selections, quantity, unitPriceCents: ev.unitPriceCents, summary: summarize(ev.rows) })} data-testid="cfg-add">{addLabel} · {soles(total)}</button>
            {ev.errors.length > 0 && <p className="w-full text-xs text-danger-fg" role="alert" data-testid="cfg-error">{ev.errors[0]!.message}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
