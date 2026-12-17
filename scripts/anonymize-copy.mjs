// Anonimiza una COPIA LOCAL de producción antes de usarla en un ensayo de migración.
// Uso: node scripts/anonymize-copy.mjs file:/ruta/copia.db
// Seguridad:
//  - SOLO acepta bases `file:` (nunca una URL remota): no se puede apuntar por error a producción.
//  - No imprime filas ni valores: solo cuántas columnas y filas se tocaron.
//  - Reemplaza nombres, DNI, teléfonos, correos, direcciones, notas médicas y de texto libre, contactos de WhatsApp y datos de comprobantes;
//    desplaza las fechas de nacimiento; sustituye los hashes de contraseña y vacía tokens y códigos.
//  - Es determinista (se basa en el rowid) para que dos ensayos sean comparables, y no guarda ninguna tabla de equivalencias.
import { createClient } from "@libsql/client";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";

const target = process.argv[2];
if (!target || !target.startsWith("file:")) { console.error("Uso: node scripts/anonymize-copy.mjs file:/ruta/copia.db (solo bases locales file:)"); process.exit(1); }
const c = createClient({ url: target });

const tables = new Set((await c.execute(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)).rows.map((r) => String(r.name)));
const cols = async (t) => new Set((await c.execute(`PRAGMA table_info("${t}")`)).rows.map((r) => String(r.name)));

// tabla → { columna: expresión SQL del valor falso (se aplica solo si la columna no es NULL) }
const N = "rowid";
const FAKE = {
  Tenant: { legalName: `'Empresa anónima ' || ${N}`, ruc: `printf('2%010d', ${N})`, address: `'Dirección anónima ' || ${N}`, phone: `printf('9%08d', ${N})`, suspendedReason: `'motivo anonimizado'`, portalCode: null },
  User: { email: `'usuario-' || ${N} || '@anonimo.example.test'`, name: `'Usuario ' || ${N}` },
  Guardian: { fullName: `'Apoderado ' || ${N}`, dni: `printf('7%07d', ${N})`, phone: `printf('9%08d', ${N})`, phoneDigits: `printf('9%08d', ${N})`, email: `'apoderado-' || ${N} || '@anonimo.example.test'` },
  Child: { fullName: `'Menor ' || ${N}`, allergies: `'alergia anonimizada'`, medicalAlerts: `'alerta anonimizada'` },
  ChildGuardian: { relationship: `'Familiar'` },
  AuthorizedPickup: { fullName: `'Autorizado ' || ${N}`, dni: `printf('6%07d', ${N})`, phone: `printf('9%08d', ${N})`, relationship: `'Familiar'` },
  PickupEvent: { personName: `'Persona ' || ${N}`, note: `'nota anonimizada'` },
  PlaygroundSession: { pickedUpBy: `'Persona ' || ${N}`, notes: `'nota anonimizada'` },
  PlaygroundIncident: { description: `'incidencia anonimizada'` },
  DaycareAttendance: { pickedUpBy: `'Persona ' || ${N}`, notes: `'nota anonimizada'` },
  DaycareIncident: { description: `'incidencia anonimizada'` },
  DaycareLog: { notes: `'nota anonimizada'` },
  DaycareNotification: { message: `'mensaje anonimizado'` },
  DaycareProfile: { pediatricianPhone: `printf('9%08d', ${N})`, dietaryNotes: `'nota anonimizada'`, emergencyContactName: `'Contacto ' || ${N}`, emergencyContactPhone: `printf('9%08d', ${N})` },
  IncidentRevision: { previousDescription: `'texto anonimizado'` },
  Reservation: { contactName: `'Contacto ' || ${N}`, contactPhone: `printf('9%08d', ${N})`, details: `'detalle anonimizado'`, notes: `'nota anonimizada'` },
  Sale: { notes: `'nota anonimizada'` },
  Expense: { description: `'gasto anonimizado'`, voidReason: `'motivo anonimizado'` },
  Refund: { reason: `'motivo anonimizado'` },
  ScheduleBlock: { reason: `'motivo anonimizado'` },
  StockMovement: { reason: `'motivo anonimizado'` },
  LoyaltyLedger: { note: `'nota anonimizada'` },
  CampaignRecipient: { childFirstName: `'Menor'` },
  ConversationNote: { body: `'nota anonimizada'` },
  WhatsAppConversation: { waId: `printf('519%08d', ${N})`, contactName: `'Contacto ' || ${N}`, handoffReason: null },
  WhatsAppMessage: { body: `'mensaje anonimizado'`, errorDetail: null, mediaFilename: null },
  SunatDocument: { customerDocNumber: `printf('7%07d', ${N})`, customerName: `'Cliente ' || ${N}`, customerAddress: `'Dirección anónima'`, customerEmail: `'cliente-' || ${N} || '@anonimo.example.test'`, xml: null, qr: null },
  SunatConfig: { rucEmisor: `printf('2%010d', ${N})`, razonSocial: `'Empresa anónima ' || ${N}`, sunatTokenEnc: null, sunatTokenLast4: null },
  WhatsAppConfig: { ownerAlertPhone: null, displayPhoneNumber: null, verifiedName: null, accessTokenEnc: `'x'`, accessTokenLast4: `'0000'`, verifyTokenEnc: `'x'`, verifyTokenHash: `'x'` },
  Impersonation: { reason: `'motivo anonimizado'`, endedReason: null },
  SaasInvoice: { rejectedReason: null },
  Account: { label: `'Cuenta ' || ${N}` },
  AccountLine: { voidReason: `'motivo anonimizado'` },
  PlayCapacityException: { reason: `'motivo anonimizado'` },
};

