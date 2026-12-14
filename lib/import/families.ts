import { fold } from "@/lib/search/pure";

/**
 * Importación de familias (lógica PURA): títulos de columnas, validación fila por fila y plan de altas.
 * Una fila = un apoderado + un menor. El mismo apoderado puede repetirse en varias filas (varios hijos) y el mismo menor en dos filas con apoderados
 * distintos (padre y madre) si trae fecha de nacimiento. No hay acceso a la base de datos: lo existente se entrega ya consultado.
 */
export type Field = "guardianName" | "guardianDni" | "guardianPhone" | "guardianEmail" | "childName" | "childBirthDate" | "allergies" | "medicalAlerts" | "relationship";
export const FIELD_LABEL: Record<Field, string> = {
  guardianName: "apoderado", guardianDni: "dni", guardianPhone: "telefono", guardianEmail: "correo", childName: "menor",
  childBirthDate: "fecha_nacimiento", allergies: "alergias", medicalAlerts: "alertas_medicas", relationship: "parentesco",
};
export const REQUIRED: Field[] = ["guardianName", "childName"];
const ALIASES: Record<Field, string[]> = {
  guardianName: ["apoderado", "nombre apoderado", "nombre del apoderado", "padre o madre", "tutor", "guardian", "guardian name"],
  guardianDni: ["dni", "dni apoderado", "dni del apoderado", "documento", "documento apoderado", "guardian dni"],
  guardianPhone: ["telefono", "celular", "movil", "telefono apoderado", "celular apoderado", "whatsapp", "phone"],
  guardianEmail: ["correo", "email", "e mail", "correo apoderado", "correo electronico"],
  childName: ["menor", "nino", "nina", "hijo", "hija", "alumno", "nombre menor", "nombre del menor", "nombre del nino", "child", "child name"],
  childBirthDate: ["fecha nacimiento", "fecha de nacimiento", "nacimiento", "cumpleanos", "birthdate", "birth date"],
  allergies: ["alergias", "alergia", "allergies"],
  medicalAlerts: ["alertas medicas", "alerta medica", "alertas", "observaciones medicas", "medical alerts"],
  relationship: ["parentesco", "relacion", "vinculo", "relationship"],
};
const headKey = (h: string) => fold(h).replace(/[^a-z0-9]+/g, " ").trim();

/** Asigna cada columna del archivo a un campo por su título (sin tildes, mayúsculas ni guiones). Devuelve el error si falta una columna obligatoria. */
export function mapHeaders(headers: string[]): { ok: true; index: Partial<Record<Field, number>>; ignored: string[] } | { ok: false; error: string } {
  const index: Partial<Record<Field, number>> = {}; const ignored: string[] = [];
  headers.forEach((h, i) => {
    const k = headKey(h);
    const f = (Object.keys(ALIASES) as Field[]).find((x) => ALIASES[x].includes(k));
    if (f && index[f] === undefined) index[f] = i; else if (k) ignored.push(h.trim().slice(0, 40));
  });
  const missing = REQUIRED.filter((f) => index[f] === undefined);
  if (missing.length) return { ok: false, error: `Faltan columnas obligatorias: ${missing.map((f) => `«${FIELD_LABEL[f]}»`).join(" y ")}. Usa la plantilla de ejemplo.` };
  return { ok: true, index, ignored };
}

export type ImportRow = { line: number; guardianName: string; guardianDni: string | null; guardianPhone: string | null; guardianEmail: string | null; childName: string; childBirthDate: string | null; allergies: string | null; medicalAlerts: string | null; relationship: string | null };

const clean = (s: string | undefined) => (s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** «15/03/2021», «2021-03-15» o «15-03-2021» → «2021-03-15» (o null si no es una fecha real). */
export function parseDate(s: string): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s) ?? ((x) => (x ? [x[0], x[3], x[2], x[1]] : null))(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
}

/** Valida una fila con las mismas reglas del formulario de familias y rangos razonables. */
export function validateRow(line: number, cells: string[], index: Partial<Record<Field, number>>, today: string): { ok: true; row: ImportRow } | { ok: false; errors: string[] } {
  const get = (f: Field) => clean(index[f] === undefined ? "" : cells[index[f]!]);
  const errors: string[] = [];
  const guardianName = get("guardianName"), childName = get("childName");
  if (guardianName.length < 2 || guardianName.length > 120) errors.push("apoderado: de 2 a 120 caracteres");
  if (childName.length < 2 || childName.length > 120) errors.push("menor: de 2 a 120 caracteres");
  let dni: string | null = null; const rawDni = get("guardianDni").replace(/[\s.\-]/g, "");
  if (rawDni) { if (/^\d{8}$/.test(rawDni) || /^[A-Za-z0-9]{9,12}$/.test(rawDni)) dni = rawDni.toUpperCase(); else errors.push("dni: 8 dígitos (o 9 a 12 letras/números para carné de extranjería)"); }
  let phone: string | null = null; const rawPhone = get("guardianPhone");
  if (rawPhone) { const d = rawPhone.replace(/\D/g, ""); const n = d.length === 11 && d.startsWith("51") ? d.slice(2) : d; if (n.length >= 7 && n.length <= 15) phone = n; else errors.push("telefono: de 7 a 15 dígitos"); }
  let email: string | null = null; const rawMail = get("guardianEmail");
  if (rawMail) { if (EMAIL.test(rawMail) && rawMail.length <= 120) email = rawMail.toLowerCase(); else errors.push("correo: no parece válido"); }
  let birth: string | null = null; const rawBirth = get("childBirthDate");
  if (rawBirth) {
    birth = parseDate(rawBirth);
    if (!birth) errors.push("fecha_nacimiento: usa AAAA-MM-DD o DD/MM/AAAA");
    else if (birth > today) { errors.push("fecha_nacimiento: no puede ser futura"); birth = null; }
    else if (birth < `${Number(today.slice(0, 4)) - 25}${today.slice(4)}`) { errors.push("fecha_nacimiento: el menor tendría más de 25 años"); birth = null; }
  }
  const allergies = get("allergies"), medical = get("medicalAlerts"), rel = get("relationship");
  if (allergies.length > 500) errors.push("alergias: máximo 500 caracteres");
  if (medical.length > 500) errors.push("alertas_medicas: máximo 500 caracteres");
  if (rel.length > 40) errors.push("parentesco: máximo 40 caracteres");
  if (errors.length) return { ok: false, errors };
  return { ok: true, row: { line, guardianName, guardianDni: dni, guardianPhone: phone, guardianEmail: email, childName, childBirthDate: birth, allergies: allergies || null, medicalAlerts: medical || null, relationship: rel || null } };
}

