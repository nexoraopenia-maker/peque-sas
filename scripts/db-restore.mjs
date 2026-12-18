// Restaura un volcado SQL (backup.sql de db-backup.mjs) en una base NUEVA y VACÍA, por el mismo protocolo que usa la aplicación (libsql/http/ws).
// Uso:  node scripts/db-restore.mjs <backup.sql> <URL_DESTINO> [--token-env=NOMBRE_VARIABLE]
//   El token (si hace falta) se lee de la variable de entorno indicada: nunca se pasa como argumento ni se imprime.
// Seguridad:
//  - Se NIEGA si la base destino tiene alguna tabla (solo restaura en bases vacías: nunca sobrescribe datos).
//  - Se NIEGA si el destino es el mismo que TURSO_DATABASE_URL del entorno (evita apuntar por error a la base en uso).
//  - Tras cargar, comprueba integridad y claves foráneas y muestra solo recuentos.
import { createClient } from "@libsql/client";
import { readFileSync } from "node:fs";

const [sqlFile, target, ...rest] = process.argv.slice(2);
if (!sqlFile || !target) { console.error("Uso: node scripts/db-restore.mjs <backup.sql> <URL_DESTINO> [--token-env=VARIABLE]"); process.exit(1); }
const tokenVar = (rest.find((a) => a.startsWith("--token-env=")) ?? "").slice(12);
const token = tokenVar ? process.env[tokenVar] : undefined;
if (tokenVar && !token) { console.error(`La variable ${tokenVar} no está definida.`); process.exit(1); }
if (process.env.TURSO_DATABASE_URL && process.env.TURSO_DATABASE_URL === target) { console.error("El destino es la base en uso (TURSO_DATABASE_URL). Abortado."); process.exit(1); }
const c = createClient({ url: target, authToken: token });
const tables = (await c.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)).rows.map((r) => String(r.name));
if (tables.length) { console.error(`El destino NO está vacío (${tables.length} tablas). Restaura solo en una base nueva. Abortado.`); process.exit(1); }
const t0 = Date.now();
await c.executeMultiple(readFileSync(sqlFile, "utf8"));
const n = (await c.execute(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)).rows[0].n;
const integrity = String((await c.execute("PRAGMA integrity_check")).rows[0][0]);
const fk = (await c.execute("PRAGMA foreign_key_check")).rows.length;
console.log(`Restauradas ${n} tablas en ${Date.now() - t0} ms; integrity_check=${integrity}; claves foráneas rotas=${fk}`);
c.close();
process.exit(integrity === "ok" && fk === 0 ? 0 : 1);
