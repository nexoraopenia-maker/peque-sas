import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// V2-10: camino ACUMULADO desde el estado de producción (migraciones 0001–0025) hasta la última. Con datos sembrados en las tablas antiguas se comprueba que:
// (1) ninguna migración nueva altera una fila antigua, (2) la integridad y las claves foráneas quedan bien, (3) la reversión manual en orden inverso deja
// EXACTAMENTE el esquema de antes y (4) volver a aplicar todo reproduce el esquema final. NO sustituye al ensayo sobre una copia anonimizada de producción.
const dir = mkdtempSync(join(tmpdir(), "peques-cum-"));
const raw = createClient({ url: `file:${join(dir, "cum.db")}` });
const dirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const BASE = dirs.filter((m) => m <= "0025_time_accounts"), NEW = dirs.filter((m) => m > "0025_time_accounts");
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const read = (n: string, file: string) => split(readFileSync(`prisma/migrations/${n}/${file}`, "utf8"));
const now = new Date().toISOString();

async function apply(names: string[]) {
  for (const n of names) await raw.batch([...read(n, "migration.sql").map((s) => ({ sql: s })), { sql: "INSERT INTO _app_migrations (name, checksum) VALUES (?, ?)", args: [n, "t"] }], "write");
}
/** El rollback.sql ya borra su fila de _app_migrations. */
async function rollback(n: string) { await raw.batch(read(n, "rollback.sql").map((s) => ({ sql: s })), "write"); }
const schema = async () => (await raw.execute(`SELECT type, name, COALESCE(sql, '') AS sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> '_app_migrations' ORDER BY type, name`)).rows.map((r) => `${r.type}:${r.name}:${createHash("sha1").update(String(r.sql)).digest("hex")}`);
/** Huella del CONTENIDO de las tablas anteriores a la 0026 (conteo + hash de todas sus filas ordenadas). */
async function fingerprint(tables: string[]) {
  const out: Record<string, string> = {};
  for (const t of tables) {
    const rows = (await raw.execute(`SELECT * FROM "${t}" ORDER BY 1`)).rows.map((r) => JSON.stringify(Object.values(r)));
    out[t] = `${rows.length}:${createHash("sha1").update(rows.join("\n")).digest("hex")}`;
  }
  return out;
}

let legacyTables: string[] = [], schemaBefore: string[] = [], dataBefore: Record<string, string> = {};

describe("camino acumulado desde producción (0025) hasta la última migración", () => {
  beforeAll(async () => {
    await raw.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    await apply(BASE);
    const T = "t-prod", u = "u-prod";
    await raw.batch([
      { sql: `INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p1','Plan real',?,5,9900,?)`, args: [JSON.stringify(["PLAYGROUND", "DAYCARE", "RESERVATIONS", "INVENTORY"]), now] },
      { sql: `INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?,?)`, args: [T, "Cliente real", "ludoteca", "ACTIVE", "p1", JSON.stringify(["PLAYGROUND", "DAYCARE", "RESERVATIONS", "INVENTORY"]), now, now] },
      { sql: `INSERT INTO "User" ("id","tenantId","email","name","passwordHash","role","mustChangePassword","isActive","failedLogins","sessionVersion","createdAt","updatedAt") VALUES (?,?,?,?,?,?,0,1,0,0,?,?)`, args: [u, T, "dueno@example.test", "Dueña", "hash", "OWNER", now, now] },
      { sql: `INSERT INTO "Guardian" ("id","tenantId","fullName","dni","phone","phoneDigits","updatedAt") VALUES ('g1',?,'Madre',?,?,?,?)`, args: [T, "40111222", "987654321", "987654321", now] },
      { sql: `INSERT INTO "Child" ("id","tenantId","fullName","updatedAt") VALUES ('c1',?,'Niño Uno',?)`, args: [T, now] },
      { sql: `INSERT INTO "ChildGuardian" ("tenantId","childId","guardianId","relationship","canPickup") VALUES (?,'c1','g1','Madre',1)`, args: [T] },
      { sql: `INSERT INTO "PlaygroundRate" ("id","tenantId","name","minutes","priceCents","extraMinuteCents") VALUES ('r1',?,'60 min',60,2000,50)`, args: [T] },
      { sql: `INSERT INTO "Product" ("id","tenantId","name","priceCents","stock","minStock","isActive","updatedAt") VALUES ('pr1',?,'Chicha',400,30,0,1,?)`, args: [T, now] },
      { sql: `INSERT INTO "AuditLog" ("id","tenantId","actorId","action","entity","createdAt") VALUES ('a1',?,?,'seed','Test',?)`, args: [T, u, now] },
    ], "write");
    legacyTables = (await raw.execute(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_app_migrations' ORDER BY name`)).rows.map((r) => String(r.name));
    schemaBefore = await schema(); dataBefore = await fingerprint(legacyTables);
  }, 120000);
  afterAll(() => { raw.close(); rmSync(dir, { recursive: true, force: true }); });

  it("hay migraciones nuevas por aplicar y todas tienen su reversión", () => {
    expect(NEW.length).toBeGreaterThanOrEqual(5);
    for (const n of NEW) expect(() => read(n, "rollback.sql"), `${n} sin rollback.sql`).not.toThrow();
  });

  let schemaAfter: string[] = [];
  it("aplicarlas todas en orden no altera ninguna fila anterior y deja la base íntegra", async () => {
    await apply(NEW);
    expect(await fingerprint(legacyTables)).toEqual(dataBefore);                                    // el contenido de las tablas antiguas es idéntico
    expect((await raw.execute("PRAGMA integrity_check")).rows[0]!.integrity_check).toBe("ok");
    expect((await raw.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
    expect(Number((await raw.execute("SELECT COUNT(*) AS n FROM _app_migrations")).rows[0]!.n)).toBe(dirs.length);
    schemaAfter = await schema();
    expect(schemaAfter.length).toBeGreaterThan(schemaBefore.length);
  }, 120000);

  it("la reversión manual en orden inverso devuelve EXACTAMENTE el esquema y los datos de producción", async () => {
    for (const n of [...NEW].reverse()) await rollback(n);
    expect(await schema()).toEqual(schemaBefore);
    expect(await fingerprint(legacyTables)).toEqual(dataBefore);
    expect((await raw.execute("SELECT name FROM _app_migrations ORDER BY name")).rows.map((r) => String(r.name))).toEqual(BASE);
    expect((await raw.execute("PRAGMA integrity_check")).rows[0]!.integrity_check).toBe("ok");
  }, 120000);

  it("volver a aplicarlas reproduce el esquema final idéntico", async () => {
    await apply(NEW);
    expect(await schema()).toEqual(schemaAfter);
    expect(await fingerprint(legacyTables)).toEqual(dataBefore);
    expect((await raw.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  }, 120000);
});
