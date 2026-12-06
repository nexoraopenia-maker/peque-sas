import { cn } from "@/lib/utils";

/** Marcador de carga. Decorativo: el contenedor que lo use debe llevar aria-busy / texto para lectores de pantalla. */
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-muted", className)} {...props} />;
}
