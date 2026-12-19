"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

/**
 * Refresca los datos del servidor (el tiempo se calcula allá con marcas de tiempo guardadas). Pensado para tablets: Safari/iPadOS congela los temporizadores de una pestaña oculta
 * o con la pantalla bloqueada y puede devolver una página vieja desde su caché de «atrás/adelante», así que además del intervalo se actualiza al volver a ver la pantalla
 * (visibilitychange), al restaurarse la página (pageshow) y al volver la conexión. Con `showStatus` muestra la hora de la última actualización y, si pasó
 * demasiado, un aviso con botón para actualizar a mano: nunca se deja una pantalla de cocina vieja sin que se note.
 */
export function AutoRefresh({ seconds = 30, showStatus = false }: { seconds?: number; showStatus?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [last, setLast] = useState<number | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const wasPending = useRef(false);
  const busy = useRef(false);
  useEffect(() => { busy.current = pending; }, [pending]);
  // Una actualización a la vez: si la anterior sigue en camino no se lanza otra (varias en vuelo, al navegar, hacen que Next recargue la página vieja)
  const refresh = useCallback(() => { if (typeof document !== "undefined" && document.visibilityState === "hidden") return; if (busy.current) return; busy.current = true; start(() => router.refresh()); }, [router]);
  useEffect(() => {
    const id = setInterval(refresh, seconds * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", refresh); window.addEventListener("pageshow", onShow);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("online", refresh); window.removeEventListener("pageshow", onShow); };
  }, [refresh, seconds]);
  useEffect(() => { if (wasPending.current && !pending) setLast(Date.now()); wasPending.current = pending; }, [pending]);
  useEffect(() => { const t0 = setTimeout(() => { setLast(Date.now()); setNow(Date.now()); }, 0); const t = setInterval(() => setNow(Date.now()), 5000); return () => { clearTimeout(t0); clearInterval(t); }; }, []);
  if (!showStatus || last === null || now === null) return null;
  const stale = now - last > Math.max(seconds * 3, 20) * 1000;
  const time = new Date(last).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone: "America/Lima" });
  return (
    <p role="status" aria-live="polite" data-testid="refresh-status" data-stale={stale ? "1" : "0"} className={`flex flex-wrap items-center gap-2 text-xs ${stale ? "rounded-md border border-danger/40 bg-danger/10 p-2 font-semibold text-danger-fg" : "text-muted-foreground"}`}>
      {stale ? "Esta pantalla no se está actualizando." : <>Actualizado {time} · se renueva sola cada {seconds} s</>}
      <button type="button" onClick={refresh} className="min-h-9 rounded-md border border-border bg-background px-3 font-semibold text-foreground hover:bg-muted" data-testid="refresh-now">{pending ? "Actualizando…" : "Actualizar ahora"}</button>
    </p>
  );
}
