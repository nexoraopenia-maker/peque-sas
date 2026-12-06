import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Campo de formulario con etiqueta SIEMPRE visible (no solo placeholder), ayuda y error asociados al control
 * (aria-describedby / aria-invalid). Uso: <Field label="Nombre" error={e}><Input name="name" /></Field>
 */
export function Field({ label, hint, error, className, children }: { label: string; hint?: string; error?: string; className?: string; // eslint-disable-next-line @typescript-eslint/no-explicit-any -- el control puede ser Input, Select u otro: se le inyectan id y aria-*
  children: React.ReactElement<any> }) {
  const id = React.useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {React.cloneElement(children, { id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && !error && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-err`} role="alert" className="text-xs text-danger-fg">{error}</p>}
    </div>
  );
}
