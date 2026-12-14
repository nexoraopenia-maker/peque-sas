"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";

/**
 * Error inesperado DENTRO de una pantalla del panel: el menú y la sesión siguen visibles (a diferencia del error global) y la persona puede reintentar
 * o ir a otra pantalla. No muestra detalles técnicos; el código sirve para que soporte lo encuentre en los registros del servidor.
 */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("[ui] error de pantalla:", error.digest ?? error.name); }, [error]);
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 py-10" data-testid="dashboard-error">
      <Alert tone="danger">
        <b>No pudimos mostrar esta pantalla.</b> El resto del sistema sigue funcionando y no se perdió ningún dato. Puedes reintentar; si el problema continúa, avisa a soporte{error.digest ? ` indicando el código ${error.digest}` : ""}.
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={reset}>Reintentar</Button>
        <Link href="/dashboard" className="inline-flex min-h-11 items-center rounded-md border border-input px-4 text-sm font-medium hover:bg-muted">Ir al inicio</Link>
      </div>
    </div>
  );
}
