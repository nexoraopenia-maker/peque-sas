"use client";
import * as React from "react";
import { Maximize2, Plus, RotateCw, Users } from "lucide-react";
import { saveFloorAction, saveTableAction, saveTableGeometryAction, saveTablePanelAction, toggleTableAction, type FloorState } from "@/actions/pos";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { GRIDS, normRotation, place, scaleLabel, type Floor, type Layout } from "@/lib/pos/floor-pure";
import { cn } from "@/lib/utils";

export type EditorTable = { id: string; name: string; zone: string | null; capacity: number; shape: string; isActive: boolean; busy: boolean; layout: Layout };
const SHAPE = { SQUARE: "Cuadrada", ROUND: "Redonda", RECT: "Rectangular" } as const;
const ZONE_COLORS = ["#0ea5e9", "#22c55e", "#a855f7", "#14b8a6", "#ec4899", "#6366f1", "#84cc16", "#64748b"];   // sin ámbar ni rojo: el rojo es solo «con cuenta abierta»
const zoneColor = (z: string | null, zones: string[]) => (z ? ZONE_COLORS[zones.indexOf(z) % ZONE_COLORS.length] : "#94a3b8");
const m = (cm: number) => `${(cm / 100).toLocaleString("es-PE", { maximumFractionDigits: 2 })} m`;

