"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Minus, Plus, RotateCw } from "lucide-react";
import { blockedBy, evaluate, openingSelection, setPlacement, setQuantity, summarize, toggleOption, type EngineConfig, type Placement, type Selection } from "@/lib/menu/engine";
import { visualChoices } from "@/lib/menu/composition";
import type { Template } from "@/lib/menu/presets";
import { buildSteps, limitLabel } from "@/lib/menu/steps";
import { HAS_3D, StageView } from "@/components/menu/stage-view";
import { OptionIcon } from "@/components/menu/option-icon";
import type { CfgGroup } from "@/components/menu/configurator";
import { cn } from "@/lib/utils";

const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
const BLOCK = { SOLD_OUT: "Agotado", CONFLICT: (o: string) => `No va con ${o}`, MAX: (n: number) => `Máximo ${n}` };

/**
 * Configurador paso a paso de la carta (V2-14), pensado para el móvil y el dedo:
 *  · arriba, FIJO, el plato dibujado sobre un escenario oscuro, con píldoras de lo que lleva puesto (se actualiza al instante, sin moverse);
 *  · una barra de pasos táctil (Tamaño & Envase ✓ → Sabores (1/3) → …) que muestra solo las opciones del paso;
 *  · tarjetas grandes con icono, precio, «+ Añadir» o contador [− n +] y borde iluminado al elegir;
 *  · abajo, FIJA, la barra del pedido con el precio, el desglose y un resumen.
 * El precio es una VISTA PREVIA con las mismas reglas del servidor; al pedir, el servidor lo recalcula y es el que vale.
 */