let touchedCols = 0, touchedRows = 0;
for (const [t, map] of Object.entries(FAKE)) {
  if (!tables.has(t)) continue;
  const have = await cols(t);
  const sets = [];
  for (const [col, expr] of Object.entries(map)) {
    if (!have.has(col)) continue;
    sets.push(`"${col}" = CASE WHEN "${col}" IS NULL THEN NULL ELSE ${expr === null ? "NULL" : expr} END`);
  }
  if (!sets.length) continue;
  try {
    const r = await c.execute(`UPDATE "${t}" SET ${sets.join(", ")}`);
    touchedCols += sets.length; touchedRows += r.rowsAffected;
  } catch (e) {
    // columna NOT NULL sin valor posible: se reintenta columna a columna con el valor falso (nunca NULL)
    for (const s of sets) { try { const r = await c.execute(`UPDATE "${t}" SET ${s}`); touchedCols++; touchedRows += r.rowsAffected; } catch { console.error(`  (omitida ${t}: ${String(e.message).slice(0, 80)})`); } }
  }
}

// Fechas de nacimiento: se desplazan entre 1 y 28 días (la edad sigue siendo coherente)
if (tables.has("Child") && (await cols("Child")).has("birthDate")) {
  const rows = (await c.execute(`SELECT rowid AS id, birthDate FROM "Child" WHERE birthDate IS NOT NULL`)).rows;
  for (const r of rows) {
    const d = new Date(String(r.birthDate));
    if (Number.isNaN(d.getTime())) continue;
    d.setUTCDate(d.getUTCDate() + 1 + (Number(r.id) % 28));
    await c.execute({ sql: `UPDATE "Child" SET birthDate = ? WHERE rowid = ?`, args: [d.toISOString(), r.id] });
  }
  touchedCols++; touchedRows += rows.length;
}

// Contraseñas: hashes nuevos de contraseñas aleatorias que no se guardan en ningún sitio
if (tables.has("User")) {
  const hash = await bcrypt.hash(randomUUID(), 4);
  const r = await c.execute({ sql: `UPDATE "User" SET passwordHash = ?`, args: [hash] });
  touchedCols++; touchedRows += r.rowsAffected;
}

// Códigos y tokens de acceso
for (const [t, set] of [["ParentAccessCode", `codeHash = 'x'`], ["UserInvite", `tokenHash = 'x' || rowid`]]) {
  if (!tables.has(t)) continue;
  try { await c.execute(`UPDATE "${t}" SET ${set}`); } catch { /* sin filas o columna distinta */ }
}

console.log(`Anonimizadas ${touchedCols} columnas (${touchedRows} filas actualizadas) en ${target.replace(/^file:/, "").split("/").pop()}. No se imprimió ningún dato.`);
c.close();
