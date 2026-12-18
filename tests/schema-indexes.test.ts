import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// V2-10 (rendimiento y aislamiento): con TODAS las migraciones aplicadas, cada tabla con `tenantId` debe tener un índice (o clave única) que EMPIECE por
// `tenantId`. Sin él, las consultas del establecimiento recorren la tabla entera de todos los clientes: lento y, a escala, un riesgo operativo.
const dir = mkdtempSync(join(tmpdir(), "peques-idx-"));
const raw = createClient({ url: `file:${join(dir, "idx.db")}` });
const migDirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const statements = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8").split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));

/** Excepciones: tablas que NUNCA se consultan por establecimiento (se buscan por otra clave con su propio índice). Cada excepción debe justificarse. */
const EXEMPT: Record<string, string> = {
  PaymentEvent: "bitácora de webhooks de cobro: se busca por (proveedor, evento), que es único; nunca se consulta por establecimiento",
  ImpersonationEvent: "bitácora de una sesión de soporte: se consulta siempre por impersonationId (índice propio); el tenantId solo documenta el origen",
};

afterAll(() => { raw.close(); rmSync(dir, { recursive: true, force: true }); });

describe("índices por establecimiento (todas las migraciones aplicadas)", () => {
  it("toda tabla con tenantId tiene un índice cuyo primer campo es tenantId", async () => {
    await raw.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT, appliedAt DATETIME DEFAULT CURRENT_TIMESTAMP)");
    for (const n of migDirs) await raw.batch(statements(n).map((s) => ({ sql: s })), "write");
    const tables = (await raw.execute(`SELECT m.name AS name FROM sqlite_master m WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) p WHERE p.name = 'tenantId')`)).rows.map((r) => String(r.name));
    expect(tables.length).toBeGreaterThan(80);
    const missing: string[] = [];
    for (const t of tables) {
      if (t in EXEMPT) continue;
      const idx = (await raw.execute(`SELECT name FROM pragma_index_list('${t}')`)).rows.map((r) => String(r.name));
      let ok = false;
      for (const i of idx) {
        const first = (await raw.execute(`SELECT name FROM pragma_index_info('${i}') WHERE seqno = 0`)).rows[0];
        if (first && String(first.name) === "tenantId") { ok = true; break; }
      }
      if (!ok) {
        const pk = (await raw.execute(`SELECT name FROM pragma_table_info('${t}') WHERE pk = 1`)).rows.map((r) => String(r.name));
        ok = pk[0] === "tenantId";
      }
      if (!ok) missing.push(t);
    }
    expect(missing, "tablas con tenantId sin un índice que empiece por tenantId").toEqual([]);
  });
});
