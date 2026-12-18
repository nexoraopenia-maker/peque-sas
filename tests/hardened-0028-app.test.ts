import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// La propuesta de endurecimiento del disparador de la 0028 (docs/propuestas/…, NO aplicada) se prueba también a nivel de APLICACIÓN: se construye una base temporal con las
// 33 migraciones + la propuesta y se ejecuta sobre ella la MISMA suite de movimiento de cargos (dividir, unir, pasar a menor/evento, concurrencia, permisos), más el caso de otro
// establecimiento con claves foráneas desactivadas. Si la propuesta rompiera algún flujo de la aplicación, falla aquí.
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));

describe("propuesta de endurecimiento de la 0028 — suite de aplicación sobre una base con la propuesta aplicada", () => {
  it("dividir, unir, pasar a la cuenta de un menor, concurrencia y permisos funcionan igual y se bloquea el destino de otro establecimiento sin claves foráneas", async () => {
    const dir = mkdtempSync(join(tmpdir(), "peques-hard-"));
    try {
      const url = `file:${join(dir, "h.db")}`;
      const c = createClient({ url });
      await c.execute("CREATE TABLE _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      for (const m of readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) await c.batch(split(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8")).map((s) => ({ sql: s })), "write");
      await c.batch(split(readFileSync("docs/propuestas/0028_endurecimiento_AccountLine_move_logged.sql", "utf8")).map((s) => ({ sql: s })), "write");
      c.close();
      const env: NodeJS.ProcessEnv = { ...process.env, RUN_REMOTE_TESTS: "1", HARDENED_0028: "1", TURSO_DATABASE_URL: url, AUTH_SECRET: "x".repeat(40), APP_URL: "http://localhost:3100", CRON_SECRET: "c".repeat(32) };
      delete env.TURSO_AUTH_TOKEN;
      const r = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "tests/remote.account-moves.test.ts", "--no-file-parallelism"], { env, encoding: "utf8", timeout: 220_000 });
      const out = `${r.stdout}\n${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, "");
      expect(out, out.slice(-1500)).toMatch(/Tests\s+9 passed \(9\)/);          // las 8 de siempre + la de la variante endurecida
      expect(r.status).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 240_000);
});
