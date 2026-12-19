// Estima la latencia Vercel → base de datos SIN escribir nada: compara /api/health (función en iad1 que hace SELECT 1) con /api/cron/billing SIN credencial
// (función en la MISMA región que responde 401 antes de tocar la base y sin efectos). Misma red y mismo arranque de función: la diferencia ≈ la consulta a Turso.
// Uso: node scripts/measure-vercel-db-latency.mjs https://peque-sas.vercel.app [ruta-comparadora] [n]
// La diferencia de medianas ≈ coste de la consulta desde la función de Vercel (incluye arranque de la función si está fría: por eso se descartan las 3 primeras).
const [base, statPath = "/api/cron/billing", nArg = "25"] = process.argv.slice(2);
if (!base?.startsWith("https://")) { console.error("Uso: node scripts/measure-vercel-db-latency.mjs https://dominio [/ruta-estatica] [n]"); process.exit(1); }
const n = Number(nArg);
async function times(path) {
  const t = [];
  for (let i = 0; i < n + 3; i++) {
    const s = performance.now(); const r = await fetch(`${base}${path}${path.includes("?") ? "&" : "?"}m=${Date.now()}${i}`, { cache: "no-store" }); await r.arrayBuffer(); const ms = performance.now() - s;
    if (!(r.ok || (path === statPath && r.status === 401))) { console.error(`${path}: HTTP ${r.status}`); process.exit(1); }
    if (i >= 3) t.push(ms);
  }
  t.sort((a, b) => a - b); return { med: t[Math.floor(t.length / 2)], p90: t[Math.floor(t.length * 0.9)], min: t[0] };
}
const st = await times(statPath), hp = await times("/api/health");
const f = (x) => `${Math.round(x)} ms`;
console.log(`comparador ${statPath} (401, sin base): mediana ${f(st.med)} · p90 ${f(st.p90)} · mínimo ${f(st.min)}`);
console.log(`/api/health (SELECT 1 en Turso): mediana ${f(hp.med)} · p90 ${f(hp.p90)} · mínimo ${f(hp.min)}`);
console.log(`≈ coste de la base desde Vercel (diferencia de medianas): ${f(Math.max(0, hp.med - st.med))} · de mínimos: ${f(Math.max(0, hp.min - st.min))}`);
