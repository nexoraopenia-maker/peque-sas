/**
 * Verificación de quien retira al menor (lógica PURA). Sin fotos ni documentos escaneados: el personal compara el documento que le muestran
 * con lo registrado. Los dígitos tecleados se comparan y se descartan (solo se guarda «DNI_PARTIAL» o «MANUAL»).
 *
 * Política:
 *  - Persona AUTORIZADA con DNI registrado: debe teclear los últimos dígitos del documento y coincidir.
 *  - Persona AUTORIZADA sin DNI registrado: el personal confirma que verificó su documento (MANUAL).
 *  - APODERADO: la verificación es opcional; si teclea dígitos y no coinciden, se rechaza.
 */
export type PickupKind = "GUARDIAN" | "AUTHORIZED";
export type VerificationMethod = "NONE" | "DNI_PARTIAL" | "MANUAL";
export type VerifyFailure = "NEEDS_VERIFICATION" | "DNI_TOO_SHORT" | "DNI_MISMATCH";
export type VerifyResult = { ok: true; method: VerificationMethod } | { ok: false; reason: VerifyFailure };

export const MIN_DNI_DIGITS = 3;
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

export function verifyPickup(i: { kind: PickupKind; storedDni?: string | null; typed?: string | null; confirmed: boolean }): VerifyResult {
  const typed = digits(i.typed), stored = digits(i.storedDni);
  if (typed) {
    if (typed.length < MIN_DNI_DIGITS || typed.length > 12) return { ok: false, reason: "DNI_TOO_SHORT" };
    if (stored) return stored.endsWith(typed) ? { ok: true, method: "DNI_PARTIAL" } : { ok: false, reason: "DNI_MISMATCH" };
    // no hay DNI registrado con qué comparar: solo vale la confirmación del personal
    return i.confirmed ? { ok: true, method: "MANUAL" } : { ok: false, reason: "NEEDS_VERIFICATION" };
  }
  if (i.kind === "GUARDIAN") return { ok: true, method: "NONE" };
  if (stored) return { ok: false, reason: "NEEDS_VERIFICATION" };                 // con DNI registrado se exigen los dígitos, no basta marcar la casilla
  return i.confirmed ? { ok: true, method: "MANUAL" } : { ok: false, reason: "NEEDS_VERIFICATION" };
}

export function verifyMessage(r: VerifyFailure, storedDni: boolean): string {
  switch (r) {
    case "DNI_MISMATCH": return "Los dígitos del DNI no coinciden con el registrado: no entregues al menor. Si es un intento de retiro no autorizado, regístralo.";
    case "DNI_TOO_SHORT": return `Teclea al menos ${MIN_DNI_DIGITS} dígitos del DNI`;
    default: return storedDni ? "Esta persona figura con DNI: teclea los últimos dígitos del documento que te muestra" : "Verifica el documento de la persona y marca la confirmación";
  }
}

/** ¿La autorización sigue vigente? (fechas YYYY-MM-DD en hora de Lima; sin fecha = sin vencimiento; vence al final del día indicado) */
export const isStillValid = (validUntil: string | null | undefined, todayLima: string) => !validUntil || validUntil >= todayLima;
