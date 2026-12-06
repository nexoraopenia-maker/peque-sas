import { z } from "zod";
import { isValidRuc } from "@/lib/sunat/pure";
import { MODULE_KEYS, BUSINESS_TYPES } from "./pure";
import { explainSet, type ModuleKey } from "@/lib/plans/modules";

// Lógica pura del alta de un cliente REAL (sin BD): validación del formulario y del teléfono para el enlace de WhatsApp.
export const MAX_TRIAL_DAYS = 60;

const clean = (max: number) => z.string().trim().max(max).transform((v) => v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim());
const optional = (max: number) => clean(max).optional().transform((v) => (v ? v : undefined));

export const clientSchema = z.object({
  name: clean(80).pipe(z.string().min(3, "El nombre comercial debe tener al menos 3 caracteres")),
  businessType: z.enum(BUSINESS_TYPES, { error: "Elige el tipo de negocio" }),
  legalName: optional(120),
  ruc: z.string().trim().optional().transform((v) => (v ? v : undefined)).refine((v) => v === undefined || isValidRuc(v), { message: "El RUC no es válido (11 dígitos con dígito verificador)" }),
  address: optional(200),
  phone: optional(30),
  ownerName: clean(80).pipe(z.string().min(2, "Escribe el nombre del propietario")),
  ownerEmail: z.string().trim().toLowerCase().pipe(z.email("El correo del propietario no es válido")),
  ownerPhone: optional(30),
  planId: z.string().trim().min(1, "Elige un plan").max(64),
  // Vacío = todos los módulos del plan
  modules: z.array(z.enum(MODULE_KEYS as [ModuleKey, ...ModuleKey[]])).default([]).superRefine((m, ctx) => { const e = explainSet(m)[0]; if (e) ctx.addIssue({ code: "custom", message: e }); }),
  // «Cargar datos de ejemplo»: desactivado por defecto; solo siembra configuración típica (tarifas, paquetes de cuponera, espacios), nunca familias
  seedSample: z.boolean().default(false),
  trialDays: z.coerce.number().int().min(1, "La prueba debe durar al menos 1 día").max(MAX_TRIAL_DAYS, `La prueba no puede superar ${MAX_TRIAL_DAYS} días`).default(7),
});
export type ClientInput = z.infer<typeof clientSchema>;

/** Número peruano para wa.me (solo dígitos con prefijo 51). Devuelve null si no parece un celular peruano. */
export function waDigits(raw: string | undefined | null): string | null {
  const d = (raw ?? "").replace(/\D/g, "");
  if (/^9\d{8}$/.test(d)) return `51${d}`;
  if (/^519\d{8}$/.test(d)) return d;
  return null;
}
export const waLink = (digits: string, message: string) => `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
