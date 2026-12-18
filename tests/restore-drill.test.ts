import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// V2-10: simulacro de respaldo y restauración con la herramienta REAL del proyecto (`scripts/db-clone.mjs`) sobre una base con TODAS las migraciones y datos en tablas
// antiguas y de V2. (1) Se respalda; (2) se simula un desastre en la base original; (3) se restaura en una base nueva y migrada; (4) el contenido coincide tabla por tabla.
// El respaldo de PRODUCCIÓN es el punto de restauración de Turso (esta herramienta no copia credenciales ni secretos, ver su cabecera); esto prueba el procedimiento, no Turso.
const dir = mkdtempSync(join(tmpdir(), "peques-drill-"));
const urls = { src: `file:${join(dir, "src.db")}`, backup: `file:${join(dir, "backup.db")}`, restored: `file:${join(dir, "restored.db")}` };
const dirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const now = new Date().toISOString();
const SKIP = new Set(["_app_migrations", "WhatsAppConfig", "SunatConfig", "ParentAccessCode", "ParentAuthEvent", "LoginAttempt", "PaymentEvent", "UserInvite"]);
const clients: Client[] = [];
const open = (url: string) => { const c = createClient({ url }); clients.push(c); return c; };

async function migrate(c: Client) {
  await c.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
  for (const n of dirs) await c.batch([...split(readFileSync(`prisma/migrations/${n}/migration.sql`, "utf8")).map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [n, "t"] }], "write");
}
async function fingerprint(c: Client) {
  const tables = (await c.execute(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).rows.map((r) => String(r.name)).filter((t) => !SKIP.has(t));
  const out: Record<string, string> = {};
  for (const t of tables) {
    const rows = (await c.execute(`SELECT * FROM "${t}" ORDER BY 1`)).rows.map((r) => JSON.stringify(Object.values(r)));
    out[t] = `${rows.length}:${createHash("sha1").update(rows.join("\n")).digest("hex")}`;
  }
  return out;
}
const clone = (from: string, to: string) => execFileSync("node", ["scripts/db-clone.mjs", to], { env: { ...process.env, TURSO_DATABASE_URL: from, TURSO_AUTH_TOKEN: "" }, encoding: "utf8" });

describe("simulacro de respaldo y restauración", () => {
  let src: Client, backup: Client, restored: Client, before: Record<string, string> = {};
  beforeAll(async () => {
    src = open(urls.src); backup = open(urls.backup); restored = open(urls.restored);
    for (const c of [src, backup, restored]) await migrate(c);
    const T = "t-drill", u = "u-drill";
    await src.batch([
      { sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p1','Plan',?,5,9900,?)`, args: [JSON.stringify(["PLAYGROUND", "MEMBERSHIPS", "WORKSHOPS"]), now] },
      { sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [T, "Cliente", "ludoteca", "ACTIVE", "p1", JSON.stringify(["PLAYGROUND", "MEMBERSHIPS", "WORKSHOPS"]), now, now] },
      { sql: `INSERT INTO "User" ("id","tenantId","email","name","passwordHash","role","mustChangePassword","isActive","failedLogins","sessionVersion","createdAt","updatedAt") VALUES (?,?,?,?,?,?,0,1,0,0,?,?)`, args: [u, T, "d@example.test", "Dueña", "hash", "OWNER", now, now] },
      { sql: `INSERT INTO "User" ("id","tenantId","email","name","passwordHash","role","mustChangePassword","isActive","failedLogins","sessionVersion","createdAt","updatedAt") VALUES ('u2',?,?,?,?,?,0,1,0,0,?,?)`, args: [T, "r@example.test", "Recepción", "hash", "RECEPTION", now, now] },
      { sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","updatedAt") VALUES ('g1',?,'Madre','40111222','987654321','987654321',?)`, args: [T, now] },
      { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES ('c1',?,'Niño Uno',?)`, args: [T, now] },
      { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,'c1','g1','Madre',1)`, args: [T] },
      { sql: `INSERT INTO "MembershipPlan" ("id","tenantId","name","priceCents","updatedAt") VALUES ('mp1',?,'Plan',12000,?)`, args: [T, now] },
      { sql: `INSERT INTO "Membership" ("id","tenantId","planId","planName","planKind","startsOn","visitsLeft","priceCents","createdById","updatedAt") VALUES ('m1',?,'mp1','Plan','VISITS','2026-12-01',5,12000,?,?)`, args: [T, u, now] },
      { sql: `INSERT INTO "MembershipChild" ("id","tenantId","membershipId","childId") VALUES ('mc1',?,'m1','c1')`, args: [T] },
      { sql: `INSERT INTO "Workshop" ("id","tenantId","name","updatedAt") VALUES ('w1',?,'Pintura',?)`, args: [T, now] },
      { sql: `INSERT INTO "WorkshopEnrollment" ("id","tenantId","workshopId","childId","status","priceCents","payStatus","createdById","updatedAt") VALUES ('we1',?,'w1','c1','ACTIVE',4000,'PENDING',?,?)`, args: [T, u, now] },
      { sql: `INSERT INTO "UserPermission" ("id","tenantId","userId","permission","effect","createdById","updatedAt") VALUES ('up1',?,'u2','cash:use','DENY',?,?)`, args: [T, u, now] },
      { sql: `INSERT INTO "AuditLog" ("id","tenantId","actorId","action","entity","createdAt") VALUES ('a1',?,?,'user.permissions','User',?)`, args: [T, u, now] },
      { sql: `INSERT INTO "AuditDiff" ("id","tenantId","auditLogId","entity","entityId","field","beforeValue","afterValue") VALUES ('ad1',?,'a1','User','u2','cash:use',NULL,'Quitar')`, args: [T] },
    ], "write");
    before = await fingerprint(src);
  }, 120000);
  afterAll(() => { for (const c of clients) c.close(); rmSync(dir, { recursive: true, force: true }); });

  it("el respaldo copia todas las tablas (antiguas y de V2) con el mismo contenido", async () => {
    const log = clone(urls.src, urls.backup);
    expect(log).toMatch(/Clonadas \d+ filas/); expect(log).toMatch(/sin problemas/);
    expect(await fingerprint(backup)).toEqual(before);
    expect(before["UserPermission"]).toMatch(/^1:/); expect(before["WorkshopEnrollment"]).toMatch(/^1:/); expect(before["AuditDiff"]).toMatch(/^1:/);
    expect((await backup.execute("PRAGMA integrity_check")).rows[0]!.integrity_check).toBe("ok");
  }, 120000);

  it("tras un desastre en la base original, la restauración en una base nueva reproduce el contenido del respaldo", async () => {
    await src.execute("PRAGMA foreign_keys = OFF");
    for (const t of ["WorkshopEnrollment", "MembershipChild", "Membership", "UserPermission", "AuditDiff", "AuditLog", "ChildGuardian", "Child", "Guardian"]) await src.execute(`DELETE FROM "${t}"`);
    expect(await fingerprint(src)).not.toEqual(before);                                              // el desastre es real
    const log = clone(urls.backup, urls.restored);
    expect(log).toMatch(/sin problemas/);
    expect(await fingerprint(restored)).toEqual(before);
    expect((await restored.execute("PRAGMA integrity_check")).rows[0]!.integrity_check).toBe("ok");
    expect((await restored.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  }, 120000);

  it("la herramienta se niega a pisar una base con datos y a clonar sobre sí misma", () => {
    expect(() => clone(urls.backup, urls.restored)).toThrow();                                       // el destino ya tiene datos
    expect(() => clone(urls.backup, urls.backup)).toThrow();                                         // mismo origen y destino
  });
});