export function StepConfigurator({ name, template, config, groups, accent, accentText, onAdd, addLabel = "Agregar a mi pedido", bleed = true }: {
  name: string; template: Template; config: EngineConfig; groups: CfgGroup[]; accent?: string; accentText?: string;
  onAdd?: (r: { selections: Selection[]; quantity: number; unitPriceCents: number; summary: string }) => void; addLabel?: string; bleed?: boolean;
}) {
  const [selections, setSelections] = useState<Selection[]>(() => openingSelection(config));
  const [quantity, setQ] = useState(1);
  const [step, setStep] = useState(0);
  const [nudge, setNudge] = useState<string | null>(null);
  const [visited, setVisited] = useState<ReadonlySet<number>>(() => new Set([0]));
  const top = useRef<HTMLDivElement>(null);
  const steps = useMemo(() => buildSteps(groups), [groups]);
  const ev = useMemo(() => evaluate(config, selections, name), [config, selections, name]);
  const choices = useMemo(() => visualChoices(groups, selections), [groups, selections]);
  const sel = (id: string) => selections.find((s) => s.id === id);
  const chosenIn = (g: CfgGroup) => g.options.filter((o) => sel(o.id));
  const groupOk = (g: CfgGroup) => !ev.errors.some((e) => e.groupId === g.id) && chosenIn(g).length >= g.minSelect;
  // «listo ✓»: cumple lo obligatorio y, además, el cliente ya pasó por él o eligió algo (un paso opcional sin visitar no se marca como hecho)
  const stepState = (i: number) => (steps[i]!.groups.every(groupOk) && (visited.has(i) || steps[i]!.groups.some((g) => chosenIn(g).length > 0)) ? "done" : "todo");
  const total = ev.unitPriceCents * quantity, extras = ev.unitPriceCents - config.basePriceCents;
  const lines = ev.rows.filter((r) => r.isRemoval || r.priceCents > 0);
  // píldoras de lo elegido; si un nombre se repite entre grupos (sabor «Chocolate» y salsa «Chocolate»), se antepone el grupo
  const names = groups.flatMap((g) => chosenIn(g).map((o) => o.name));
  const pills = groups.flatMap((g) => { const c = chosenIn(g); if (!c.length) return []; const dup = c.some((o) => names.filter((n) => n === o.name).length > 1);
    const text = c.map((o) => { const q = sel(o.id)!.quantity; return q > 1 ? `${o.name} ×${q}` : o.name; }).join(" + ");
    return [{ id: g.id, text: dup ? `${g.name}: ${text}` : text }]; });
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => { chips.current[step]?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }); }, [step]);
  const current = steps[Math.min(step, steps.length - 1)];
  const go = (i: number) => { const n = Math.max(0, Math.min(steps.length - 1, i)); setStep(n); setVisited((v) => new Set(v).add(step).add(n)); setNudge(null); top.current?.scrollIntoView({ block: "nearest" }); };
  const add = () => {
    if (ev.errors.length) {                                                   // en vez de un botón muerto: lleva al paso que falta y lo dice
      const bad = ev.errors[0]!, i = steps.findIndex((s) => s.groups.some((g) => g.id === bad.groupId));
      if (i >= 0) go(i);
      setNudge(bad.message); return;
    }
    onAdd?.({ selections, quantity, unitPriceCents: ev.unitPriceCents, summary: summarize(ev.rows) });
  };
  const accentStyle = { background: accent ?? "var(--primary)", color: accent ? accentText : "var(--primary-foreground)" };

  return (
    <div className="relative" data-testid="configurator">
      {/* Arriba, fijo: el plato y los pasos */}
      <div ref={top} className={cn("sticky top-0 z-20 bg-background pt-2 pb-2", bleed ? "-mx-4 px-4" : "px-0")} >
        {template !== "GENERIC" && (
          <div className="food-stage relative h-[34svh] max-h-80 min-h-52 overflow-hidden rounded-3xl shadow-lg ring-1 ring-white/10" data-testid="cfg-preview">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-[radial-gradient(50%_60%_at_50%_0%,rgba(255,255,255,0.14),transparent)]" aria-hidden />
            <div className="relative mx-auto aspect-square h-full max-w-full">
              <StageView template={template} choices={choices} label={`Ilustración de ${name} con lo que elegiste`} />
            </div>
            {HAS_3D(template) && <span className="pointer-events-none absolute top-3 right-3 flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur"><RotateCw className="size-3" aria-hidden />Toca 3D para girar</span>}
            <ul className="pointer-events-none absolute inset-x-14 bottom-6 flex flex-wrap justify-center gap-1.5" aria-label="Lo que lleva" data-testid="cfg-pills">
              {pills.slice(0, 6).map((p) => <li key={p.id} className="max-w-[11rem] truncate rounded-full bg-black/45 px-2.5 py-1 text-[11px] font-semibold text-white ring-1 ring-white/20 backdrop-blur motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95">{p.text}</li>)}
            </ul>
          </div>
        )}
        {steps.length > 1 && (
          <nav aria-label="Pasos para armar tu pedido" className="mt-2 -mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1" data-testid="cfg-steps">
            {steps.map((s, i) => {
              const done = stepState(i) === "done", here = i === step;
              const multi = s.groups.find((g) => g.maxSelect > 1);
              return (
                <button key={s.key} ref={(el) => { chips.current[i] = el; }} type="button" onClick={() => go(i)} aria-current={here ? "step" : undefined} data-groups={`|${s.groups.map((g) => g.name).join("|")}|`}
                  className={cn("relative flex shrink-0 snap-start items-center gap-1.5 rounded-full border px-3 py-2 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                    here ? "border-transparent shadow-sm" : done ? "border-success/50 bg-[color-mix(in_oklch,var(--success)_10%,var(--card))] text-success-fg" : "border-border bg-card text-muted-foreground")}
                  style={here ? accentStyle : undefined}>
                  <span className={cn("flex size-5 items-center justify-center rounded-full text-[11px]", here ? "bg-white/25" : done ? "bg-success text-white" : "bg-muted")}>{done && !here ? <Check className="size-3" aria-hidden /> : i + 1}</span>
                  {s.label}{multi ? <span className="text-xs font-medium opacity-80">({chosenIn(multi).length}/{multi.maxSelect})</span> : null}
                  {done && !here && <span className="sr-only"> (listo)</span>}
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* El paso actual: solo sus opciones */}
      {current && (
        <div key={current.key} className="mt-3 space-y-5 pb-6 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-200" data-testid="cfg-step">
          {current.groups.map((g) => {
            const chosen = chosenIn(g);
            const err = ev.errors.find((e) => e.groupId === g.id);
            return (
              <section key={g.id} className="space-y-2" aria-label={g.name} data-testid="cfg-group">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-lg font-bold">{g.name}</h3>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", g.minSelect > 0 && chosen.length < g.minSelect ? "bg-warning/15 text-warning-fg" : "bg-muted text-muted-foreground")}>
                    {limitLabel(g)}{g.maxSelect > 1 ? ` · ${chosen.length}/${g.maxSelect}` : ""}
                  </span>
                </header>
                <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {g.options.map((o) => {
                    const s = sel(o.id), blocked = blockedBy(config, selections, o.id), disabled = !s && blocked !== null;
                    const price = o.includedQuantity > 0 && !o.priceCents ? "Incluido" : o.priceCents > 0 ? `+ ${soles(o.priceCents)}${o.includedQuantity > 0 ? " c/u extra" : ""}` : "Sin costo";
                    return (
                      <li key={o.id} data-testid="cfg-option" data-selected={s ? "true" : "false"}
                        className={cn("relative flex flex-col items-center gap-1.5 rounded-2xl border-2 bg-card p-3 pt-4 text-center transition-all", s ? "shadow-md" : "border-border hover:border-foreground/20", disabled && "opacity-55")}
                        style={s ? { borderColor: accent ?? "var(--primary)", boxShadow: `0 0 0 3px color-mix(in oklab, ${accent ?? "var(--primary)"} 22%, transparent)` } : undefined}>
                        <button type="button" aria-pressed={!!s} aria-label={o.name} disabled={disabled} onClick={() => { setNudge(null); setSelections((cur) => toggleOption(config, cur, o.id)); }}
                          className="absolute inset-0 z-0 rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed" />
                        {s && <span className="pointer-events-none absolute top-2 right-2 flex size-6 items-center justify-center rounded-full shadow" style={accentStyle} aria-hidden><Check className="size-3.5" /></span>}
                        <OptionIcon presetKey={o.presetKey} name={o.name} className="pointer-events-none size-14" />
                        <span className="pointer-events-none text-sm leading-tight font-semibold">{o.name}</span>
                        <span className={cn("pointer-events-none text-xs", o.priceCents > 0 ? "font-semibold" : "text-muted-foreground")}>{price}</span>
                        {blocked && !s && <span className="pointer-events-none text-[11px] font-medium text-warning-fg">{blocked.reason === "SOLD_OUT" ? BLOCK.SOLD_OUT : blocked.reason === "CONFLICT" ? BLOCK.CONFLICT(blocked.other) : BLOCK.MAX(blocked.max)}</span>}
                        {!s && !disabled && <span className="pointer-events-none mt-0.5 rounded-full border border-border px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">+ Añadir</span>}
                        {s && o.maxQuantity > 1 && (
                          <div className="relative z-10 mt-0.5 flex items-center gap-1 rounded-full border border-border bg-background p-0.5">
                            <button type="button" className="flex size-8 items-center justify-center rounded-full hover:bg-muted" aria-label={`Menos ${o.name}`} onClick={() => setSelections((cur) => (s.quantity > 1 ? setQuantity(cur, o.id, s.quantity - 1) : toggleOption(config, cur, o.id)))}><Minus className="size-4" aria-hidden /></button>
                            <span data-testid="cfg-qty" className="min-w-5 text-center text-sm font-bold tabular-nums">{s.quantity}</span>
                            <button type="button" className="flex size-8 items-center justify-center rounded-full hover:bg-muted disabled:opacity-40" aria-label={`Más ${o.name}`} disabled={s.quantity >= o.maxQuantity} onClick={() => setSelections((cur) => (s.quantity < o.maxQuantity ? setQuantity(cur, o.id, s.quantity + 1) : cur))}><Plus className="size-4" aria-hidden /></button>
                          </div>
                        )}
                        {s && g.allowHalves && (
                          <div className="relative z-10 mt-0.5 flex gap-1 text-[11px]" role="group" aria-label={`Dónde va ${o.name}`}>
                            {(["WHOLE", "LEFT", "RIGHT"] as Placement[]).map((p) => <button key={p} type="button" className={cn("rounded-full border px-2 py-1 font-semibold", (s.placement ?? "WHOLE") === p ? "border-foreground bg-foreground text-background" : "border-border bg-background")} onClick={() => setSelections((cur) => setPlacement(cur, o.id, p))}>{p === "WHOLE" ? "Toda" : p === "LEFT" ? "Mitad izq." : "Mitad der."}</button>)}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {g.minSelect > 0 && chosen.length < g.minSelect && <p className="text-xs font-medium text-warning-fg">Elige {g.minSelect === 1 ? "una opción" : `al menos ${g.minSelect}`} para continuar.</p>}
                {err && err.code !== "MIN" && <p className="text-xs text-danger-fg" role="alert">{err.message}</p>}
              </section>
            );
          })}
          {steps.length > 1 && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <button type="button" onClick={() => go(step - 1)} disabled={step === 0} className="flex items-center gap-1 rounded-full px-3 py-2 text-sm font-semibold text-muted-foreground hover:bg-muted disabled:invisible"><ChevronLeft className="size-4" aria-hidden />Anterior</button>
              {step < steps.length - 1 && <button type="button" onClick={() => go(step + 1)} className="flex items-center gap-1 rounded-full border-2 px-4 py-2 text-sm font-bold" style={{ borderColor: accent ?? "var(--primary)" }} data-testid="cfg-next">Siguiente: {steps[step + 1]!.label}<ChevronRight className="size-4" aria-hidden /></button>}
            </div>
          )}
          {lines.length > 0 && <ul className="space-y-0.5 rounded-xl bg-muted/50 p-3 text-xs" data-testid="cfg-lines" aria-label="Detalle del precio">{lines.map((r) => <li key={r.optionId} className="flex justify-between"><span className={r.isRemoval ? "text-danger-fg" : ""}>{r.optionName}{!r.isRemoval && r.quantity > 1 ? ` ×${r.quantity}` : ""}</span><span>{r.priceCents > 0 ? `+ ${soles(r.priceCents)}` : ""}</span></li>)}</ul>}
        </div>
      )}

      {/* Abajo, fija: el pedido */}
      <div className={cn("sticky bottom-0 z-20 border-t border-border bg-background pt-2", bleed ? "-mx-4 px-4" : "px-0")} style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))", boxShadow: "0 -8px 24px -12px rgba(0,0,0,0.25)", backdropFilter: "blur(8px)" }} data-testid="cfg-bar">
        {pills.length > 0 && <p className="mb-2 truncate rounded-full bg-muted px-3 py-1 text-center text-xs font-medium" data-testid="cfg-summary">{pills.map((p) => p.text).join(" • ")}</p>}
        {nudge && <p className="mb-2 text-center text-xs font-semibold text-danger-fg" role="alert" data-testid="cfg-error">{nudge}</p>}
        <div className="flex items-center gap-2">
          {onAdd && (
            <div className="flex items-center gap-0.5 rounded-full border border-border p-0.5">
              <button type="button" className="flex size-8 items-center justify-center rounded-full hover:bg-muted" aria-label="Menos unidades" onClick={() => setQ((q) => Math.max(1, q - 1))}><Minus className="size-4" aria-hidden /></button>
              <span className="min-w-5 text-center font-bold tabular-nums" data-testid="cfg-units">{quantity}</span>
              <button type="button" className="flex size-8 items-center justify-center rounded-full hover:bg-muted" aria-label="Más unidades" onClick={() => setQ((q) => Math.min(20, q + 1))}><Plus className="size-4" aria-hidden /></button>
            </div>
          )}
          {onAdd ? (
            <button type="button" onClick={add} className={cn("flex h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-2xl px-3 leading-tight font-bold shadow-md transition-transform active:scale-[0.98]", ev.errors.length > 0 && "opacity-70")} style={accentStyle} data-testid="cfg-add">
              <span className="max-w-full truncate text-[15px] whitespace-nowrap">{addLabel} • <span data-testid="cfg-price" aria-live="polite">{soles(total)}</span></span>
              <span className="text-[11px] font-medium opacity-85">Base {soles(config.basePriceCents)}{extras > 0 ? ` + Extras ${soles(extras)}` : ""}{quantity > 1 ? ` · ×${quantity}` : ""}</span>
            </button>
          ) : (
            <p className="flex-1 text-center text-xl font-bold"><span data-testid="cfg-price" aria-live="polite">{soles(total)}</span> <span className="block text-xs font-medium text-muted-foreground">Base {soles(config.basePriceCents)}{extras > 0 ? ` + Extras ${soles(extras)}` : ""}</span></p>
          )}
        </div>
      </div>
    </div>
  );
}
