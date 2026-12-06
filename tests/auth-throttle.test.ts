import { describe, expect, it } from "vitest";
import { LOGIN_LIMITS, clientIpFrom, isLoginThrottled, loginKeys } from "@/lib/auth/throttle";

const S = "s".repeat(32);

describe("límite de login: claves", () => {
  it("son hashes: no contienen el correo ni la IP", () => {
    const k = loginKeys("200.1.2.3", "Admin@Example.com", S);
    for (const v of Object.values(k)) { expect(v).not.toContain("200.1.2.3"); expect(v.toLowerCase()).not.toContain("admin"); }
  });
  it("normaliza el correo (mayúsculas y espacios)", () => {
    expect(loginKeys("1.1.1.1", " ADMIN@x.com ", S)).toEqual(loginKeys("1.1.1.1", "admin@x.com", S));
  });
  it("la clave por cuenta no depende de la IP; la de IP+cuenta sí", () => {
    const a = loginKeys("1.1.1.1", "a@x.com", S), b = loginKeys("2.2.2.2", "a@x.com", S);
    expect(a.account).toBe(b.account);
    expect(a.ipAccount).not.toBe(b.ipAccount);
    expect(a.ip).not.toBe(b.ip);
  });
  it("otro secreto produce otras claves", () => {
    expect(loginKeys("1.1.1.1", "a@x.com", S).ip).not.toBe(loginKeys("1.1.1.1", "a@x.com", "t".repeat(32)).ip);
  });
});

describe("límite de login: decisión", () => {
  const z = { ipAccount: 0, ip: 0, account: 0 };
  it("no bloquea por debajo de los umbrales", () => {
    expect(isLoginThrottled({ ipAccount: LOGIN_LIMITS.ipAccount - 1, ip: LOGIN_LIMITS.ip - 1, account: LOGIN_LIMITS.account - 1 })).toBe(false);
  });
  it("bloquea al alcanzar cualquiera de los umbrales", () => {
    expect(isLoginThrottled({ ...z, ipAccount: LOGIN_LIMITS.ipAccount })).toBe(true);
    expect(isLoginThrottled({ ...z, ip: LOGIN_LIMITS.ip })).toBe(true);
    expect(isLoginThrottled({ ...z, account: LOGIN_LIMITS.account })).toBe(true);
  });
  it("un atacante desde su IP no bloquea al dueño: 5 fallos de otra IP no suben el contador de la IP del dueño", () => {
    const attacker = loginKeys("9.9.9.9", "dueno@x.com", S), owner = loginKeys("1.1.1.1", "dueno@x.com", S);
    expect(attacker.ipAccount).not.toBe(owner.ipAccount); // contadores independientes
    expect(LOGIN_LIMITS.account).toBeGreaterThan(LOGIN_LIMITS.ipAccount * 10); // bloquear la cuenta global exige un ataque masivo
  });
});

describe("IP del cliente", () => {
  it("usa el primer valor de x-forwarded-for", () => {
    expect(clientIpFrom((n) => (n === "x-forwarded-for" ? "203.0.113.5, 10.0.0.1" : null))).toBe("203.0.113.5");
  });
  it("cae a x-real-ip y luego a 'unknown'", () => {
    expect(clientIpFrom((n) => (n === "x-real-ip" ? "198.51.100.7" : null))).toBe("198.51.100.7");
    expect(clientIpFrom(() => null)).toBe("unknown");
  });
});
