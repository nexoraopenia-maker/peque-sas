import * as React from "react";
import { cn } from "@/lib/utils";

/** <select> nativo con el estilo del sistema (accesible y rápido en móviles). Úsalo dentro de <Field>. */
export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn("h-11 w-full rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 aria-invalid:border-danger disabled:opacity-50", className)}
      {...props}
    />
  );
}
