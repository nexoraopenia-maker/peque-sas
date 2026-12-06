import "server-only";
import { db } from "@/lib/db";
import { BillingError } from "@/lib/billing/errors";
import { audit } from "@/lib/audit";
import { assertSuperAdmin } from "./service";

/**
 * Exportación de los datos de UN cliente (portabilidad / cierre de cuenta). Reglas:
 *  - Solo SuperAdmin, con motivo obligatorio (≥ 10 caracteres) y auditoría (quién, cuándo, por qué y cuántas filas).
 *  - NUNCA incluye credenciales ni secretos: contraseñas y hashes, tokens y claves cifradas de WhatsApp/SUNAT, códigos de acceso del portal,
 *    invitaciones ni ninguna columna binaria (PDF/XML de comprobantes). Tampoco los mensajes de WhatsApp ni las sesiones de soporte.
 *  - Sí incluye lo operativo del cliente, también datos de menores y familias (son datos del propio cliente): por eso el archivo se descarga,
 *    no se muestra, y su descarga queda registrada.
 *  - Todas las consultas filtran por el tenantId; las tablas se descubren del esquema (una tabla nueva con tenantId se exporta sola salvo que
 *    esté en la lista de exclusión).
 */
export const EXPORT_CAP = 100_000;
const EXCLUDED_TABLES = new Set([
  "Tenant", "User", "WhatsAppConfig", "SunatConfig", "ParentAccessCode", "UserInvite", "WhatsAppMessage", "WhatsAppConversation", "WhatsAppOrphanStatus", "ConversationNote",
  "Impersonation", "ImpersonationEvent", "_app_migrations",
]);
// «inputTokens»/«outputTokens» (uso de IA) no son secretos; «accessToken», «sunatToken», etc. sí
const SECRET_COLUMN = /token(?!s$)|secret|password|hash|cipher|encrypt|apikey|api_key|authtag|pdf|xml/i;

export type ExportResult = { filename: string; body: string; tables: number; rows: number };

export async function exportTenantData(i: { actorId: string; tenantId: string; reason: string; now?: Date }): Promise<ExportResult> {
  await assertSuperAdmin(i.actorId);
  const reason = i.reason.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (reason.length < 10) throw new BillingError("Escribe el motivo de la exportación (al menos 10 caracteres): quedará registrado");
  if (reason.length > 300) throw new BillingError("El motivo es demasiado largo (máximo 300 caracteres)");
  const t = await db.tenant.findFirst({ where: { id: i.tenantId }, include: { plan: true, subscription: true } });
  if (!t) throw new BillingError("Establecimiento no encontrado");
  const now = i.now ?? new Date();

  const users = await db.user.findMany({ where: { tenantId: t.id }, select: { id: true, name: true, email: true, role: true, isActive: true, mustChangePassword: true, createdAt: true }, orderBy: { createdAt: "asc" } });
  const cols = await db.$queryRawUnsafe<{ tbl: string; name: string; type: string }[]>(`SELECT m.name AS tbl, p.name AS name, p.type AS type FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' ORDER BY m.name, p.cid`);
  const byTable = new Map<string, { name: string; type: string }[]>();
  for (const c of cols) { if (!byTable.has(c.tbl)) byTable.set(c.tbl, []); byTable.get(c.tbl)!.push(c); }

  const data: Record<string, unknown[]> = {}, truncated: string[] = [];
  let rows = 0;
  for (const [tbl, list] of byTable) {
    if (EXCLUDED_TABLES.has(tbl) || !list.some((c) => c.name === "tenantId")) continue;
    const safe = list.filter((c) => !/blob/i.test(c.type) && !SECRET_COLUMN.test(c.name));
    const got = await db.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT ${safe.map((c) => `"${c.name}"`).join(", ")} FROM "${tbl}" WHERE "tenantId" = ? LIMIT ?`, t.id, EXPORT_CAP + 1);
    if (got.length > EXPORT_CAP) { got.pop(); truncated.push(tbl); }
    if (got.length === 0) continue;
    data[tbl] = got; rows += got.length;
  }

  const invoices = await db.saasInvoice.findMany({ where: { tenantId: t.id }, orderBy: { periodStart: "asc" } });
  const doc = {
    format: "peques-export-v1", exportedAt: now.toISOString(), motivo: reason,
    notas: ["No incluye credenciales, contraseñas, tokens, mensajes de WhatsApp ni archivos PDF/XML de comprobantes.", "Contiene datos personales de familias y menores: trátalo según la Ley 29733.", ...(truncated.length ? [`Tablas truncadas a ${EXPORT_CAP} filas: ${truncated.join(", ")}`] : [])],
    establecimiento: { id: t.id, nombre: t.name, razonSocial: t.legalName, ruc: t.ruc, direccion: t.address, telefono: t.phone, tipo: t.businessType, estado: t.status, modulos: t.modules, creado: t.createdAt },
    plan: { nombre: t.plan.name, precioCentimos: t.plan.priceCents, usuariosMax: t.plan.maxUsers, almacenamientoMb: t.plan.storageMb },
    suscripcion: t.subscription ? { estado: t.subscription.status, inicioPeriodo: t.subscription.currentPeriodStart, finPeriodo: t.subscription.currentPeriodEnd } : null,
    cobrosDelServicio: invoices.map((v) => ({ periodoInicio: v.periodStart, periodoFin: v.periodEnd, montoCentimos: v.amountCents, estado: v.status })),
    usuarios: users, tablas: data,
  };
  await audit({ tenantId: t.id, actorId: i.actorId, action: "superadmin.tenant.export", entity: "Tenant", entityId: t.id, metadata: { reason, tables: Object.keys(data).length, rows, truncated: truncated.length } });
  const slug = t.name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "cliente";
  return { filename: `datos-${slug}-${now.toISOString().slice(0, 10)}.json`, body: JSON.stringify(doc, (_k, v) => (typeof v === "bigint" ? Number(v) : v), 1), tables: Object.keys(data).length, rows };
}
