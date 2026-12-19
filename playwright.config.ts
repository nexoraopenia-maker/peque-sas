import { defineConfig, devices } from "@playwright/test";

// Pruebas de humo en NAVEGADOR REAL (Chromium) contra `next dev` en el puerto 3100 y la base Turso de desarrollo (.env.local).
// Los datos de prueba llevan un prefijo único y se borran al terminar (e2e/global-teardown.ts). NUNCA apuntar a producción.
const PORT = Number(process.env.E2E_PORT ?? 3100);          // E2E_PORT / E2E_S3_PORT: para correr dos juegos de pruebas a la vez sin chocar
const S3_PORT = Number(process.env.E2E_S3_PORT ?? 3190);
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: { baseURL: `http://localhost:${PORT}`, locale: "es-PE", timezoneId: "America/Lima", trace: "retain-on-failure", screenshot: "only-on-failure" },
  // chromium: escritorio (todas las pruebas). ipad: WebKit —el motor de Safari— con el tamaño y el táctil de un iPad, SOLO para las pruebas de tablet (*.tablet.spec.ts):
  // npx playwright test --project=ipad. Es un emulador del motor, no un iPad real: la prueba en el dispositivo sigue siendo necesaria (ver docs/CIRCUITO_LUDOTECA.md).
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /.*\.tablet\.spec\.ts/ },
    { name: "ipad", use: { ...devices["iPad (gen 7)"] }, testMatch: /.*\.tablet\.spec\.ts/ },
  ],
  webServer: {
    command: `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 180_000,
    // APP_URL apunta al puerto de prueba para que los enlaces de invitación funcionen; el resto viene de .env.local
    env: { APP_URL: `http://localhost:${PORT}`, NEXT_TELEMETRY_DISABLED: "1", S3_ENDPOINT: `http://127.0.0.1:${S3_PORT}`, S3_BUCKET: "e2e-bucket", S3_ACCESS_KEY_ID: "TESTKEY", S3_SECRET_ACCESS_KEY: "testsecret", S3_REGION: "auto" },   // S3 FALSO local (e2e/support/fake-s3.ts)
  },
});
