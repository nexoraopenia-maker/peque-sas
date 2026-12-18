// Experimento: añade latencia de red simulada a TODAS las peticiones HTTP y ejecuta el script indicado
const ms = Number(process.env.SIM_RTT_MS || 150); let n = 0;
const real = globalThis.fetch;
globalThis.fetch = async (...a) => { n++; await new Promise((r) => setTimeout(r, ms)); return real(...a); };
process.on("exit", () => console.log(`[latencia simulada ${ms} ms] peticiones HTTP: ${n}`));
await import(process.argv[2].startsWith(".") ? process.argv[2] : "./" + process.argv[2]);
