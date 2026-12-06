"use client";
import { useState } from "react";
import { Button } from "./button";

/** Campo de solo lectura con botón «Copiar». Si el portapapeles no está disponible, el texto queda seleccionable. */
/** `labelledBy` es el id del texto VISIBLE que describe el campo (p. ej. un párrafo encima). */
export function CopyLink({ value, labelledBy }: { value: string; labelledBy: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <input readOnly value={value} aria-labelledby={labelledBy} onFocus={(e) => e.currentTarget.select()} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-xs" />
      <Button type="button" size="sm" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* el usuario puede copiar a mano */ } }}>
        {copied ? "Copiado" : "Copiar"}
      </Button>
    </div>
  );
}
