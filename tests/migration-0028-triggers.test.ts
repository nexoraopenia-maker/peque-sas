import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// AUDITORÍA de la migración 0028 sobre lo único que modifica de producción: los disparadores de AccountLine («AccountLine_immutable» reemplazado y «AccountLine_move_logged» nuevo).
// Se construye la base REAL (migraciones 0001→0028) con las CLAVES FORÁNEAS ACTIVADAS (como Turso) y se ejecutan en SQL crudo casos positivos y negativos:
// lo que NO debe poder hacer nadie con acceso directo a la base (más allá de las comprobaciones de la aplicación).
const dir = mkdtempSync(join(tmpdir(), "peques-0028-"));
const raw = createClient({ url: `file:${join(dir, "t.db")}` });
const names = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().filter((n) => n <= "0028_pos_caja");
const split = (sql: string) => sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x));
const now = new Date().toISOString();
const TA = "ta", TB = "tb";
let n = 0;

const exec = (sql: string, args: (string | number | null)[] = []) => raw.execute({ sql, args });
const mkAccount = (id: string, tenant: string, status: "OPEN" | "CLOSED" = "OPEN") => exec(`INSERT INTO "Account" ("id","tenantId","kind","label","status","openedById","closedAt","closedById") VALUES (?,?,'GROUP',?,?,'u',?,?)`, [id, tenant, `Cuenta ${id}`, status, status === "CLOSED" ? now : null, status === "CLOSED" ? "u" : null]);
const mkLine = async (account: string, tenant = TA) => { const id = `l${++n}`; await exec(`INSERT INTO "AccountLine" ("id","tenantId","accountId","kind","description","quantity","unitPriceCents","totalCents","createdById") VALUES (?,?,?,'EXTRA','Cargo',2,500,1000,'u')`, [id, tenant, account]); return id; };
const log = (lineId: string, from: string, to: string, tenant = TA, kind = "MERGE") => exec(`INSERT INTO "AccountMove" ("id","tenantId","lineId","fromAccountId","toAccountId","kind","userId") VALUES (?,?,?,?,?,?,'u')`, [`m${++n}`, tenant, lineId, from, to, kind]);
const move = (lineId: string, to: string) => exec(`UPDATE "AccountLine" SET "accountId" = ? WHERE "id" = ?`, [to, lineId]);
const where = async (lineId: string) => String((await exec(`SELECT "accountId" FROM "AccountLine" WHERE "id" = ?`, [lineId])).rows[0]!.accountId);
const blocked = (p: Promise<unknown>, re: RegExp) => expect(p).rejects.toThrow(re);

