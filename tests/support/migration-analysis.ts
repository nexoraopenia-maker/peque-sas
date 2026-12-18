import { readdirSync, readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

// Análisis ESTÁTICO de prisma/migrations (sin base de datos): orden, duplicados, dependencias entre migraciones y todo lo que toca objetos que ya existían antes de cierta migración.
// Lo usan tests/migrations-deps.test.ts (guarda permanente) y la matriz de migraciones de docs/MATRIZ_MIGRACIONES.md.
const DIR = "prisma/migrations";
const ident = String.raw`"?([A-Za-z_][A-Za-z0-9_]*)"?`;

export type MigrationInfo = {
  name: string; number: number; checksum: string; statements: number; hasRollback: boolean;
  tablesCreated: string[]; indexesCreated: string[]; triggersCreated: string[];
  /** tabla referenciada por clave foránea → migración que la creó (la misma si nace aquí) */
  dependsOn: Record<string, string>;
  /** migraciones anteriores de las que depende (por claves foráneas) */
  dependsOnMigrations: string[];
  /** lo que la migración hace sobre objetos YA EXISTENTES antes de ella (distintos de los que crea) */
  touchesExisting: string[];
  /** tablas creadas por esta migración y vivas después de ella */
  tablesLiveAfter: string[];
  problems: string[];
};

export const splitSql = (sql: string) => sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^(--[^\n]*\n?)*$/.test(s));
const strip = (s: string) => s.replace(/^(\s*--[^\n]*(\n|$)|\s*\n)+/g, "").trim();

