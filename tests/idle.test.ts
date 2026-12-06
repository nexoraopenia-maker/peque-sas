import { describe, expect, it } from "vitest";
import { WARN_BEFORE_MS, idleMinutes, idleState } from "@/lib/auth/idle";

describe("inactividad", () => {
  it("tiempos por rol: SuperAdmin < dueño/admin < operación", () => {
    expect(idleMinutes("SUPERADMIN")).toBeLessThan(idleMinutes("OWNER"));
    expect(idleMinutes("OWNER")).toBe(idleMinutes("ADMIN"));
    expect(idleMinutes("OWNER")).toBeLessThan(idleMinutes("RECEPTION"));
    expect(idleMinutes("TEACHER")).toBe(idleMinutes("RECEPTION"));
  });
  it("estado según el tiempo sin actividad", () => {
    const m = 30, lim = m * 60_000, t0 = 1_000_000;
    expect(idleState(t0 + 1000, t0, m)).toBe("active");
    expect(idleState(t0 + lim - WARN_BEFORE_MS, t0, m)).toBe("warn");
    expect(idleState(t0 + lim - 1, t0, m)).toBe("warn");
    expect(idleState(t0 + lim, t0, m)).toBe("expired");
  });
  it("tras suspender el equipo (salto grande de reloj) expira de inmediato", () => {
    expect(idleState(1_000_000 + 10 * 3600_000, 1_000_000, 60)).toBe("expired");
  });
});
