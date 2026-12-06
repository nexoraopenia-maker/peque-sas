"use client";

/** Último recurso: falla del propio layout raíz. No puede depender de estilos ni componentes de la app. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <div role="alert" style={{ maxWidth: 360, padding: 24, textAlign: "center" }}>
          <p>Ocurrió un error inesperado. Intenta de nuevo.</p>
          <button type="button" onClick={reset} style={{ padding: "10px 16px", cursor: "pointer" }}>Reintentar</button>
        </div>
      </body>
    </html>
  );
}
