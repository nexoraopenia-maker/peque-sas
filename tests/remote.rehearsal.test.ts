import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { Prisma } from "@/lib/generated/prisma/client";
import { getDashboard } from "@/lib/dashboard/service";
import { dashboardPlan } from "@/lib/dashboard/pure";
import { admitWithCapacity } from "@/lib/playground/admission";
import { loadTicket, ticketPdf, ensureTicket } from "@/lib/playground/tickets";
import { getOccupancy } from "@/lib/playground/occupancy";
import { saveCapacitySettings, saveOverageRule, getCapacityConfig } from "@/lib/playground/config";
import { openCashSession, quotePlayground, checkoutPlayground, getOpenSession } from "@/lib/billing/service";
import { schemaStatus } from "@/lib/db/schema";
import { MODULE_KEYS } from "@/lib/plans/modules";

// ENSAYO de una migración sobre una copia anonimizada de producción (REHEARSAL_DB=1 y TURSO_DATABASE_URL=file:… de la copia).
// Recorre el establecimiento REAL de la copia (ya anonimizado): modelos, panel, cobro y las funciones nuevas de la V2-1. Solo escribe en la copia.
const run = process.env.REHEARSAL_DB === "1" && (process.env.TURSO_DATABASE_URL ?? "").startsWith("file:") ? describe : describe.skip;
const lower = (s: string) => s[0]!.toLowerCase() + s.slice(1);

run("Ensayo sobre la copia anonimizada de producción", () => {
  it("la base es la copia (nunca producción) y no queda ninguna migración pendiente", async () => {
    expect(process.env.TURSO_DATABASE_URL).toMatch(/^file:/);
    expect(await schemaStatus()).toMatchObject({ ok: true, pending: [] });
  });

  it("los 77 modelos anteriores y los 8 nuevos (85) se consultan sin error contra la base migrada", async () => {
    const names = Object.keys(Prisma.ModelName);
    expect(names.length).toBeGreaterThanOrEqual(85);        // 77 de antes de la V2-1 + 8 de la 0026 (+ los de migraciones posteriores, que se ensayan en su propio archivo)
    for (const m of names) await expect((db as unknown as Record<string, { count: () => Promise<number> }>)[lower(m)]!.count(), m).resolves.toBeTypeOf("number");
  });

  it("el establecimiento real de la copia: panel principal con todos los indicadores anteriores y los nuevos", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const plan = dashboardPlan("OWNER", t.modules);
    expect(plan.widgets.has("playgroundEnding") && plan.widgets.has("occupancy")).toBe(true);
    const d = await getDashboard(t.id, plan.widgets);
    expect(d.occupancy?.general.capacity).toBeGreaterThan(0);
    expect(Array.isArray(d.ending?.items)).toBe(true);
    expect(d.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(MODULE_KEYS.length).toBeGreaterThan(0);
  });

  it("ingreso real con capacidad, zona, ticket, excepción y cobro con regla por bloque (V2-1) sobre datos anonimizados", async () => {
    const t = await db.tenant.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
    const user = await db.user.findFirstOrThrow({ where: { tenantId: t.id, role: "OWNER" } });
    const rate = await db.playgroundRate.findFirstOrThrow({ where: { tenantId: t.id, isActive: true }, orderBy: { minutes: "asc" } });
    const kids = await db.child.findMany({ where: { tenantId: t.id }, take: 3, orderBy: { createdAt: "asc" } });
    expect(kids.length).toBeGreaterThanOrEqual(2);
    if (!(await getOpenSession(t.id))) await openCashSession(t.id, user.id, 5000);
    const zone = await db.playZone.create({ data: { tenantId: t.id, name: "Zona ensayo", capacity: 1 } });
    await saveCapacitySettings(t.id, user.id, { mode: "STRICT", ageMode: "WARN", alertPercent: 90 }, null);
    const input = { tenantId: t.id, userId: user.id, zoneId: zone.id, canOverride: false, overrideReason: null, rate: { id: rate.id, name: rate.name, minutes: rate.minutes, priceCents: rate.priceCents, extraMinuteCents: rate.extraMinuteCents } };
    const a = await admitWithCapacity({ ...input, childId: kids[0]!.id, braceletCode: "ENS-1" });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.ticketNumber).toBe(1);
    const blocked = await admitWithCapacity({ ...input, childId: kids[1]!.id, braceletCode: "ENS-2" });
    expect(blocked).toMatchObject({ ok: false, code: "BLOCKED" });
    const b = await admitWithCapacity({ ...input, childId: kids[1]!.id, braceletCode: "ENS-2", canOverride: true, overrideReason: "Ensayo de excepción autorizada" });
    expect(b.ok).toBe(true);
    expect((await db.playCapacityException.count({ where: { tenantId: t.id } }))).toBe(1);
    const tk = await loadTicket(t.id, a.sessionId);
    expect(tk?.view.businessName).toBe(t.name);
    expect(ticketPdf(tk!).toString("latin1").startsWith("%PDF-1.4")).toBe(true);
    expect(await ensureTicket(t.id, user.id, a.sessionId)).toBe(1);                     // idempotente
    const occ = await getOccupancy(t.id);
    expect(occ.zones.find((z) => z.id === zone.id)?.view).toMatchObject({ present: 2, capacity: 1, level: "FULL" });
    // cobro con regla por bloque 10 min tras 25 min excedidos
    await saveOverageRule(t.id, user.id, { mode: "PER_BLOCK", blockMinutes: 10, blockPriceCents: 400, rounding: "UP" });
    await db.playgroundSession.update({ where: { id: a.sessionId }, data: { checkInAt: new Date(Date.now() - (rate.minutes + 25) * 60_000 + 15_000) } });
    const q = await quotePlayground(t.id, a.sessionId);
    expect(q.items.find((i) => i.kind === "EXTRA_MINUTES")).toMatchObject({ quantity: 3, unitPriceCents: 400, totalCents: 1200 });
    const sale = await checkoutPlayground({ tenantId: t.id, userId: user.id, sessionId: a.sessionId, pay: { first: "EFECTIVO", firstAmountCents: null }, pickup: { kind: "GUARDIAN", refId: "x", name: "Persona" } });
    expect((await db.sale.findFirstOrThrow({ where: { id: sale.saleId } })).totalCents).toBe(q.totalCents);
    expect((await getCapacityConfig(t.id)).zones.length).toBeGreaterThan(0);
  });
});
