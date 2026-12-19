import { z } from "zod";

/**
 * Lógica pura de la gestión de trabajadores (V2-20): validación de datos y marca de «baja».
 * Un trabajador con historial operativo no se borra (auditoría, caja y tickets apuntan a su id): se da de baja, se libera su correo
 * (queda con un correo técnico que no puede iniciar sesión ni recibir mensajes) y se cierran sus sesiones.
 */
export const RETIRED_DOMAIN = "baja.invalid";
export const isRetiredEmail = (email: string) => email.toLowerCase().endsWith(`@${RETIRED_DOMAIN}`);
/** Correo técnico de una cuenta dada de baja: único por usuario y con un dominio reservado (.invalid, RFC 2606). */
export const retiredEmail = (userId: string) => `baja-${userId.toLowerCase().replace(/[^a-z0-9]/g, "")}@${RETIRED_DOMAIN}`;

export const DELETE_CONFIRMATION = "ELIMINAR";

const name = z.string().trim().min(2, "El nombre es muy corto").max(120);
const email = z.string().trim().toLowerCase().pipe(z.email("Correo no válido")).refine((v) => !isRetiredEmail(v), "Ese dominio no se puede usar");

export const workerEditSchema = z.object({ id: z.string().min(1).max(64), name, email });
export type WorkerEdit = z.infer<typeof workerEditSchema>;

/** Misma política que el cambio de contraseña propio: mínimo 10 caracteres. Vacío = generar una temporal segura. */
export function parseNewPassword(raw: unknown): { ok: true; password: string | null } | { ok: false; error: string } {
  const v = typeof raw === "string" ? raw : "";
  if (v.trim() === "") return { ok: true, password: null };
  if (v.length < 10) return { ok: false, error: "La contraseña debe tener al menos 10 caracteres" };
  if (v.length > 100) return { ok: false, error: "La contraseña es demasiado larga (máximo 100)" };
  return { ok: true, password: v };
}

/** El borrado exige escribir la palabra exacta (sin importar mayúsculas ni espacios alrededor). */
export const isDeleteConfirmed = (raw: unknown) => typeof raw === "string" && raw.trim().toUpperCase() === DELETE_CONFIRMATION;
