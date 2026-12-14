"use client";
import { useEffect } from "react";

/** Registra el service worker solo en producción (en desarrollo interferiría con la recarga en caliente). No guarda datos: ver public/sw.js. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);   // si falla, la aplicación funciona igual (sin instalación)
  }, []);
  return null;
}
