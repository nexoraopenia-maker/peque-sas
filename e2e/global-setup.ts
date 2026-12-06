import { seed } from "./support/db";

export default async function globalSetup() {
  const tag = `__e2e_${Date.now()}`;
  const s = await seed(tag);
  // Los workers heredan el entorno definido aquí
  process.env.E2E_SEED = JSON.stringify(s);
}
