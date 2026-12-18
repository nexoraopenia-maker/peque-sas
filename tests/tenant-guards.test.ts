import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// V2-10: guardas estáticas de aislamiento entre establecimientos. El tenantId SIEMPRE sale de la sesión; nunca de un formulario, una URL o un cuerpo de petición.
function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (p.includes("generated") || n === "node_modules" || n === ".next") continue;
    if (statSync(p).isDirectory()) files(p, out); else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}
const SOURCES = ["actions", "app", "lib", "components"].flatMap((d) => files(d));

/** Formas de leer un establecimiento desde datos que controla el navegador. */
const FROM_REQUEST = [
  /\.get\(\s*["'`](tenantId|tenant_id|tenant)["'`]\s*\)/,                   // formData.get("tenantId") / searchParams.get("tenant")
  /(form|formData|body|json|payload|input|searchParams|params|query)\.tenantId\b/,
  /(form|formData|body|json|payload|searchParams|params)\[\s*["'`]tenantId["'`]\s*\]/,
];
/** Excepciones revisadas a mano (ninguna hoy). Cada una debe explicar por qué el valor NO lo controla el navegador. */
const REVIEWED = new Set<string>([]);

describe("aislamiento: el establecimiento nunca viene del navegador", () => {
  it("ningún archivo lee tenantId de formularios, URLs ni cuerpos de petición", () => {
    const offenders: string[] = [];
    for (const f of SOURCES) {
      if (REVIEWED.has(f)) continue;
      const lines = readFileSync(f, "utf8").split("\n");
      lines.forEach((l, i) => { if (!l.trim().startsWith("//") && FROM_REQUEST.some((re) => re.test(l))) offenders.push(`${f}:${i + 1}: ${l.trim().slice(0, 120)}`); });
    }
    expect(offenders).toEqual([]);
  });

  it("las acciones públicas (sin sesión) son solo las esperadas y ninguna recibe un tenantId", () => {
    const publicFiles = SOURCES.filter((f) => /actions\/(menu-public|portal|activate|auth|password)\.ts$/.test(f));
    for (const f of publicFiles) expect(readFileSync(f, "utf8"), f).not.toMatch(/tenantId\s*:\s*(String|Number)\(form/);
  });
});
