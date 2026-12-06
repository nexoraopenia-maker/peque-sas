"use client";
import * as React from "react";
import { cn } from "@/lib/utils";

type Tone = "success" | "danger" | "info";
type ToastItem = { id: number; message: string; tone: Tone };

// Almacén mínimo a nivel de módulo: `toast()` se puede llamar desde cualquier componente cliente.
let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(message: string, tone: Tone = "info", ms = 5000) {
  const id = nextId++;
  items = [...items, { id, message: message.slice(0, 200), tone }];
  emit();
  setTimeout(() => dismiss(id), ms);
}
function dismiss(id: number) { items = items.filter((i) => i.id !== id); emit(); }

const TONE: Record<Tone, string> = {
  success: "border-success/40 text-success-fg",
  danger: "border-danger/40 text-danger-fg",
  info: "border-info/40 text-info-fg",
};

/** Colocar una sola vez en el layout raíz. Región aria-live: se anuncia sin quitar el foco. */
export function Toaster() {
  const list = React.useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => items, () => items);
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[min(92vw,22rem)] flex-col gap-2">
      {list.map((t) => (
        <div key={t.id} role={t.tone === "danger" ? "alert" : "status"} className={cn("pointer-events-auto flex items-start justify-between gap-3 rounded-lg border bg-popover p-3 text-sm shadow-lg", TONE[t.tone])}>
          <span>{t.message}</span>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="Cerrar aviso" className="text-muted-foreground hover:text-foreground">×</button>
        </div>
      ))}
    </div>
  );
}
