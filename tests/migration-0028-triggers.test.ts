import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// AUDITORÍA de la migración 0028 sobre lo único que modifica de producción: los disparadores de AccountLine («AccountLine_immutable» reemplazado y «AccountLine_move_logged» nuevo).
// Se construye la base REAL (migraciones 0001→0028) y se ejecutan en SQL crudo casos positivos y negativos: lo que NO debe poder hacer nadie con acceso directo a la base.
// La MISMA batería corre sobre dos variantes del disparador:
//   · «aprobada» = lo que hay en prisma/migrations/0028 (no se ha modificado);
//   · «0034»     = 0028 + prisma/migrations/0034_account_move_hardening (opción C elegida por el propietario: cierra el hueco de la cuenta destino de otro establecimiento sin depender de las claves foráneas).
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const sha = (t: string | Buffer) => createHash("sha256").update(t).digest("hex");
const PROPOSAL_FILE = "docs/propuestas/0028_endurecimiento_AccountLine_move_logged.sql";
const proposal = readFileSync(PROPOSAL_FILE, "utf8");
const evidence = JSON.parse(readFileSync("docs/evidencia/propuesta-0028.json", "utf8"));
const names = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().filter((n) => n <= "0028_pos_caja");
const now = new Date().toISOString();
const TA = "ta", TB = "tb";

