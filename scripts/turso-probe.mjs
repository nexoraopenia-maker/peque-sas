// Sondas de red y de transacciones contra una base de DESARROLLO (solo crea y borra una tabla propia _probe). Uso: node --env-file=<dev.env> scripts/turso-probe.mjs
import { createClient } from "@libsql/client";
const url = process.env.TURSO_DATABASE_URL ?? "";
if (!/(dev|test|staging)/i.test(url) && !/127\.0\.0\.1|localhost/.test(url)) { console.error("Solo contra bases de desarrollo."); process.exit(1); }
const c = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = []; for (let i = 0; i < 15; i++) { const s = performance.now(); await c.execute("SELECT 1"); t.push(performance.now() - s); }
t.sort((a, b) => a - b); console.log(`latencia SELECT 1 (15): mínima ${Math.round(t[0])} ms · mediana ${Math.round(t[7])} ms · máxima ${Math.round(t[14])} ms`);
console.log(`protocolo del cliente: ${url.startsWith("libsql:") ? "libsql:// (el cliente @libsql/client lo sirve por HTTP)" : url.split(":")[0]}`);
await c.execute("CREATE TABLE IF NOT EXISTS _probe (id INTEGER PRIMARY KEY, v TEXT)");
// ¿Cuánto tiempo puede quedar INACTIVA una transacción interactiva antes de que el servidor la cancele?
for (const s of [1, 3, 5, 8, 12, 20]) {
  const tx = await c.transaction("write");
  try { await tx.execute("INSERT INTO _probe (v) VALUES ('a')"); await sleep(s * 1000); await tx.execute("INSERT INTO _probe (v) VALUES ('b')"); await tx.commit(); console.log(`transacción inactiva ${s} s entre sentencias: OK`); }
  catch (e) { console.log(`transacción inactiva ${s} s entre sentencias: CANCELADA (${String(e.message).replace(/\s+/g, " ").slice(0, 110)})`); try { tx.close(); } catch { /* ya cerrada */ } }
}
// ¿Y una transacción ACTIVA larga (muchas sentencias seguidas)?
{ const tx = await c.transaction("write"); const s0 = performance.now(); let n = 0;
  try { while (performance.now() - s0 < 45000) { await tx.execute("INSERT INTO _probe (v) VALUES ('c')"); n++; } await tx.commit(); console.log(`transacción activa de 45 s (${n} sentencias): OK`); }
  catch (e) { console.log(`transacción activa: CANCELADA a los ${Math.round((performance.now() - s0) / 1000)} s tras ${n} sentencias (${String(e.message).replace(/\s+/g, " ").slice(0, 110)})`); try { tx.close(); } catch { /* */ } } }
await c.execute("DROP TABLE _probe"); c.close();
