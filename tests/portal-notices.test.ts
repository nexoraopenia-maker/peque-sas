import { describe, expect, it } from "vitest";
import { buildNotices, type NoticeInput } from "@/lib/portal/notices-pure";

const base: NoticeInput = { today: "2026-12-17", memberships: [], nextSessions: [], pendingWorkshops: [], overdueInvoices: { count: 0, cents: 0 } };
const m = (o: Partial<NoticeInput["memberships"][number]>) => ({ id: "m1", planName: "Mensual", state: "ACTIVE" as const, endsOn: "2027-01-31", visitsLeft: null, minutesLeft: null, creditLeftCents: null, ...o });

describe("avisos del portal (V2-7)", () => {
  it("sin nada que avisar no hay avisos", () => {
    expect(buildNotices(base)).toEqual([]);
    expect(buildNotices({ ...base, memberships: [m({})] })).toEqual([]);
  });
  it("membresía por vencer: hoy, mañana y en N días", () => {
    expect(buildNotices({ ...base, memberships: [m({ state: "EXPIRING", endsOn: "2026-12-17" })] })[0]!.text).toContain("vence hoy");
    expect(buildNotices({ ...base, memberships: [m({ state: "EXPIRING", endsOn: "2026-12-18" })] })[0]!.text).toContain("vence mañana");
    expect(buildNotices({ ...base, memberships: [m({ state: "EXPIRING", endsOn: "2026-12-22" })] })[0]!.text).toContain("vence en 5 días");
  });
  it("vencida (solo los últimos 30 días), agotada y pago pendiente", () => {
    expect(buildNotices({ ...base, memberships: [m({ state: "EXPIRED", endsOn: "2026-12-10" })] })[0]).toMatchObject({ level: "danger" });
    expect(buildNotices({ ...base, memberships: [m({ state: "EXPIRED", endsOn: "2026-10-01" })] })).toEqual([]);   // vieja: ya no molesta
    expect(buildNotices({ ...base, memberships: [m({ state: "USED_UP", visitsLeft: 0 })] })[0]!.text).toContain("ya no tiene saldo");
    expect(buildNotices({ ...base, memberships: [m({ state: "PENDING" })] })[0]!.text).toContain("pago pendiente");
  });
  it("saldo bajo solo en membresías usables y nunca con saldo cero", () => {
    expect(buildNotices({ ...base, memberships: [m({ visitsLeft: 1 })] })[0]!.text).toContain("queda 1 visita");
    expect(buildNotices({ ...base, memberships: [m({ minutesLeft: 20 })] })[0]!.text).toContain("20 minutos");
    expect(buildNotices({ ...base, memberships: [m({ visitsLeft: 5, minutesLeft: 500 })] })).toEqual([]);
    expect(buildNotices({ ...base, memberships: [m({ state: "CANCELLED", visitsLeft: 1 })] })).toEqual([]);
  });
  it("talleres: sesión de hoy o mañana (no más lejos) y pago pendiente", () => {
    const sessions = [{ id: "a", workshopName: "Pintura", date: "2026-12-17", startTime: "16:00" }, { id: "b", workshopName: "Música", date: "2026-12-18", startTime: "10:00" }, { id: "c", workshopName: "Ciencia", date: "2026-12-20", startTime: "10:00" }];
    const t = buildNotices({ ...base, nextSessions: sessions }).map((n) => n.text);
    expect(t).toEqual(["Taller «Pintura» hoy a las 16:00.", "Taller «Música» mañana a las 10:00."]);
    expect(buildNotices({ ...base, pendingWorkshops: [{ id: "e1", workshopName: "Pintura", priceCents: 4000 }] })[0]!.text).toBe("El taller «Pintura» tiene un pago pendiente de S/ 40.00.");
  });
  it("mensualidades vencidas y orden: lo urgente primero; enlaces con el prefijo del menor", () => {
    const r = buildNotices({ ...base, overdueInvoices: { count: 2, cents: 20000 }, memberships: [m({ visitsLeft: 1 })], pendingWorkshops: [{ id: "e1", workshopName: "X", priceCents: 100 }] }, "/parent-portal/children/c1");
    expect(r.map((n) => n.level)).toEqual(["danger", "warn", "info"]);
    expect(r[0]).toMatchObject({ text: expect.stringContaining("2 mensualidades vencidas por S/ 200.00"), href: "/parent-portal/children/c1/finances" });
  });
});