export function analyze(cutoff = "0025_time_accounts"): MigrationInfo[] {
  const names = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const live = new Map<string, string>();        // tabla viva → migración que la creó
  const idx = new Map<string, string>();         // índice vivo → tabla
  const trg = new Map<string, string>();         // disparador vivo → tabla
  const atCutoff = { tables: new Set<string>(), triggers: new Set<string>(), indexes: new Set<string>() };
  const out: MigrationInfo[] = [];
  for (const name of names) {
    const sql = readFileSync(`${DIR}/${name}/migration.sql`, "utf8");
    const stmts = splitSql(sql).map(strip);
    const info: MigrationInfo = { name, number: Number(name.slice(0, 4)), checksum: createHash("sha256").update(sql).digest("hex"), statements: stmts.length, hasRollback: existsSync(`${DIR}/${name}/rollback.sql`),
      tablesCreated: [], indexesCreated: [], triggersCreated: [], dependsOn: {}, dependsOnMigrations: [], touchesExisting: [], tablesLiveAfter: [], problems: [] };
    const isAfter = name > cutoff;
    const createdHere = new Set<string>();
    const note = (what: string, target: string, tableOfTarget?: string) => {
      if (!isAfter) return;
      const t = tableOfTarget ?? target;
      const preexisting = atCutoff.tables.has(t) && !createdHere.has(t);
      if (preexisting) info.touchesExisting.push(what);
    };
    for (const s of stmts) {
      let m: RegExpExecArray | null;
      // cualquier uso (FK, subconsulta de un disparador, INSERT…SELECT, DROP…) de una tabla viva creada por OTRA migración es una dependencia
      if (!/^INSERT INTO _app_migrations/i.test(s)) for (const q of s.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"/g)) { const t = q[1]!; if (live.has(t) && !createdHere.has(t) && live.get(t) !== name) info.dependsOn[t] = live.get(t)!; }
      if ((m = new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${ident}`, "i").exec(s))) {
        const t = m[1]!; if (live.has(t)) info.problems.push(`CREATE TABLE ${t}: ya existe (creada en ${live.get(t)})`);
        info.tablesCreated.push(t); createdHere.add(t); live.set(t, name);
        for (const r of s.matchAll(new RegExp(String.raw`REFERENCES\s+${ident}`, "gi"))) {
          const ref = r[1]!;
          if (ref === t) continue;
          if (!live.has(ref)) info.problems.push(`${t} referencia ${ref}, que no existe todavía`);
          else info.dependsOn[ref] = live.get(ref)!;
        }
      } else if ((m = new RegExp(String.raw`^CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?${ident}\s+ON\s+${ident}`, "i").exec(s))) {
        if (idx.has(m[1]!)) info.problems.push(`CREATE INDEX ${m[1]}: ya existe`);
        info.indexesCreated.push(m[1]!); idx.set(m[1]!, m[2]!); note(`CREATE INDEX ${m[1]} ON ${m[2]}`, m[2]!);
        if (!live.has(m[2]!)) info.problems.push(`índice ${m[1]} sobre ${m[2]}, que no existe`);
      } else if ((m = new RegExp(String.raw`^CREATE TRIGGER ${ident}[\s\S]*?\sON\s+${ident}`, "i").exec(s))) {
        if (trg.has(m[1]!)) info.problems.push(`CREATE TRIGGER ${m[1]}: ya existe`);
        info.triggersCreated.push(m[1]!); trg.set(m[1]!, m[2]!); note(`CREATE TRIGGER ${m[1]} ON ${m[2]}`, m[2]!);
        if (!live.has(m[2]!)) info.problems.push(`disparador ${m[1]} sobre ${m[2]}, que no existe`);
      } else if ((m = new RegExp(String.raw`^DROP TRIGGER (?:IF EXISTS )?${ident}`, "i").exec(s))) {
        const tbl = trg.get(m[1]!); if (!tbl) info.problems.push(`DROP TRIGGER ${m[1]}: no existía`);
        note(`DROP TRIGGER ${m[1]} (de ${tbl})`, tbl ?? m[1]!, tbl); trg.delete(m[1]!);
      } else if ((m = new RegExp(String.raw`^DROP INDEX (?:IF EXISTS )?${ident}`, "i").exec(s))) {
        const tbl = idx.get(m[1]!); note(`DROP INDEX ${m[1]}`, m[1]!, tbl); idx.delete(m[1]!);
      } else if ((m = new RegExp(String.raw`^DROP TABLE (?:IF EXISTS )?${ident}`, "i").exec(s))) {
        note(`DROP TABLE ${m[1]}`, m[1]!); live.delete(m[1]!);
        for (const [k, v] of [...idx]) if (v === m[1]) idx.delete(k);
        for (const [k, v] of [...trg]) if (v === m[1]) trg.delete(k);
      } else if ((m = new RegExp(String.raw`^ALTER TABLE ${ident}\s+RENAME TO\s+${ident}`, "i").exec(s))) {
        const origin = live.get(m[1]!); live.delete(m[1]!); live.set(m[2]!, origin ?? name);
        if (createdHere.delete(m[1]!)) createdHere.add(m[2]!);
        info.tablesCreated = info.tablesCreated.map((x) => (x === m![1] ? m![2]! : x));
      } else if ((m = new RegExp(String.raw`^ALTER TABLE ${ident}`, "i").exec(s))) {
        note(`ALTER TABLE ${m[1]}`, m[1]!);
      } else if ((m = new RegExp(String.raw`^(?:UPDATE|DELETE FROM|INSERT INTO)\s+${ident}`, "i").exec(s))) {
        note(`${s.split(/\s/)[0]} ${m[1]}`, m[1]!);
      } else if (!/^INSERT INTO _app_migrations/i.test(s)) info.problems.push(`sentencia no reconocida: ${s.slice(0, 50)}`);
    }
    info.dependsOnMigrations = [...new Set(Object.values(info.dependsOn))].filter((x) => x !== name).sort();
    info.tablesLiveAfter = info.tablesCreated.filter((t) => live.has(t));
    if (name === cutoff) { for (const t of live.keys()) atCutoff.tables.add(t); for (const t of trg.keys()) atCutoff.triggers.add(t); for (const i of idx.keys()) atCutoff.indexes.add(i); }
    out.push(info);
  }
  return out;
}

export const migrationNames = () => readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