export function FloorEditor({ floor, tables: initial, ready, hint }: { floor: Floor; tables: EditorTable[]; ready: boolean; hint: string | null }) {
  const [tables, setTables] = React.useState(initial);
  const [seen, setSeen] = React.useState(initial);
  if (seen !== initial) { setSeen(initial); setTables(initial); }
  const [selected, setSelected] = React.useState<string | null>(null);
  const [showInactive, setShowInactive] = React.useState(false);
  const [status, setStatus] = React.useState<{ text: string; error?: boolean } | null>(null);
  const [, start] = React.useTransition();
  const room = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);
  const zones = React.useMemo(() => [...new Set(tables.map((t) => t.zone).filter((z): z is string => !!z))].sort((a, b) => a.localeCompare(b, "es")), [tables]);
  const shown = tables.filter((t) => t.isActive || showInactive);
  const current = tables.find((t) => t.id === selected) ?? null;

  const update = (id: string, l: Layout) => setTables((ts) => ts.map((t) => (t.id === id ? { ...t, layout: l } : t)));
  // Guardado serializado por mesa: si llega otro movimiento mientras uno viaja, solo se recuerda el ÚLTIMO y se envía al terminar
  // (así una respuesta antigua nunca queda como valor final en el servidor).
  const inflight = React.useRef(new Set<string>());
  const pending = React.useRef(new Map<string, { t: EditorTable; l: Layout }>());
  const persist = (t: EditorTable, l: Layout) => {
    setStatus({ text: `Guardando ${t.name}…` });
    if (inflight.current.has(t.id)) { pending.current.set(t.id, { t, l }); return; }
    inflight.current.add(t.id);
    start(async () => {
      let job: { t: EditorTable; l: Layout } | undefined = { t, l };
      while (job) {
        const r = await saveTableGeometryAction(job.t.id, job.l);
        const next = pending.current.get(job.t.id); pending.current.delete(job.t.id);
        if (!r?.ok) { setStatus({ text: r?.error ?? "No se pudo guardar", error: true }); update(job.t.id, job.t.layout); break; }
        if (!next) setStatus({ text: `${job.t.name}: guardada ✓` });
        job = next;
      }
      inflight.current.delete(t.id);
    });
  };
  const pointToCm = (e: { clientX: number; clientY: number }) => {
    const r = room.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * floor.widthCm, y: ((e.clientY - r.top) / r.height) * floor.depthCm };
  };
  const onDown = (e: React.PointerEvent, t: EditorTable) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = pointToCm(e);
    drag.current = { id: t.id, dx: p.x - t.layout.xCm, dy: p.y - t.layout.yCm, moved: false };
    setSelected(t.id);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const t = tables.find((x) => x.id === d.id); if (!t) return;
    const p = pointToCm(e);
    const next = place({ ...t.layout, xCm: p.x - d.dx, yCm: p.y - d.dy }, floor);
    if (next.xCm !== t.layout.xCm || next.yCm !== t.layout.yCm) { d.moved = true; update(t.id, next); }
  };
  const onUp = () => {
    const d = drag.current; drag.current = null;
    if (!d?.moved) return;
    const t = tables.find((x) => x.id === d.id); const orig = initial.find((x) => x.id === d.id);
    if (t && orig) persist({ ...t, layout: orig.layout }, t.layout);
  };
  const nudge = (t: EditorTable, e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 1 : floor.gridCm;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    let next: Layout | null = null;
    if (moves[e.key]) next = place({ ...t.layout, xCm: t.layout.xCm + moves[e.key]![0], yCm: t.layout.yCm + moves[e.key]![1] }, floor, !e.shiftKey);
    if ((e.key === "r" || e.key === "R") && ready) next = place({ ...t.layout, rotation: normRotation(t.layout.rotation + (e.shiftKey ? -15 : 15), 15) }, floor, false);
    if (!next) return;
    e.preventDefault(); update(t.id, next); persist(t, next);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
      <section className="min-w-0 space-y-2" aria-label="Plano del salón">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="font-medium" data-testid="floor-scale">{scaleLabel(floor)}</p>
          <div className="flex flex-wrap items-center gap-3">
            <span className={cn("text-xs", status?.error ? "text-danger-fg" : "text-muted-foreground")} role="status" aria-live="polite" data-testid="floor-status">{status?.text ?? "Arrastra una mesa para moverla · flechas: mover · R: girar"}</span>
            <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Ver desactivadas</label>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border bg-card p-3">
          <div ref={room} className="@container relative mx-auto w-full min-w-[34rem] touch-none select-none rounded-md border-2 border-foreground/30 bg-background"
            style={{ aspectRatio: `${floor.widthCm} / ${floor.depthCm}`, backgroundImage: "linear-gradient(to right, color-mix(in oklab, var(--color-border) 90%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in oklab, var(--color-border) 90%, transparent) 1px, transparent 1px)", backgroundSize: `${(floor.gridCm / floor.widthCm) * 100}% ${(floor.gridCm / floor.depthCm) * 100}%` }}
            onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onClick={(e) => { if (e.target === room.current) setSelected(null); }} data-testid="floor-room" aria-label={`Salón de ${m(floor.widthCm)} por ${m(floor.depthCm)}`}>
            {shown.map((t) => {
              const l = t.layout, color = zoneColor(t.zone, zones);
              return (
                <button key={t.id} type="button" onPointerDown={(e) => onDown(e, t)} onKeyDown={(e) => nudge(t, e)} onFocus={() => setSelected(t.id)}
                  aria-label={`Mesa ${t.name}, ${t.capacity} personas${t.zone ? `, zona ${t.zone}` : ""}${t.busy ? ", con cuenta abierta" : ""}${t.isActive ? "" : ", desactivada"}. A ${m(l.xCm)} del borde izquierdo y ${m(l.yCm)} del superior, girada ${l.rotation}°`}
                  aria-pressed={selected === t.id} data-testid="floor-table" data-name={t.name}
                  className={cn("absolute flex cursor-grab flex-col items-center justify-center border-2 text-[11px] leading-tight font-bold shadow-sm transition-shadow active:cursor-grabbing focus-visible:outline-none",
                    t.shape === "ROUND" ? "rounded-full" : "rounded-md", selected === t.id ? "z-10 shadow-lg ring-4 ring-primary/40" : "hover:shadow-md", !t.isActive && "border-dashed opacity-50")}
                  style={{ left: `${(l.xCm / floor.widthCm) * 100}%`, top: `${(l.yCm / floor.depthCm) * 100}%`, width: `${(l.widthCm / floor.widthCm) * 100}%`, height: `${(l.depthCm / floor.depthCm) * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${l.rotation}deg)`, borderColor: t.busy ? "#dc2626" : color, background: `color-mix(in oklab, ${color} 16%, var(--color-card))` }}>
                  <span style={{ transform: `rotate(${-l.rotation}deg)` }} className="pointer-events-none flex flex-col items-center">
                    <span>{t.name}</span><span className="flex items-center gap-0.5 font-normal opacity-80"><Users className="size-2.5" aria-hidden />{t.capacity}</span>
                  </span>
                  {t.busy && <span className="pointer-events-none absolute -top-2 -right-2 size-3 rounded-full bg-red-600 ring-2 ring-card" aria-hidden />}
                </button>
              );
            })}
            {/* regla de escala: 1 m */}
            <div className="pointer-events-none absolute bottom-2 left-2 flex flex-col items-start text-[10px] font-medium text-muted-foreground" aria-hidden>
              <div className="h-1.5 border-x-2 border-b-2 border-foreground/50" style={{ width: `${(100 / floor.widthCm) * 100}cqw` }} />1 m
            </div>
          </div>
        </div>
        {zones.length > 0 && <div className="flex flex-wrap gap-2 text-xs" aria-label="Zonas">{zones.map((z) => <span key={z} className="inline-flex items-center gap-1"><span className="size-3 rounded-sm" style={{ background: zoneColor(z, zones) }} />{z}</span>)}<span className="inline-flex items-center gap-1"><span className="size-3 rounded-full bg-red-600" />Con cuenta abierta</span></div>}
      </section>

      <aside className="min-w-0 space-y-4" aria-label="Edición">
        {current ? <TablePanel key={current.id + current.layout.xCm + current.layout.yCm + current.layout.rotation} t={current} ready={ready} hint={hint} onRotate={(deg) => { const next = place({ ...current.layout, rotation: normRotation(current.layout.rotation + deg, 15) }, floor, false); update(current.id, next); persist(current, next); }} />
          : <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">Toca una mesa del plano para editar su nombre, zona, capacidad, forma, medidas y rotación.</p>}
        <details className="rounded-xl border border-border p-4" open={tables.length === 0}>
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold"><Plus className="size-4" aria-hidden />Nueva mesa</summary>
          <form action={saveTableAction} className="mt-3 grid grid-cols-2 gap-2" data-testid="new-table-form">
            <input type="hidden" name="posX" value="50" /><input type="hidden" name="posY" value="50" /><input type="hidden" name="autoPlace" value="1" />
            <Field label="Nombre o número"><Input name="name" required maxLength={30} /></Field>
            <Field label="Zona (salón, terraza…)"><Input name="zone" maxLength={30} list="floor-zones" /></Field>
            <Field label="Capacidad (personas)"><Input name="capacity" type="number" min={1} max={50} defaultValue={4} /></Field>
            <Field label="Forma"><Select name="shape" defaultValue="SQUARE">{Object.entries(SHAPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
            <Button className="col-span-2">Crear mesa</Button>
            <p className="col-span-2 text-xs text-muted-foreground">Aparece en el primer hueco libre del salón: luego arrástrala a su sitio.</p>
          </form>
          <datalist id="floor-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
        </details>
        <details className="rounded-xl border border-border p-4">
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold"><Maximize2 className="size-4" aria-hidden />Medidas del salón y cuadrícula</summary>
          <form action={saveFloorAction} className="mt-3 grid grid-cols-2 gap-2" data-testid="floor-form">
            <Field label="Ancho (m)"><Input name="widthM" inputMode="decimal" defaultValue={String(floor.widthCm / 100)} disabled={!ready} /></Field>
            <Field label="Fondo (m)"><Input name="depthM" inputMode="decimal" defaultValue={String(floor.depthCm / 100)} disabled={!ready} /></Field>
            <Field label="Cuadrícula (ajuste)" className="col-span-2"><Select name="gridCm" defaultValue={String(floor.gridCm)} disabled={!ready}>{GRIDS.map((g) => <option key={g} value={g}>{g} cm</option>)}</Select></Field>
            <Button className="col-span-2" variant="outline" disabled={!ready}>Guardar medidas</Button>
            {!ready && hint && <p className="col-span-2 text-xs text-warning-fg">{hint}</p>}
          </form>
        </details>
        <section aria-label="Lista de mesas" className="space-y-1">
          <h2 className="text-sm font-semibold">Mesas ({tables.filter((t) => t.isActive).length} activas)</h2>
          <ul className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {tables.map((t) => (
              <li key={t.id} data-testid="table-row" className={cn("flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1.5 text-sm", selected === t.id && "border-primary bg-primary/5")}>
                <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => { setSelected(t.id); if (!t.isActive) setShowInactive(true); }}>
                  <span className="font-medium">{t.name}</span> <span className="text-xs text-muted-foreground">· {t.capacity} pers.{t.zone ? ` · ${t.zone}` : ""}</span>
                </button>
                {t.busy && <Badge tone="warning">Ocupada</Badge>}
                {!t.isActive && <Badge>Desactivada</Badge>}
              </li>
            ))}
            {tables.length === 0 && <li className="text-sm text-muted-foreground">Aún no hay mesas.</li>}
          </ul>
        </section>
      </aside>
    </div>
  );
}

function TablePanel({ t, ready, hint, onRotate }: { t: EditorTable; ready: boolean; hint: string | null; onRotate: (deg: number) => void }) {
  const [state, action, pending] = React.useActionState<FloorState, FormData>(saveTablePanelAction, undefined);
  return (
    <section className="space-y-3 rounded-xl border border-border p-4" aria-label={`Mesa ${t.name}`} data-testid="table-panel">
      <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Mesa {t.name}</h2>{t.busy && <Badge tone="warning">Cuenta abierta</Badge>}</div>
      <form action={action} className="grid grid-cols-2 gap-2">
        <input type="hidden" name="tableId" value={t.id} /><input type="hidden" name="xCm" value={t.layout.xCm} /><input type="hidden" name="yCm" value={t.layout.yCm} />
        <Field label="Nombre o número"><Input name="name" required maxLength={30} defaultValue={t.name} /></Field>
        <Field label="Zona"><Input name="zone" maxLength={30} defaultValue={t.zone ?? ""} list="floor-zones" /></Field>
        <Field label="Capacidad (personas)"><Input name="capacity" type="number" min={1} max={50} defaultValue={t.capacity} /></Field>
        <Field label="Forma"><Select name="shape" defaultValue={t.shape}>{Object.entries(SHAPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
        <Field label="Ancho (cm)"><Input name="widthCm" type="number" min={30} max={600} step={5} defaultValue={t.layout.widthCm} readOnly={!ready} /></Field>
        <Field label="Fondo (cm)"><Input name="depthCm" type="number" min={30} max={600} step={5} defaultValue={t.layout.depthCm} readOnly={!ready} /></Field>
        <Field label="Rotación"><Select name="rotation" defaultValue={String(t.layout.rotation - (t.layout.rotation % 15))} disabled={!ready}>{Array.from({ length: 24 }, (_, i) => i * 15).map((d) => <option key={d} value={d}>{d}°</option>)}</Select></Field>
        <div className="flex items-end"><Button type="button" variant="outline" size="sm" onClick={() => onRotate(15)} disabled={!ready} aria-label={`Girar la mesa ${t.name} 15 grados`}><RotateCw className="size-4" aria-hidden />Girar 15°</Button></div>
        {!ready && <input type="hidden" name="rotation" value={t.layout.rotation} />}
        <Button className="col-span-2" disabled={pending}>Guardar mesa {t.name}</Button>
        <p className={cn("col-span-2 text-xs", state && !state.ok ? "text-danger-fg" : "text-success-fg")} role="status">{pending ? "Guardando…" : state ? (state.ok ? state.message : state.error) : ""}</p>
        {!ready && hint && <p className="col-span-2 text-xs text-warning-fg">{hint}</p>}
      </form>
      <form action={toggleTableAction} className="flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
        <input type="hidden" name="tableId" value={t.id} /><input type="hidden" name="active" value={t.isActive ? "0" : "1"} />
        <span className="text-muted-foreground">{t.isActive ? (t.busy ? "No se puede desactivar con una cuenta abierta" : "Activa") : "Desactivada"}</span>
        <Button size="sm" variant="outline" disabled={t.isActive && t.busy}>{t.isActive ? "Desactivar" : "Activar"}</Button>
      </form>
    </section>
  );
}
