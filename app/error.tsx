"use client";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";

/** Error inesperado en una ruta: mensaje claro y reintento, sin detalles técnicos para el usuario. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("[ui] error de ruta:", error.digest ?? error.name); }, [error]);
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
      <Alert tone="danger">Algo salió mal. Puedes reintentar; si el problema continúa, avisa a soporte{error.digest ? ` indicando el código ${error.digest}` : ""}.</Alert>
      <Button type="button" onClick={reset}>Reintentar</Button>
    </main>
  );
}
