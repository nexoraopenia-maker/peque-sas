"use client";
import { useEffect, useState } from "react";
import { idleState, type IdleState } from "@/lib/auth/idle";
import { idleLogoutAction } from "@/actions/auth";
import { Button } from "@/components/ui/button";

const KEY = "pq_last_activity";
const read = () => { try { const v = Number(localStorage.getItem(KEY)); return Number.isFinite(v) && v > 0 ? v : Date.now(); } catch { return Date.now(); } };
const write = (t: number) => { try { localStorage.setItem(KEY, String(t)); } catch { /* sin almacenamiento: solo cuenta esta pestaña */ } };

/**
 * Cierra la sesión tras `minutes` sin actividad (clic, tecla, toque o desplazamiento) en cualquier pestaña. Avisa 60 s antes.
 * Usa marcas de tiempo (no un temporizador largo) para que funcione aunque el dispositivo se suspenda.
 */
export function IdleLogout({ minutes }: { minutes: number }) {
  const [state, setState] = useState<IdleState>("active");
  useEffect(() => {
    let last = Date.now();
    write(last);
    const touch = () => { last = Date.now(); write(last); setState("active"); };
    const events = ["pointerdown", "keydown", "touchstart", "scroll"] as const;
    let lastWrite = 0;
    const onActivity = () => { const n = Date.now(); if (n - lastWrite > 5000) { lastWrite = n; touch(); } };
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    const tick = setInterval(() => {
      const s = idleState(Date.now(), Math.max(last, read()), minutes);
      setState(s);
      if (s === "expired") { clearInterval(tick); void idleLogoutAction(); }
    }, 5000);
    return () => { clearInterval(tick); events.forEach((e) => window.removeEventListener(e, onActivity)); };
  }, [minutes]);

  if (state !== "warn") return null;
  return (
    <div role="alertdialog" aria-live="assertive" aria-label="Aviso de inactividad" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-lg border border-warning/40 bg-popover p-3 text-sm text-warning-fg shadow-lg">
      <span>Tu sesión se cerrará en menos de un minuto por inactividad.</span>
      <Button type="button" size="sm" onClick={() => { const n = Date.now(); write(n); setState("active"); }}>Seguir conectado</Button>
    </div>
  );
}
