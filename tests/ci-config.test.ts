import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** El CI es parte de la calidad del proyecto: si alguien quita una comprobación o le da un secreto real, estas pruebas lo avisan. */
describe("CI (GitHub Actions)", () => {
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  it("ejecuta TODAS las comprobaciones exigidas: tipos, lint sin deuda, unitarias, compilación, integración y navegador", () => {
    for (const cmd of ["npx prisma validate", "npx tsc --noEmit", "npx eslint . --max-warnings 0", "npx vitest run", "npm run build", "RUN_REMOTE_TESTS=1 npx vitest run remote --no-file-parallelism", "npx playwright test", "node scripts/db-migrate.mjs"]) expect(ci, cmd).toContain(cmd);
  });
  it("corre en cada push y pull request, con permisos mínimos y sin secretos ni acceso a producción", () => {
    expect(ci).toMatch(/on:\s*\n\s*push:/); expect(ci).toContain("pull_request:"); expect(ci).toMatch(/permissions:\s*\n\s*contents: read/);
    expect(ci).not.toMatch(/secrets\./);                                                                  // ningún secreto del repositorio
    expect(ci).toContain('TURSO_DATABASE_URL: "file:./.dev/ci.db"');                                      // base temporal local, nunca Turso
    expect(ci).not.toMatch(/libsql:\/\/|TURSO_AUTH_TOKEN|\.env\.prod/);
  });
  it("el repositorio no tiene lint pendiente: la compuerta del CI (--max-warnings 0) no se puede relajar sin tocar este archivo", () => {
    expect(ci).not.toMatch(/--max-warnings\s+[1-9]/); expect(ci).not.toMatch(/continue-on-error:\s*true/);
  });
});
