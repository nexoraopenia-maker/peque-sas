import { cleanup } from "./support/db";

export default async function globalTeardown() {
  const raw = process.env.E2E_SEED;
  if (!raw) return;
  const s = JSON.parse(raw) as { tag: string; startedAt: string };
  await cleanup(s.tag, s.startedAt);
}
