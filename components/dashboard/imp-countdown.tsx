"use client";
import { useEffect, useState } from "react";

/** Minutos que quedan de la sesión de soporte. Al llegar a cero recarga: el servidor ya no reconoce la sesión y devuelve al SuperAdmin a su panel. */
export function ImpCountdown({ expiresAt }: { expiresAt: string }) {
  const end = new Date(expiresAt).getTime();
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => { const ms = end - Date.now(); setLeft(ms); if (ms <= 0) location.reload(); };
    tick();
    const t = setInterval(tick, 15_000);
    return () => clearInterval(t);
  }, [end]);
  if (left === null) return <span>termina {new Date(end).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" })}</span>;
  const min = Math.max(0, Math.ceil(left / 60_000));
  return <span>quedan <b>{min} min</b> (termina {new Date(end).toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" })})</span>;
}
