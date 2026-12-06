// Clona la base ORIGEN (solo lectura) hacia una base de DESARROLLO distinta. El esquema se crea antes con db-migrate.mjs sobre el destino.
// Uso:  node --env-file=.env.prod.local scripts/db-clone.mjs <URL_DESTINO> [TOKEN_DESTINO]
//   (el origen sale de TURSO_DATABASE_URL / TURSO_AUTH_TOKEN del archivo de entorno que se pase; el destino, de los argumentos)
// Seguridad:
//  - Nunca escribe en el origen. Se niega si origen y destino son la misma base.
//  - NO copia credenciales ni secretos: WhatsAppConfig, SunatConfig (tokens cifrados con el AUTH_SECRET de producción), ParentAccessCode,
//    ParentAuthEvent, LoginAttempt, PaymentEvent, UserInvite ni las tablas internas. Con otro AUTH_SECRET serían ilegibles de todos modos.
//  - Los usuarios se copian con su hash de contraseña (bcrypt) para poder probar con las mismas cuentas; no hay sesiones que arrastrar.
import { createClient } from "@libsql/client";

const [target, targetToken] = process.argv.slice(2);
const srcUrl = process.env.TURSO_DATABASE_URL;
if (!srcUrl || !target) { console.error("Uso: node --env-file=<origen> scripts/db-clone.mjs <URL_DESTINO> [TOKEN_DESTINO]"); process.exit(1); }
if (srcUrl === target) { console.error("El origen y el destino son la misma base. Abortado."); process.exit(1); }
if (!target.startsWith("file:") && !target.startsWith("libsql://")) { console.error("Destino no admitido (usa file: o libsql://)."); process.exit(1); }

const SKIP = new Set(["_app_migrations", "WhatsAppConfig", "SunatConfig", "ParentAccessCode", "ParentAuthEvent", "LoginAttempt", "PaymentEvent", "UserInvite"]);
const src = createClient({ url: srcUrl, authToken: process.env.TURSO_AUTH_TOKEN });
const dst = createClient({ url: target, authToken: targetToken });

const tables = (await src.execute(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)).rows.map((r) => String(r.name)).filter((n) => !SKIP.has(n));
const existing = new Set((await dst.execute(`SELECT name FROM sqlite_master WHERE type = 'table'`)).rows.map((r) => String(r.name)));
const missing = tables.filter((t) => !existing.has(t));
if (missing.length) { console.error(`El destino no tiene el esquema (faltan: ${missing.join(", ")}). Ejecuta antes: node --env-file=<destino> scripts/db-migrate.mjs`); process.exit(1); }
const nonEmpty = [];
for (const t of tables) if (Number((await dst.execute(`SELECT COUNT(*) AS n FROM "${t}"`)).rows[0].n) > 0) nonEmpty.push(t);
if (nonEmpty.length) { console.error(`El destino ya tiene datos (${nonEmpty.join(", ")}). Para clonar de nuevo, bórralo y vuelve a migrar.`); process.exit(1); }

await dst.execute("PRAGMA foreign_keys = OFF"); // el orden entre tablas no importa; la integridad se comprueba al final
let total = 0;
for (const t of tables) {
  const rows = (await src.execute(`SELECT * FROM "${t}"`)).rows;
  if (!rows.length) continue;
  const cols = Object.keys(rows[0]).filter((k) => Number.isNaN(Number(k)));
  const stmt = `INSERT INTO "${t}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
  for (let i = 0; i < rows.length; i += 200) await dst.batch(rows.slice(i, i + 200).map((r) => ({ sql: stmt, args: cols.map((c) => r[c]) })), "write");
  total += rows.length;
  console.log(`  ${t}: ${rows.length}`);
}
const bad = (await dst.execute("PRAGMA foreign_key_check")).rows;
console.log(`Clonadas ${total} filas de ${tables.length} tablas. Comprobación de claves foráneas: ${bad.length ? `${bad.length} problemas` : "sin problemas"}.`);
console.log(`Omitidas por seguridad: ${[...SKIP].join(", ")}`);
src.close(); dst.close();
if (bad.length) process.exit(1);