// ---------- Plan ----------
export type Existing = {
  guardiansByDni: Map<string, string>;                 // dni normalizado → id de apoderado existente
  guardiansByPhone: Map<string, string>;               // últimos 9 dígitos → id
  childrenByGuardian: Map<string, { name: string; birth: string | null }[]>;   // id de apoderado existente → sus menores (nombre plegado)
};
export const phoneKey = (p: string | null) => (p && p.length >= 9 ? p.slice(-9) : null);

export type PlannedGuardian = { key: string; existingId: string | null; fullName: string; dni: string | null; phone: string | null; email: string | null };
export type PlannedChild = { key: string; fullName: string; birthDate: string | null; allergies: string | null; medicalAlerts: string | null };
export type PlannedLink = { childKey: string; guardianKey: string; relationship: string | null };
export type Skipped = { line: number; reason: string };
export type Plan = { guardians: PlannedGuardian[]; children: PlannedChild[]; links: PlannedLink[]; skipped: Skipped[]; newGuardians: number; newChildren: number; linkedGuardians: number };

export function planImport(rows: ImportRow[], ex: Existing): Plan {
  const guardians = new Map<string, PlannedGuardian>(), children = new Map<string, PlannedChild>(), linkSet = new Set<string>();
  const links: PlannedLink[] = [], skipped: Skipped[] = [];
  for (const r of rows) {
    // Apoderado: por DNI, luego por teléfono, luego por nombre dentro del archivo; si ya existe en el sistema se reutiliza (no se duplica)
    const pk = phoneKey(r.guardianPhone);
    const existingId = (r.guardianDni && ex.guardiansByDni.get(r.guardianDni)) || (pk && ex.guardiansByPhone.get(pk)) || null;
    const gKey = existingId ? `e:${existingId}` : r.guardianDni ? `dni:${r.guardianDni}` : pk ? `tel:${pk}` : `nom:${fold(r.guardianName)}`;
    if (!guardians.has(gKey)) guardians.set(gKey, { key: gKey, existingId, fullName: r.guardianName, dni: r.guardianDni, phone: r.guardianPhone, email: r.guardianEmail });
    else { const g = guardians.get(gKey)!; g.dni ??= r.guardianDni; g.phone ??= r.guardianPhone; g.email ??= r.guardianEmail; }   // completa datos faltantes de filas repetidas
    const nameKey = fold(r.childName).replace(/\s+/g, " ");
    // ¿El menor ya existe con ese apoderado?
    if (existingId && (ex.childrenByGuardian.get(existingId) ?? []).some((c) => c.name === nameKey && (c.birth === r.childBirthDate || c.birth === null || r.childBirthDate === null))) { skipped.push({ line: r.line, reason: "ese menor ya está registrado con ese apoderado" }); continue; }
    // Un mismo menor con fecha de nacimiento en dos filas (padre y madre) es UN menor con dos apoderados; sin fecha solo se unifica con el mismo apoderado
    const cKey = r.childBirthDate ? `${nameKey}|${r.childBirthDate}` : `${nameKey}|g:${gKey}`;
    if (!children.has(cKey)) children.set(cKey, { key: cKey, fullName: r.childName, birthDate: r.childBirthDate, allergies: r.allergies, medicalAlerts: r.medicalAlerts });
    else { const c = children.get(cKey)!; c.allergies ??= r.allergies; c.medicalAlerts ??= r.medicalAlerts; }
    const lk = `${cKey}>${gKey}`;
    if (linkSet.has(lk)) { skipped.push({ line: r.line, reason: "fila repetida (mismo menor y mismo apoderado)" }); continue; }
    linkSet.add(lk); links.push({ childKey: cKey, guardianKey: gKey, relationship: r.relationship });
  }
  const used = new Set(links.map((l) => l.guardianKey));
  const g = [...guardians.values()].filter((x) => used.has(x.key));
  return { guardians: g, children: [...children.values()], links, skipped, newGuardians: g.filter((x) => !x.existingId).length, newChildren: children.size, linkedGuardians: g.filter((x) => x.existingId).length };
}

export const TEMPLATE_CSV = "﻿" + [
  "apoderado,dni,telefono,correo,menor,fecha_nacimiento,alergias,alertas_medicas,parentesco",
  "María Pérez,40111222,987654321,maria@example.com,Luis Pérez,2021-03-15,Maní,,Madre",
  "María Pérez,40111222,987654321,maria@example.com,Ana Pérez,15/08/2019,,Asma,Madre",
  "Juan Soto,,955123456,,Luis Pérez,2021-03-15,Maní,,Padre",
].join("\r\n") + "\r\n";
