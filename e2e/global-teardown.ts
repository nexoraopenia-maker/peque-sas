import { cleanup } from "./support/db";
import { stopFakeS3 } from "./support/fake-s3";

export default async function globalTeardown() {
  await stopFakeS3();
  const raw = process.env.E2E_SEED;
  if (!raw) return;
  const s = JSON.parse(raw) as { tag: string; startedAt: string };
  await cleanup(s.tag, s.startedAt);
}
