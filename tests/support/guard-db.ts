// Salvaguarda: las pruebas remotas y de navegador CREAN y BORRAN datos. Solo se ejecutan contra una base local (file:) o una base Turso cuyo
// nombre indique desarrollo/pruebas (dev, test, staging). Para forzarlo en otra base: ALLOW_TESTS_ON_SHARED_DB=1 (no lo uses con clientes reales).
export function assertSafeTestDb(url = process.env.TURSO_DATABASE_URL ?? "") {
  if (!url) throw new Error("TURSO_DATABASE_URL no definida");
  if (url.startsWith("file:")) return;
  // servidor libSQL local (el mismo que ejecuta Turso) en esta misma máquina: http(s)/ws://127.0.0.1 o localhost; nunca un host remoto
  if (/^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(url)) return;
  if (/(dev|test|staging)/i.test(url) || process.env.ALLOW_TESTS_ON_SHARED_DB === "1") return;
  throw new Error("Las pruebas se niegan a correr contra esta base (no parece de desarrollo). Usa la base local de .env.local o define ALLOW_TESTS_ON_SHARED_DB=1 bajo tu responsabilidad.");
}
