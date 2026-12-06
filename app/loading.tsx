import { Skeleton } from "@/components/ui/skeleton";

/** Se muestra mientras una ruta carga (casi todas son dinámicas): evita la pantalla en blanco al navegar. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="space-y-4 p-4 md:p-8">
      <span className="sr-only">Cargando…</span>
      <Skeleton className="h-8 w-56" />
      <div className="grid gap-3 sm:grid-cols-3"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      <Skeleton className="h-48" />
    </div>
  );
}
