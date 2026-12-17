"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { STATE_LABEL, formatClock, formatDuration, stateAt, type SessionState } from "@/lib/playground/time";

/**
 * Alertas de tiempo en recepción. El tiempo real lo decide el servidor con timestamps persistidos; aquí solo se DIBUJA el reloj a partir de esos
 * instantes (ajustados a la hora del servidor), nunca se acumula un cronómetro propio: recargar o abrir otra pantalla da el mismo resultado.
 */
export type TimelineItem = { id: string; name: string; bracelet: string; warnAt: number; dueAt: number; billedFrom: number };

const DOT: Record<SessionState, string> = { ACTIVE: "bg-success", DUE_SOON: "bg-warning", TIME_UP: "bg-danger animate-pulse", EXCEEDED: "bg-tolerance" };
const TEXT: Record<SessionState, string> = { ACTIVE: "text-success-fg", DUE_SOON: "text-warning-fg", TIME_UP: "text-danger-fg", EXCEEDED: "text-tolerance-fg" };
/** El estado no se distingue SOLO por color: lleva su símbolo y su texto. */
const ICON: Record<SessionState, string> = { ACTIVE: "●", DUE_SOON: "⚠", TIME_UP: "⏰", EXCEEDED: "⛔" };
const STORE = "peques-sound";
const listeners = new Set<() => void>();
const subscribeStore = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const readStore = () => { try { return localStorage.getItem(STORE); } catch { return null; } };
const writeStore = (v: string) => { try { localStorage.setItem(STORE, v); } catch { /* sin almacenamiento */ } listeners.forEach((l) => l()); };

/** Hora del servidor en este instante: se calcula al montar (la diferencia con el reloj del equipo) y se mantiene. */
function useServerClock(serverNow: number) {
  const offset = useRef(0);
  const [now, setNow] = useState(serverNow);                    // primer dibujo con la hora del servidor: idéntico en servidor y navegador
  useEffect(() => {
    offset.current = serverNow - Date.now();
    const tick = () => setNow(Date.now() + offset.current);
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [serverNow]);
  return now;
}

/** Estado y cuenta regresiva de UNA sesión (se ve en cada tarjeta). */
export function SessionClock({ item, checkInAt, serverNow }: { item: Pick<TimelineItem, "warnAt" | "dueAt" | "billedFrom">; checkInAt: number; serverNow: number }) {
  const now = useServerClock(serverNow);
  const st = stateAt(item, now);
  const left = item.dueAt - now;
  return (
    <span className="block space-y-0.5" data-testid="session-clock" data-state={st}>
      <span className={`flex items-center gap-2 text-sm font-medium ${TEXT[st]}`}><span className={`inline-block size-3 rounded-full ${DOT[st]}`} aria-hidden /><span aria-hidden>{ICON[st]}</span>{STATE_LABEL[st]}</span>
      <span className="block text-sm text-muted-foreground">Transcurrido {formatDuration(now - checkInAt)} · {left >= 0 ? "Restan" : "Pasado"} {formatDuration(Math.abs(left))}</span>
    </span>
  );
}

function beep(ctx: AudioContext, times: number, freq: number) {
  for (let i = 0; i < times; i++) {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.32;
    o.type = "sine"; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.28);
  }
}

/** Banner con quién está por vencer, agotado o excedido, y sonido (activado con un clic: los navegadores no permiten sonar sin interacción). */
export function LiveAlerts({ items, serverNow, soundDefault, seconds = false }: { items: TimelineItem[]; serverNow: number; soundDefault: boolean; /** cuenta regresiva con segundos (mm:ss), como en el panel principal */ seconds?: boolean }) {
  const now = useServerClock(serverNow);
  const [sound, setSound] = useState(false);
  const saved = useSyncExternalStore(subscribeStore, readStore, () => null);   // preferencia guardada (en el servidor no existe)
  const available = soundDefault;
  const ctx = useRef<AudioContext | null>(null);
  const prev = useRef<Map<string, SessionState>>(new Map());
  const lastRepeat = useRef(0);

  const enable = useCallback(() => {
    try {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return;
      ctx.current ??= new C();
      void ctx.current.resume();
      beep(ctx.current, 1, 660);
      setSound(true); writeStore("on");
    } catch { /* sin audio disponible: las alertas visibles siguen funcionando */ }
  }, []);
  const disable = () => { setSound(false); writeStore("off"); };

  const states = items.map((i) => ({ ...i, st: stateAt(i, now) }));
  const alerting = states.filter((s) => s.st !== "ACTIVE");

  useEffect(() => {
    // Suena al CAMBIAR de estado (no por lo que ya estaba así al abrir la pantalla) y se repite cada 2 min mientras haya agotados o excedidos
    let sev = 0, rep = false;
    for (const i of items) {
      const st = stateAt(i, now), before = prev.current.get(i.id);
      if (before !== undefined && before !== st) sev = Math.max(sev, st === "DUE_SOON" ? 1 : st === "TIME_UP" ? 2 : st === "EXCEEDED" ? 3 : 0);
      prev.current.set(i.id, st);
      if (st === "TIME_UP" || st === "EXCEEDED") rep = true;
    }
    if (!rep) lastRepeat.current = 0; else if (lastRepeat.current === 0) lastRepeat.current = now;
    if (sev === 0 && rep && now - lastRepeat.current >= 120_000) { sev = 2; lastRepeat.current = now; }
    if (sev > 0 && sound && ctx.current) beep(ctx.current, sev, sev === 1 ? 660 : sev === 2 ? 880 : 990);
  }, [items, now, sound]);

  const wantsSound = available && (saved ?? "on") === "on";
  return (
    <section aria-label="Alertas de tiempo" className="space-y-2" data-testid="live-alerts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{alerting.length === 0 ? "Ningún menor por vencer." : `${alerting.length} menor${alerting.length === 1 ? "" : "es"} requiere${alerting.length === 1 ? "" : "n"} atención.`}</p>
        {available && (sound
          ? <button type="button" onClick={disable} className="rounded-md border border-input px-2 py-1 text-xs" data-testid="sound-off">🔔 Sonido activado · silenciar</button>
          : <button type="button" onClick={enable} className={`rounded-md border px-2 py-1 text-xs ${wantsSound ? "border-warning/40 bg-warning/10" : "border-input"}`} data-testid="sound-on">🔕 {wantsSound ? "Toca para activar el sonido de alertas" : "Activar sonido"}</button>)}
      </div>
      <ul aria-live="polite" className="space-y-1">
        {alerting.map((s) => (
          <li key={s.id} data-testid="alert-row" data-state={s.st} className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm ${s.st === "DUE_SOON" ? "border-warning/50 bg-warning/10" : s.st === "TIME_UP" ? "border-danger/40 bg-danger/10" : "border-tolerance/60 bg-tolerance/15"}`}>
            <span><b>{s.name}</b> <span className="text-muted-foreground">#{s.bracelet}</span></span>
            <span className={`font-medium ${TEXT[s.st]}`}><span aria-hidden>{ICON[s.st]}</span> {STATE_LABEL[s.st]} · {s.dueAt - now >= 0 ? `restan ${seconds ? formatClock(s.dueAt - now) : formatDuration(s.dueAt - now)}` : `pasado ${seconds ? formatClock(now - s.dueAt) : formatDuration(now - s.dueAt)}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
