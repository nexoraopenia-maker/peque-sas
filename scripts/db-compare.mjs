// Compara DOS bases libSQL/Turso (solo lectura): esquema, migraciones aplicadas y huella de cada tabla. Sirve para:
//   · comprobar que una base restaurada o un punto de restauración de Turso es idéntico al origen;
//   · comprobar el estado de producción antes y después de una intervención (contra un manifiesto o contra otra base).
// Uso:  node scripts/db-compare.mjs --a=<URL_A> --b=<URL_B> [--a-token-env=VAR] [--b-token-env=VAR] [--ignore=Tabla1,Tabla2]
//   Los tokens se leen de variables de entorno (nunca como argumento). No imprime filas ni valores: solo nombres de tablas y recuentos.
//   Cada base se lee dentro de UNA transacción de lectura (instantánea consistente). Código de salida 0 = idénticas.
import { createClient } from "@libsql/client";
import { fingerprintAll, readSchemaObjects, schemaDigest } from "./backup-lib.mjs";

const arg = (k) => (process.argv.slice(2).find((a) => a.startsWith(`--${k}=`)) ?? "").slice(k.length + 3);
const [urlA, urlB] = [arg("a"), arg("b")];
if (!urlA || !urlB) { console.error("Uso: node scripts/db-compare.mjs --a=<URL> --b=<URL> [--a-token-env=VAR] [--b-token-env=VAR] [--ignore=T1,T2]"); process.exit(1); }
const tok = (k) => { const v = arg(k); if (!v) return undefined; if (!process.env[v]) { console.error(`La variable ${v} no está definida.`); process.exit(1); } return process.env[v]; };
const ignore = new Set(arg("ignore").split(",").filter(Boolean));
async function snapshot(url, token) {
  const c = createClient({ url, authToken: token, intMode: "bigint" });
  const tx = await c.transaction("read");                        // instantánea única de toda la base
  const objs = await readSchemaObjects(tx);
  const fp = await fingerprintAll(tx);
  const applied = fp["_app_migrations"] ? (await tx.execute("SELECT name, checksum FROM _app_migrations ORDER BY name")).rows.map((r) => `${r.name}:${r.checksum}`) : [];
  tx.close(); c.close();
  return { digest: schemaDigest(objs), objs: objs.length, fp, applied };
}
const [A, B] = [await snapshot(urlA, tok("a-token-env")), await snapshot(urlB, tok("b-token-env"))];
const names = [...new Set([...Object.keys(A.fp), ...Object.keys(B.fp)])].filter((t) => !ignore.has(t)).sort();
const diff = names.filter((t) => !A.fp[t] || !B.fp[t] || A.fp[t].rows !== B.fp[t].rows || A.fp[t].sha256 !== B.fp[t].sha256);
const rows = (X) => Object.entries(X.fp).filter(([t]) => !ignore.has(t)).reduce((n, [, v]) => n + v.rows, 0);
console.log(`A: ${Object.keys(A.fp).length} tablas, ${rows(A)} filas, ${A.objs} objetos, ${A.applied.length} migraciones`);
console.log(`B: ${Object.keys(B.fp).length} tablas, ${rows(B)} filas, ${B.objs} objetos, ${B.applied.length} migraciones`);
const schemaSame = A.digest === B.digest, migSame = A.applied.join("|") === B.applied.join("|");
console.log(`${schemaSame ? "✓" : "✗"} esquema (tablas, índices y disparadores) ${schemaSame ? "idéntico" : "DIFERENTE"}`);
console.log(`${migSame ? "✓" : "✗"} migraciones aplicadas y sus checksums ${migSame ? "idénticos" : "DIFERENTES"}`);
console.log(`${diff.length === 0 ? "✓" : "✗"} contenido de ${names.length} tablas ${diff.length === 0 ? "idéntico (huella SHA-256 por tabla)" : `difiere en: ${diff.join(", ")}`}`);
process.exit(schemaSame && migSame && diff.length === 0 ? 0 : 1);
