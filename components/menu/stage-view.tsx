"use client";
import dynamic from "next/dynamic";
import { useState, useSyncExternalStore } from "react";
import type { VisualChoice } from "@/lib/menu/composition";
import type { Template } from "@/lib/menu/presets";
import { Stage } from "@/components/menu/stage";

/** `three` pesa: el visor 3D se descarga solo cuando el cliente toca «3D». */
const Stage3D = dynamic(() => import("./stage-3d"), { ssr: false, loading: () => <div className="flex aspect-square w-full items-center justify-center text-sm text-white/70">Cargando vista 3D…</div> });

let capable: boolean | null = null;
/** WebGL 2 y algo de memoria: en equipos muy justos la 3D traba el pedido. */
function can3d(): boolean {
  if (capable === null) {
    try {
      const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
      const context = document.createElement("canvas").getContext("webgl2");
      capable = context !== null && (memory === undefined || memory >= 2);
      context?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch { capable = false; }
  }
  return capable;
}
const noSubscription = () => () => {};
/** Plantillas con modelo 3D (como en Nexara: hamburguesa y pizza). El resto se ve siempre en 2.5D. */
export const HAS_3D = (t: Template): t is "BURGER" | "PIZZA" => t === "BURGER" || t === "PIZZA";

/**
 * El plato que se está armando, en 2.5D o en 3D. La 3D se ofrece solo si la plantilla la tiene y el equipo puede con ella; si falla a medio camino
 * —o no hay WebGL— queda la 2.5D sin interrumpir el pedido. Ambas son ilustraciones de referencia, no fotografías.
 */
export function StageView({ template, choices, label }: { template: Template; choices: VisualChoice[]; label: string }) {
  const [mode, setMode] = useState<"2D" | "3D">("2D");
  const [failed, setFailed] = useState(false);
  const supported = useSyncExternalStore(noSubscription, can3d, () => false);
  const offers3d = HAS_3D(template) && supported && !failed;
  const showing = offers3d && mode === "3D" ? "3D" : "2D";
  return (
    <>
      <div key={showing} className="mx-auto w-full">
        {showing === "3D" && HAS_3D(template) ? <Stage3D template={template} choices={choices} label={label} onFail={() => setFailed(true)} /> : <Stage template={template} choices={choices} label={label} />}
      </div>
      {offers3d && (
        <div role="group" aria-label="Tipo de vista" className="absolute top-2 left-2 flex gap-1 rounded-full bg-white/10 p-1 backdrop-blur">
          {(["2D", "3D"] as const).map((v) => <button key={v} type="button" aria-pressed={showing === v} onClick={() => setMode(v)} data-testid={`view-${v}`} className={`min-h-9 min-w-11 rounded-full px-3 text-sm font-bold ${showing === v ? "bg-white text-black" : "text-white/80"}`}>{v === "2D" ? "2.5D" : "3D"}</button>)}
        </div>
      )}
      {failed && <p role="status" className="absolute inset-x-0 top-2 text-center text-xs text-white/70">La vista 3D no está disponible en este equipo</p>}
      <span className="pointer-events-none absolute bottom-1 left-2 text-[10px] tracking-wide text-white/70 uppercase">{showing === "3D" ? "Modelo 3D de referencia" : "Ilustración de referencia"}</span>
    </>
  );
}
