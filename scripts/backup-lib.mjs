// Utilidades compartidas por db-backup.mjs y db-backup-verify.mjs. Nunca imprimen filas ni valores.
import { createHash } from "node:crypto";

export const quoteId = (n) => `"${String(n).replaceAll('"', '""')}"`;

/** Normaliza un valor conservando su TIPO (entero, real, texto, blob, nulo): así una huella detecta también un cambio de tipo. */
export function tag(v) {
  if (v === null || v === undefined) return "n";
  if (typeof v === "bigint") return `i:${v}`;
  if (typeof v === "number") return Number.isInteger(v) ? `r:${v}.0` : `r:${v}`;
  if (typeof v === "string") return `t:${v}`;
  if (v instanceof ArrayBuffer) return `b:${Buffer.from(v).toString("hex")}`;
  if (ArrayBuffer.isView(v)) return `b:${Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("hex")}`;
  return `?:${String(v)}`;
}
export const rowLine = (columns, row) => JSON.stringify(columns.map((c) => tag(row[c])));

/** Acumulador de huella de una tabla (conteo + hash de todas sus filas, en el orden en que se lean). */
export function tableHasher() {
  const h = createHash("sha256"); let rows = 0;
  return { add(columns, row) { h.update(rowLine(columns, row)).update("\n"); rows++; }, done: () => ({ rows, sha256: h.digest("hex") }) };
}

/** Objetos del esquema (tablas, índices, disparadores, vistas), sin las tablas internas de SQLite. */
export async function readSchemaObjects(c) {
  const rows = (await c.execute(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL`)).rows;
  return rows.map((r) => ({ type: String(r.type), name: String(r.name), tbl: String(r.tbl_name), sql: String(r.sql) }));
}
export const schemaDigest = (objs) => createHash("sha256").update([...objs].sort((a, b) => (a.type + a.name).localeCompare(b.type + b.name)).map((o) => `${o.type}|${o.name}|${o.tbl}|${o.sql}`).join("\n")).digest("hex");

export async function columnsOf(c, table) {
  return (await c.execute(`PRAGMA table_info(${quoteId(table)})`)).rows.map((r) => String(r.name));
}

/** Huella de TODAS las tablas de una base (cada tabla ordenada por rowid). */
export async function fingerprintAll(c) {
  const names = (await c.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).rows.map((r) => String(r.name));
  const out = {};
  for (const t of names) {
    const cols = await columnsOf(c, t); const h = tableHasher();
    for (let off = 0; ; off += 1000) {
      const rows = (await c.execute(`SELECT * FROM ${quoteId(t)} ORDER BY rowid LIMIT 1000 OFFSET ${off}`)).rows;
      for (const r of rows) h.add(cols, r);
      if (rows.length < 1000) break;
    }
    out[t] = h.done();
  }
  return out;
}

/** Literal SQL de un valor para el volcado de texto. */
export function sqlLiteral(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "bigint") return String(v);
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("valor no finito en el volcado"); return Number.isInteger(v) ? `${v}.0` : String(v); }
  if (typeof v === "string") return `'${v.replaceAll("'", "''")}'`;
  const buf = v instanceof ArrayBuffer ? Buffer.from(v) : ArrayBuffer.isView(v) ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : null;
  if (buf) return `X'${buf.toString("hex")}'`;
  throw new Error(`tipo de valor no admitido en el volcado: ${typeof v}`);
}

/**
 * Instantánea COMPLETA de una base en DOS peticiones (lista de tablas + un único lote de lectura con esquema, todas las filas, migraciones, integridad y claves foráneas).
 * Mismo resultado que readSchemaObjects + fingerprintAll, pero sin una petición por tabla: con latencia de red alta pasa de ~250 a 2 peticiones. Pensada para bases pequeñas
 * (las filas de todas las tablas viajan en una sola respuesta); para bases grandes usa fingerprintAll (paginado).
 */
export async function snapshotAll(client) {
  const names = (await client.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).rows.map((r) => String(r.name));
  const stmts = [
    { sql: `SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL` },
    ...names.map((t) => ({ sql: `SELECT * FROM ${quoteId(t)} ORDER BY rowid` })),
    { sql: "PRAGMA integrity_check" }, { sql: "PRAGMA foreign_key_check" },
  ];
  const res = await client.batch(stmts, "read");
  const objs = res[0].rows.map((r) => ({ type: String(r.type), name: String(r.name), tbl: String(r.tbl_name), sql: String(r.sql) }));
  const fp = {}; let applied = [];
  names.forEach((t, i) => {
    const rs = res[1 + i], h = tableHasher();
    for (const row of rs.rows) h.add(rs.columns, row);
    fp[t] = h.done();
    if (t === "_app_migrations") applied = rs.rows.map((r) => String(r.name)).sort();
  });
  const integrity = String(res[1 + names.length].rows[0][0]), fk = res[2 + names.length].rows.length;
  return { objs, digest: schemaDigest(objs), fp, applied, tables: names, integrity, fk };
}