describe("0028: disparadores de AccountLine (claves foráneas activadas)", () => {
  beforeAll(async () => {
    await raw.execute("CREATE TABLE IF NOT EXISTS _app_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    for (const m of names) await raw.batch(split(readFileSync(`prisma/migrations/${m}/migration.sql`, "utf8")).map((s) => ({ sql: s })), "write");
    await raw.execute("PRAGMA foreign_keys = ON");
    expect(Number((await raw.execute("PRAGMA foreign_keys")).rows[0]![0])).toBe(1);
    await exec(`INSERT INTO "Plan" ("id","name","modules","maxUsers","priceCents","createdAt") VALUES ('p','Plan','[]',5,0,?)`, [now]);
    for (const t of [TA, TB]) await exec(`INSERT INTO "Tenant" ("id","name","businessType","status","planId","modules","createdAt","updatedAt") VALUES (?,?,'t','ACTIVE','p','[]',?,?)`, [t, `Tenant ${t}`, now, now]);
    await mkAccount("A1", TA); await mkAccount("A2", TA); await mkAccount("B1", TB);
  });
  afterAll(() => { raw.close(); rmSync(dir, { recursive: true, force: true }); });

  describe("casos permitidos", () => {
    it("mover un cargo entre dos cuentas ABIERTAS del mismo establecimiento con su registro en AccountMove", async () => {
      const l = await mkLine("A1"); await log(l, "A1", "A2");
      await move(l, "A2");
      expect(await where(l)).toBe("A2");
    });
    it("«mover» a la misma cuenta es un no-hacer-nada y no exige registro", async () => {
      const l = await mkLine("A1"); await move(l, "A1");
      expect(await where(l)).toBe("A1");
    });
    it("anular un cargo vigente de una cuenta abierta sigue funcionando; anularlo otra vez no", async () => {
      const l = await mkLine("A1");
      await exec(`UPDATE "AccountLine" SET "voidedAt" = ?, "voidedById" = 'u', "voidReason" = 'prueba' WHERE "id" = ?`, [now, l]);
      await blocked(exec(`UPDATE "AccountLine" SET "voidReason" = 'otra' WHERE "id" = ?`, [l]), /ya estaba anulado/);
    });
    it("un cargo nuevo entra en una cuenta abierta (comportamiento anterior intacto)", async () => { expect(await mkLine("A2")).toBeTruthy(); });
  });

  describe("casos NO permitidos", () => {
    it("mover SIN registro en AccountMove", async () => {
      const l = await mkLine("A1");
      await blocked(move(l, "A2"), /solo cambia de cuenta/); expect(await where(l)).toBe("A1");
    });
    it("el registro debe ser de ESE cargo, ese origen y ese destino", async () => {
      const l = await mkLine("A1"), otro = await mkLine("A1");
      await log(otro, "A1", "A2");                                             // registro de otro cargo
      await blocked(move(l, "A2"), /solo cambia de cuenta/);
      await log(l, "A2", "A1");                                                // sentido contrario
      await blocked(move(l, "A2"), /solo cambia de cuenta/);
      await mkAccount("A5", TA); await log(l, "A1", "A5");                     // otro destino
      await blocked(move(l, "A2"), /solo cambia de cuenta/);
      expect(await where(l)).toBe("A1");
    });
    it("un registro de OTRO establecimiento no sirve", async () => {
      const l = await mkLine("A1"); await log(l, "A1", "A2", TB);
      await blocked(move(l, "A2"), /solo cambia de cuenta/);
    });
    it("mover hacia una cuenta CERRADA", async () => {
      await mkAccount("C1", TA, "CLOSED"); const l = await mkLine("A1"); await log(l, "A1", "C1");
      await blocked(move(l, "C1"), /solo cambia de cuenta/);
    });
    it("mover un cargo que está en una cuenta CERRADA (cobrada)", async () => {
      await mkAccount("A6", TA); const l = await mkLine("A6"); await exec(`UPDATE "Account" SET "status"='CLOSED', "closedAt"=?, "closedById"='u' WHERE "id"='A6'`, [now]);
      await log(l, "A6", "A2");
      await blocked(move(l, "A2"), /solo cambia de cuenta/); expect(await where(l)).toBe("A6");
    });
    it("mover un cargo ANULADO", async () => {
      const l = await mkLine("A1"); await exec(`UPDATE "AccountLine" SET "voidedAt" = ?, "voidedById" = 'u', "voidReason" = 'x' WHERE "id" = ?`, [now, l]);
      await log(l, "A1", "A2");
      await blocked(move(l, "A2"), /solo cambia de cuenta/);
    });
    it("hacia una cuenta de OTRO establecimiento o inexistente: lo impide la clave foránea compuesta (tenantId, accountId)", async () => {
      const l = await mkLine("A1"); await log(l, "A1", "B1");
      await expect(move(l, "B1")).rejects.toThrow();                          // FK: B1 no pertenece al establecimiento del cargo
      await log(l, "A1", "no-existe");
      await expect(move(l, "no-existe")).rejects.toThrow();
      expect(await where(l)).toBe("A1");
    });
    it("cambiar de cuenta Y editar importes/cantidad en la misma sentencia", async () => {
      const l = await mkLine("A1"); await log(l, "A1", "A2");
      await blocked(exec(`UPDATE "AccountLine" SET "accountId" = 'A2', "quantity" = 1, "unitPriceCents" = 1000 WHERE "id" = ?`, [l]), /no se edita/);
      expect(await where(l)).toBe("A1");
    });
    for (const [col, val] of [["tenantId", "tb"], ["kind", "PRODUCT"], ["description", "Otro"], ["quantity", 3], ["unitPriceCents", 1], ["totalCents", 5], ["included", 1], ["idempotencyKey", "k"], ["createdById", "otro"], ["createdAt", "2020-01-01T00:00:00Z"]] as const) {
      it(`el campo «${col}» de un cargo sigue sin poder editarse`, async () => {
        const l = await mkLine("A1");
        await expect(exec(`UPDATE "AccountLine" SET "${col}" = ? WHERE "id" = ?`, [val as string | number, l])).rejects.toThrow();
      });
    }
    it("el registro AccountMove es inmutable y no admite origen = destino ni tipos inventados", async () => {
      const l = await mkLine("A1"); await log(l, "A1", "A2");
      await blocked(exec(`UPDATE "AccountMove" SET "toAccountId" = 'A1' WHERE "lineId" = ?`, [l]), /no se edita|inmutable|no se/i);
      await expect(log(l, "A1", "A1")).rejects.toThrow(/CHECK/i);
      await expect(log(l, "A1", "A2", TA, "ROBO")).rejects.toThrow(/CHECK/i);
    });
    it("una cuenta cerrada no se reabre", async () => {
      await blocked(exec(`UPDATE "Account" SET "status" = 'OPEN', "closedAt" = NULL, "closedById" = NULL WHERE "id" = 'C1'`), /ya está cerrada/);
    });
  });

  describe("límite conocido (defensa en profundidad, NO bloqueante en Turso)", () => {
    it("con las claves foráneas DESACTIVADAS el disparador no frena una cuenta destino de otro establecimiento (la subconsulta devuelve NULL); en Turso, que las impone, lo frena la clave foránea", async () => {
      await raw.execute("PRAGMA foreign_keys = OFF");
      try {
        const l = await mkLine("A1"); await log(l, "A1", "B1");
        await move(l, "B1");                                                    // hoy pasa SOLO sin claves foráneas; si se endurece el disparador (COALESCE), este caso debe pasar a bloquearse
        expect(await where(l)).toBe("B1");
      } finally { await raw.execute("PRAGMA foreign_keys = ON"); }
      expect(Number((await raw.execute("PRAGMA foreign_keys")).rows[0]![0])).toBe(1);
    });
  });
});
