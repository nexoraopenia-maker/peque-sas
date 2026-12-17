import { seed, seedPlayground } from "./support/db";
import { startFakeS3 } from "./support/fake-s3";

export default async function globalSetup() {
  const tag = `__e2e_${Date.now()}`;
  const s = await seed(tag);
  await seedPlayground(tag, 300);
  await startFakeS3();     // servidor S3 falso para probar la subida de fotos del catálogo (solo en memoria)
  // Los workers heredan el entorno definido aquí
  process.env.E2E_SEED = JSON.stringify(s);
}
