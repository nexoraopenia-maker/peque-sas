// Cierre de sesión por inactividad (lógica pura). Se aplica en el navegador (ver components/dashboard/idle-logout.tsx);
// la sesión del servidor sigue venciendo a las 8 h (2 h para SuperAdmin). Limitación conocida: si se cierra la pestaña sin salir,
// la cookie sigue válida hasta su vencimiento.
export const WARN_BEFORE_MS = 60_000;

/** Minutos de inactividad permitidos por rol: más corto donde más poder hay; más largo en tablets de operación continua. */
export function idleMinutes(role: string): number {
  switch (role) {
    case "SUPERADMIN": return 15;
    case "OWNER": case "ADMIN": return 30;
    default: return 60; // RECEPTION, TEACHER
  }
}

export type IdleState = "active" | "warn" | "expired";
export function idleState(now: number, lastActivity: number, minutes: number): IdleState {
  const limit = minutes * 60_000, idle = now - lastActivity;
  if (idle >= limit) return "expired";
  return idle >= limit - WARN_BEFORE_MS ? "warn" : "active";
}