describe("0028: huellas y diferencias documentadas (docs/evidencia/propuesta-0028.json)", () => {
  it("la migración 0028 NO se ha modificado y las huellas del disparador (aprobada y propuesta) y del archivo de la propuesta son las documentadas", async () => {
    expect(sha(readFileSync("prisma/migrations/0028_pos_caja/migration.sql"))).toBe(evidence.aprobada.migration0028Sha256);
    expect(sha(proposal)).toBe(evidence.propuesta.archivoSha256);
    expect(sha(readFileSync("prisma/migrations/0034_account_move_hardening/migration.sql"))).toBe(evidence.migracion0034.migrationSha256);
    expect(sha(readFileSync("prisma/migrations/0034_account_move_hardening/rollback.sql"))).toBe(evidence.migracion0034.rollbackSha256);
    const dir = mkdtempSync(join(tmpdir(), "peques-0028h-")); const c = createClient({ url: `file:${join(dir, "t.db")}` });
    try {
      await c.execute("CREATE TABLE _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      for (const m of names) await c.batch(split(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8")).map((s) => ({ sql: s })), "write");
      const get = async () => String((await c.execute(`SELECT sql FROM sqlite_master WHERE name = 'AccountLine_move_logged'`)).rows[0]!.sql);
      expect(sha(await get())).toBe(evidence.aprobada.triggerSha256);
      await c.batch(split(proposal).map((s) => ({ sql: s })), "write");
      expect(sha(await get())).toBe(evidence.propuesta.triggerSha256);            // el antecedente (archivo de propuesta) produce el disparador documentado
      // la MIGRACIÓN 0034 produce exactamente ese mismo disparador y su reversión restaura el de la 0028 byte a byte
      await c.batch(split(readFileSync("prisma/migrations/0034_account_move_hardening/rollback.sql", "utf8").replace(/DELETE FROM "_app_migrations"[^\n]*/, "")).map((s) => ({ sql: s.replace(/^(--[^\n]*\n)+/gm, "").trim() })).filter((x) => x.sql), "write");
      expect(sha(await get())).toBe(evidence.aprobada.triggerSha256);
      await c.batch(split(readFileSync("prisma/migrations/0034_account_move_hardening/migration.sql", "utf8")).map((s) => ({ sql: s })), "write");
      expect(sha(await get())).toBe(evidence.propuesta.triggerSha256);
    } finally { c.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it("la propuesta cambia SOLO las dos comprobaciones de estado de cuenta (origen y destino); el resto del disparador es idéntico", () => {
    const strip = (s: string) => s.replace(/NOT EXISTS \(SELECT 1 FROM "Account" a WHERE a\."id" = (OLD|NEW)\."accountId" AND a\."tenantId" = OLD\."tenantId" AND a\."status" = 'OPEN'\)/g, "ESTADO($1)")
      .replace(/\(SELECT "status" FROM "Account" WHERE "id" = (OLD|NEW)\."accountId" AND "tenantId" = OLD\."tenantId"\) <> 'OPEN'/g, "ESTADO($1)");
    expect(strip(evidence.propuestaSql)).toBe(strip(evidence.aprobadaSql));
    expect(strip(evidence.aprobadaSql)).toContain("ESTADO(OLD)"); expect(strip(evidence.aprobadaSql)).toContain("ESTADO(NEW)");
  });
});

for (const variant of ["aprobada", "0034"] as const) {
  describe(`0028: disparadores de AccountLine — variante ${variant}`, () => {
    const dir = mkdtempSync(join(tmpdir(), `peques-0028-${variant}-`));
    const raw = createClient({ url: `file:${join(dir, "t.db")}` });
    let n = 0;
    const exec = (sql: string, args: (string | number | null)[] = []) => raw.execute({ sql, args });
    const mkAccount = (id: string, tenant: string, status: "OPEN" | "CLOSED" = "OPEN") => exec(`INSERT INTO "Account" ("id","tenantId","kind","label","status","openedById","closedAt","closedById") VALUES (?,?,'GROUP',?,?,'u',?,?)`, [id, tenant, `Cuenta ${id}`, status, status === "CLOSED" ? now : null, status === "CLOSED" ? "u" : null]);
    const mkLine = async (account: string, tenant = TA) => { const id = `l${++n}`; await exec(`INSERT INTO "AccountLine" ("id","tenantId","accountId","kind","description","quantity","unitPriceCents","totalCents","createdById") VALUES (?,?,?,'EXTRA','Cargo',2,500,1000,'u')`, [id, tenant, account]); return id; };
    const log = (lineId: string, from: string, to: string, tenant = TA, kind = "MERGE") => exec(`INSERT INTO "AccountMove" ("id","tenantId","lineId","fromAccountId","toAccountId","kind","userId") VALUES (?,?,?,?,?,?,'u')`, [`m${++n}`, tenant, lineId, from, to, kind]);
    const move = (lineId: string, to: string) => exec(`UPDATE "AccountLine" SET "accountId" = ? WHERE "id" = ?`, [to, lineId]);
    const where = async (lineId: string) => String((await exec(`SELECT "accountId" FROM "AccountLine" WHERE "id" = ?`, [lineId])).rows[0]!.accountId);
    const blocked = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);
    const fk = (on: boolean) => raw.execute(`PRAGMA foreign_keys = ${on ? "ON" : "OFF"}`);

    beforeAll(async () => {
      await raw.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      for (const m of names) await raw.batch(split(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8")).map((s) => ({ sql: s })), "write");
      if (variant === "0034") await raw.batch(split(readFileSync("prisma/migrations/0034_account_move_hardening/migration.sql", "utf8")).map((s) => ({ sql: s })), "write");
      await fk(true);
      expect(Number((await raw.execute("PRAGMA foreign_keys")).rows[0]![0])).toBe(1);
      await exec(`INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p','Plan','[]',5,0,?)`, [now]);
      for (const t of [TA, TB]) await exec(`INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,'t','ACTIVE','p','[]',?,?)`, [t, `Tenant ${t}`, now, now]);
      await mkAccount("A1", TA); await mkAccount("A2", TA); await mkAccount("B1", TB); await mkAccount("C1", TA, "CLOSED");
    });
    afterAll(() => { raw.close(); rmSync(dir, { recursive: true, force: true }); });

    describe("casos permitidos", () => {
      it("mover un cargo entre dos cuentas ABIERTAS del mismo establecimiento con su registro en AccountMove", async () => {
        const l = await mkLine("A1"); await log(l, "A1", "A2"); await move(l, "A2");
        expect(await where(l)).toBe("A2");
      });
      it("el mismo movimiento válido también se permite con las claves foráneas DESACTIVADAS", async () => {
        await fk(false);
        try { const l = await mkLine("A1"); await log(l, "A1", "A2"); await move(l, "A2"); expect(await where(l)).toBe("A2"); } finally { await fk(true); }
      });
      it("«mover» a la misma cuenta es un no-hacer-nada y no exige registro", async () => {
        const l = await mkLine("A1"); await move(l, "A1"); expect(await where(l)).toBe("A1");
      });
      it("anular un cargo vigente de una cuenta abierta sigue funcionando; anularlo otra vez no", async () => {
        const l = await mkLine("A1");
        await exec(`UPDATE "AccountLine" SET "voidedAt" = ?, "voidedById" = 'u', "voidReason" = 'prueba' WHERE "id" = ?`, [now, l]);
        await blocked(exec(`UPDATE "AccountLine" SET "voidReason" = 'otra' WHERE "id" = ?`, [l]), /ya estaba anulado/);
      });
      it("un cargo nuevo entra en una cuenta abierta (comportamiento anterior intacto)", async () => { expect(await mkLine("A2")).toBeTruthy(); });
    });

    describe("casos NO permitidos (con claves foráneas activadas, como Turso)", () => {
      it("mover SIN registro en AccountMove", async () => {
        const l = await mkLine("A1"); await blocked(move(l, "A2"), /solo cambia de cuenta/); expect(await where(l)).toBe("A1");
      });
      it("el registro debe ser de ESE cargo, origen y destino y del MISMO establecimiento", async () => {
        const l = await mkLine("A1"), otro = await mkLine("A1");
        await log(otro, "A1", "A2"); await blocked(move(l, "A2"), /solo cambia de cuenta/);        // registro de otro cargo
        await log(l, "A2", "A1"); await blocked(move(l, "A2"), /solo cambia de cuenta/);            // sentido contrario
        await mkAccount(`A5-${variant}`, TA); await log(l, "A1", `A5-${variant}`); await blocked(move(l, "A2"), /solo cambia de cuenta/);   // otro destino
        const l2 = await mkLine("A1"); await log(l2, "A1", "A2", TB); await blocked(move(l2, "A2"), /solo cambia de cuenta/);                // registro de otro establecimiento
        expect(await where(l)).toBe("A1");
      });
      it("mover hacia una cuenta CERRADA", async () => { const l = await mkLine("A1"); await log(l, "A1", "C1"); await blocked(move(l, "C1"), /solo cambia de cuenta/); });
      it("mover un cargo que está en una cuenta CERRADA (cobrada)", async () => {
        const acc = `A6-${variant}`; await mkAccount(acc, TA); const l = await mkLine(acc);
        await exec(`UPDATE "Account" SET "status"='CLOSED', "closedAt"=?, "closedById"='u' WHERE "id"=?`, [now, acc]); await log(l, acc, "A2");
        await blocked(move(l, "A2"), /solo cambia de cuenta/); expect(await where(l)).toBe(acc);
      });
      it("mover un cargo ANULADO", async () => {
        const l = await mkLine("A1"); await exec(`UPDATE "AccountLine" SET "voidedAt" = ?, "voidedById" = 'u', "voidReason" = 'x' WHERE "id" = ?`, [now, l]);
        await log(l, "A1", "A2"); await blocked(move(l, "A2"), /solo cambia de cuenta/);
      });
      it("hacia una cuenta de OTRO establecimiento o inexistente", async () => {
        const l = await mkLine("A1"); await log(l, "A1", "B1"); await expect(move(l, "B1")).rejects.toThrow();
        await log(l, "A1", "no-existe"); await expect(move(l, "no-existe")).rejects.toThrow();
        expect(await where(l)).toBe("A1");
      });
      it("cambiar de cuenta Y editar importes/cantidad en la misma sentencia", async () => {
        const l = await mkLine("A1"); await log(l, "A1", "A2");
        await blocked(exec(`UPDATE "AccountLine" SET "accountId" = 'A2', "quantity" = 1, "unitPriceCents" = 1000 WHERE "id" = ?`, [l]), /no se edita/);
        expect(await where(l)).toBe("A1");
      });
      for (const [col, val] of [["tenantId", "tb"], ["kind", "PRODUCT"], ["productId", "x"], ["description", "Otro"], ["quantity", 3], ["unitPriceCents", 1], ["totalCents", 5], ["included", 1], ["idempotencyKey", "k"], ["createdById", "otro"], ["createdAt", "2020-01-01T00:00:00Z"]] as const) {
        it(`el campo «${col}» de un cargo sigue sin poder editarse`, async () => {
          const l = await mkLine("A1"); await expect(exec(`UPDATE "AccountLine" SET "${col}" = ? WHERE "id" = ?`, [val as string | number, l])).rejects.toThrow();
        });
      }
      it("el registro AccountMove es inmutable y no admite origen = destino ni tipos inventados", async () => {
        const l = await mkLine("A1"); await log(l, "A1", "A2");
        await blocked(exec(`UPDATE "AccountMove" SET "toAccountId" = 'A1' WHERE "lineId" = ?`, [l]), /no se edita|inmutable|no se/i);
        await expect(log(l, "A1", "A1")).rejects.toThrow(/CHECK/i); await expect(log(l, "A1", "A2", TA, "ROBO")).rejects.toThrow(/CHECK/i);
      });
      it("una cuenta cerrada no se reabre", async () => {
        await blocked(exec(`UPDATE "Account" SET "status" = 'OPEN', "closedAt" = NULL, "closedById" = NULL WHERE "id" = 'C1'`), /ya está cerrada/);
      });
    });

    describe("con las claves foráneas DESACTIVADAS (defensa en profundidad)", () => {
      const off = async (fn: () => Promise<void>) => { await fk(false); try { await fn(); } finally { await fk(true); } };
      it("destino de OTRO establecimiento con registro previo", async () => {
        await off(async () => {
          const l = await mkLine("A1"); await log(l, "A1", "B1");
          if (variant === "0034") { await blocked(move(l, "B1"), /solo cambia de cuenta/); expect(await where(l)).toBe("A1"); }
          else { await move(l, "B1"); expect(await where(l)).toBe("B1"); }       // LÍMITE CONOCIDO de la aprobada: hoy solo lo frena la clave foránea (Turso las impone)
        });
      });
      it("destino INEXISTENTE con registro previo", async () => {
        await off(async () => {
          const l = await mkLine("A1"); await log(l, "A1", "fantasma");
          if (variant === "0034") { await blocked(move(l, "fantasma"), /solo cambia de cuenta/); expect(await where(l)).toBe("A1"); }
          else { await move(l, "fantasma"); expect(await where(l)).toBe("fantasma"); }
        });
      });
      it("origen cuya cuenta es de OTRO establecimiento (datos incoherentes)", async () => {
        await off(async () => {
          const l = await mkLine("B1", TA);                                    // cargo del establecimiento A «colgado» de una cuenta de B
          await log(l, "B1", "A2");
          if (variant === "0034") { await blocked(move(l, "A2"), /solo cambia de cuenta/); expect(await where(l)).toBe("B1"); }
          else { await move(l, "A2"); expect(await where(l)).toBe("A2"); }
        });
      });
      it("las demás protecciones no dependen de las claves foráneas: sin registro, cuenta cerrada o cargo anulado siguen bloqueados", async () => {
        await off(async () => {
          const l = await mkLine("A1"); await blocked(move(l, "A2"), /solo cambia de cuenta/);
          await log(l, "A1", "C1"); await blocked(move(l, "C1"), /solo cambia de cuenta/);
        });
      });
    });
  });
}
