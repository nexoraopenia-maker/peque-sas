import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Configuración estándar de Next (core-web-vitals + TypeScript). Las advertencias existentes NO se corrigen en masa (decisión del 06/12/2026):
// se corrigen al tocar cada archivo. `npm run lint` no debe introducir ERRORES nuevos.
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "lib/generated/**", ".dev/**", "test-results/**", "playwright-report/**", "node_modules/**"]),
]);
