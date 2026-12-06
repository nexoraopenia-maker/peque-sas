"use client";
import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { THEME_KEY, type Theme } from "@/lib/theme";
import { Button } from "./button";

const subscribe = (cb: () => void) => { const o = new MutationObserver(cb); o.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] }); return () => o.disconnect(); };
const snapshot = (): Theme => (document.documentElement.classList.contains("dark") ? "dark" : "light");

/** Interruptor claro/oscuro. Lee el estado real de <html> (lo fija el script de <head>), así no hay desajuste de hidratación. */
export function ThemeToggle({ className, withLabel = false }: { className?: string; withLabel?: boolean }) {
  const theme = useSyncExternalStore(subscribe, snapshot, () => "light" as Theme);
  const next: Theme = theme === "dark" ? "light" : "dark";
  return (
    <Button
      type="button" variant="ghost" size={withLabel ? "default" : "icon"} className={className}
      aria-label={next === "dark" ? "Cambiar a modo oscuro" : "Cambiar a modo claro"}
      onClick={() => {
        document.documentElement.classList.toggle("dark", next === "dark");
        try { localStorage.setItem(THEME_KEY, next); } catch { /* sin almacenamiento: vale solo para esta visita */ }
      }}
    >
      {theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
      {withLabel && <span>{theme === "dark" ? "Modo claro" : "Modo oscuro"}</span>}
    </Button>
  );
}
