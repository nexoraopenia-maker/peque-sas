import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { clearLoginFailures, loginThrottled, recordLoginFailure } from "@/lib/auth/login-guard";
import { LOGIN_LIMITS, loginKeys } from "@/lib/auth/throttle";

// Contra Turso remoto (RUN_REMOTE_TESTS=1).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const S = process.env.AUTH_SECRET ?? "x".repeat(32);
const tag = `__login_${Date.now()}`;
const startedAt = new Date();

run("límite de login contra Turso", () => {
  afterAll(async () => { await db.loginAttempt.deleteMany({ where: { createdAt: { gte: startedAt } } }); });

  it("bloquea tras N fallos de la misma IP+cuenta y NO bloquea a otra IP", async () => {
    const attacker = loginKeys("198.51.100.1", `${tag}@x.com`, S), owner = loginKeys("198.51.100.2", `${tag}@x.com`, S);
    for (let i = 0; i < LOGIN_LIMITS.ipAccount; i++) { expect(await loginThrottled(attacker)).toBe(false); await recordLoginFailure(attacker); }
    expect(await loginThrottled(attacker)).toBe(true);
    expect(await loginThrottled(owner)).toBe(false); // el dueño legítimo, desde otra IP, entra
  });

  it("un acceso correcto reinicia el contador de IP+cuenta", async () => {
    const k = loginKeys("198.51.100.3", `${tag}b@x.com`, S);
    for (let i = 0; i < LOGIN_LIMITS.ipAccount; i++) await recordLoginFailure(k);
    expect(await loginThrottled(k)).toBe(true);
    await clearLoginFailures(k);
    expect(await loginThrottled(k)).toBe(false);
  });

  it("los correos inexistentes también cuentan (no se revela si la cuenta existe)", async () => {
    const k = loginKeys("198.51.100.4", `no-existe-${tag}@x.com`, S);
    for (let i = 0; i < LOGIN_LIMITS.ipAccount; i++) await recordLoginFailure(k);
    expect(await loginThrottled(k)).toBe(true);
  });

  it("los eventos solo guardan hashes (sin IP ni correo en claro)", async () => {
    const rows = await db.loginAttempt.findMany({ where: { createdAt: { gte: startedAt } }, select: { key: true } });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) { expect(r.key).not.toContain("198.51"); expect(r.key).not.toContain(tag); }
  });
});
