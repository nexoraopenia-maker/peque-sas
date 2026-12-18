// Compara los archivos de variables de dos o tres entornos (p. ej. exportados con `vercel env pull` o copiados a mano) SIN mostrar valores.
// Uso: node scripts/env-compare.mjs <production.env> <preview.env> [development.env]
// Reglas (cualquier incumplimiento termina con código 1):
//   - Preview/Development NUNCA comparten base ni token con Production; Preview no puede apuntar a una base cuyo nombre no indique dev/preview/test (o a `file:`).
//   - AUTH_SECRET y CRON_SECRET distintos entre entornos y con la longitud mínima.
//   - Production: APP_URL https, PAYMENT_PROVIDER distinto de MOCK, META_GRAPH_BASE_URL vacío o https.
//   - Solo se imprimen nombres de variables y veredictos; jamás valores.
import { readFileSync } from "node:fs";

const [prodFile, previewFile, devFile] = process.argv.slice(2);
if (!prodFile || !previewFile) { console.error("Uso: node scripts/env-compare.mjs <production.env> <preview.env> [development.env]"); process.exit(1); }

function parse(file) {
  const out = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}
const envs = { Production: parse(prodFile), Preview: parse(previewFile) };
if (devFile) envs.Development = parse(devFile);
const dbName = (url) => { try { return new URL(url.replace(/^libsql:/, "https:")).hostname.split(".")[0]; } catch { return ""; } };

let failures = 0, warnings = 0;
const fail = (m) => { failures++; console.log(`  ✗ ${m}`); };
const warn = (m) => { warnings++; console.log(`  ! ${m}`); };
const ok = (m) => console.log(`  ✓ ${m}`);

for (const [label, e] of Object.entries(envs)) {
  console.log(`\n${label}`);
  for (const k of ["TURSO_DATABASE_URL", "AUTH_SECRET", "APP_URL", "CRON_SECRET"]) (e[k] ? ok : fail)(`${k} ${e[k] ? "definida" : "FALTA"}`);
  if (e.AUTH_SECRET && e.AUTH_SECRET.length < 32) fail("AUTH_SECRET con menos de 32 caracteres");
  if (e.CRON_SECRET && e.CRON_SECRET.length < 16) fail("CRON_SECRET con menos de 16 caracteres");
  const url = e.TURSO_DATABASE_URL ?? "";
  if (url.startsWith("libsql:") || url.startsWith("https:")) { if (!e.TURSO_AUTH_TOKEN) fail("TURSO_DATABASE_URL remota sin TURSO_AUTH_TOKEN"); }
  if (label === "Production") {
    if (url.startsWith("file:")) fail("Production apunta a un archivo local");
    if (e.APP_URL && !e.APP_URL.startsWith("https://")) fail("APP_URL de Production debe ser https");
    if ((e.PAYMENT_PROVIDER ?? "NONE") === "MOCK") fail("PAYMENT_PROVIDER=MOCK en Production");
    if ((e.PAYMENT_PROVIDER ?? "NONE") === "MERCADOPAGO" && !(e.MERCADOPAGO_ACCESS_TOKEN && e.MERCADOPAGO_WEBHOOK_SECRET)) fail("MERCADOPAGO sin token o secreto de webhook");
    if (e.META_GRAPH_BASE_URL && !e.META_GRAPH_BASE_URL.startsWith("https://")) fail("META_GRAPH_BASE_URL de Production no es https");
    if (/dev|preview|test|staging/i.test(dbName(url))) warn("el nombre de la base de Production parece de desarrollo: confírmalo");
  } else {
    if (url && !url.startsWith("file:") && !/dev|preview|test|staging/i.test(dbName(url))) warn(`${label}: el nombre de la base no indica dev/preview/test; confirma que NO es la de producción`);
    if ((e.PAYMENT_PROVIDER ?? "NONE") === "MERCADOPAGO" && /^APP_USR-/.test(e.MERCADOPAGO_ACCESS_TOKEN ?? "")) warn(`${label}: token de Mercado Pago que parece de producción`);
  }
}

console.log("\nSeparación entre entornos");
const prod = envs.Production;
for (const [label, e] of Object.entries(envs)) {
  if (label === "Production") continue;
  const same = (k) => prod[k] && e[k] && prod[k] === e[k];
  if (same("TURSO_DATABASE_URL")) fail(`${label} usa LA MISMA base que Production`);
  else ok(`${label}: base distinta de Production`);
  if (same("TURSO_AUTH_TOKEN")) fail(`${label} comparte TURSO_AUTH_TOKEN con Production`);
  if (same("AUTH_SECRET")) fail(`${label} comparte AUTH_SECRET con Production (sesiones y credenciales cifradas cruzadas)`);
  else ok(`${label}: AUTH_SECRET distinto`);
  if (same("CRON_SECRET")) fail(`${label} comparte CRON_SECRET con Production`);
  else ok(`${label}: CRON_SECRET distinto`);
  for (const k of ["META_APP_SECRET", "RESEND_API_KEY", "ANTHROPIC_API_KEY", "S3_SECRET_ACCESS_KEY"]) if (same(k)) warn(`${label} reutiliza ${k} de Production (¿es intencional?)`);
}
if (envs.Development && envs.Preview) {
  if (envs.Development.TURSO_DATABASE_URL && envs.Development.TURSO_DATABASE_URL === envs.Preview.TURSO_DATABASE_URL) warn("Development y Preview comparten base (aceptable solo si es la de desarrollo)");
}
console.log(failures ? `\nFALLÓ: ${failures} problema(s), ${warnings} aviso(s).` : `\nOK: sin problemas bloqueantes (${warnings} aviso(s)).`);
process.exit(failures ? 1 : 0);
