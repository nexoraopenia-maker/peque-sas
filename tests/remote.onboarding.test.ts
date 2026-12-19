import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { moduleSet } from "@/lib/plans/modules";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/password";
import { ForbiddenError } from "@/lib/rbac";
import { createClient, reissueOwnerInvite } from "@/lib/superadmin/onboarding";
import { hashInviteToken, inviteInfo, redeemInvite } from "@/lib/auth/invite";
import { isValidRuc } from "@/lib/sunat/pure";
import { BillingError } from "@/lib/billing/service";

// Contra Turso remoto (RUN_REMOTE_TESTS=1). Requiere APP_URL (viene de .env.local).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
vi.setConfig({ testTimeout: 90_000 }); // bcrypt + escrituras a Turso remoto
const tag = `__onb_${Date.now()}`;
const PW = "Contrasena-Segura-123";
let seq = 0, planPaid = "", planFree = "", planDemo = "", other = "", SA = "", otherOwner = "";
const tenants: string[] = [];
const rucs: string[] = [];
const nextRuc = () => { for (let n = 20000000001 + Math.floor(Math.random() * 5_000_000) * 7; ; n++) if (isValidRuc(String(n)) && !rucs.includes(String(n))) { rucs.push(String(n)); return String(n); } };
const input = (over: Record<string, unknown> = {}) => ({ name: `${tag} Cliente ${++seq}`, businessType: "ludoteca", ownerName: "Propietaria Prueba", ownerEmail: `${tag}-o${seq}@example.test`, planId: planPaid, ...over });
const tokenOf = (url: string) => url.split("/activate/")[1]!;
const make = async (over: Record<string, unknown> = {}) => { const r = await createClient(SA, input(over)); tenants.push(r.tenantId); return r; };

run("P0.2: alta de clientes reales e invitaciones (Turso remoto)", () => {
  beforeAll(async () => {
    planPaid = (await db.plan.create({ data: { name: `${tag}-paid`, modules: ["PLAYGROUND", "DAYCARE"], maxUsers: 5, priceCents: 9900 } })).id;
    planFree = (await db.plan.create({ data: { name: `${tag}-free`, modules: ["PLAYGROUND"], maxUsers: 3, priceCents: 0 } })).id;
    planDemo = (await db.plan.create({ data: { name: `${tag}-demo`, modules: ["PLAYGROUND"], isDemo: true } })).id;
    other = (await db.tenant.create({ data: { name: `${tag}-other`, businessType: "t", planId: planFree, modules: ["PLAYGROUND"] } })).id;
    tenants.push(other);
    otherOwner = (await db.user.create({ data: { email: `${tag}-otherowner@example.test`, name: "x", role: "OWNER", tenantId: other, passwordHash: "x", mustChangePassword: false } })).id;
    SA = (await db.user.create({ data: { email: `${tag}-sa@example.test`, name: "sa", role: "SUPERADMIN", tenantId: null, passwordHash: "x", mustChangePassword: false } })).id;
  }, 120000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: tenants } } };
    await db.auditLog.deleteMany({ where: { OR: [{ tenantId: { in: tenants } }, { actorId: SA }] } });
    await db.userInvite.deleteMany(w); await db.saasInvoice.deleteMany(w); await db.subscription.deleteMany(w);
    await db.user.deleteMany(w); await db.user.deleteMany({ where: { id: SA } });
    await db.tenant.deleteMany({ where: { id: { in: tenants } } });
    await db.plan.deleteMany({ where: { id: { in: [planPaid, planFree, planDemo] } } });
  }, 180000);

  it("crea establecimiento ACTIVE, propietario pendiente de activar, suscripción con prueba e invitación (solo hash en la base)", async () => {
    const ruc = nextRuc();
    const r = await make({ ruc, legalName: "Peques SAC", address: "Av. Siempre Viva 123", phone: "012345678", trialDays: 10 });
    const t = await db.tenant.findFirstOrThrow({ where: { id: r.tenantId } });
    expect(t).toMatchObject({ status: "ACTIVE", ruc, legalName: "Peques SAC", planId: planPaid }); expect(t.demoExpiresAt).toBeNull();
    expect([...moduleSet(t.modules)].sort()).toEqual(["ACCOUNTS", "DAYCARE", "PLAYGROUND"]); // vacío = todos los del plan (Cuentas se hereda de Ludoteca, V2-16)
    const owner = await db.user.findFirstOrThrow({ where: { tenantId: r.tenantId } });
    expect(owner).toMatchObject({ role: "OWNER", mustChangePassword: true, isActive: true });
    const sub = await db.subscription.findFirstOrThrow({ where: { tenantId: r.tenantId } });
    expect(Math.round((sub.currentPeriodEnd.getTime() - sub.currentPeriodStart.getTime()) / 86_400_000)).toBe(10);
    const token = tokenOf(r.inviteUrl);
    const inv = await db.userInvite.findFirstOrThrow({ where: { userId: owner.id } });
    expect(inv.tokenHash).toBe(hashInviteToken(token)); expect(inv.tokenHash).not.toContain(token);
    expect(JSON.stringify(inv)).not.toContain(token); expect(JSON.stringify(owner)).not.toContain(token);
    expect(r.emailStatus).toBe(process.env.RESEND_API_KEY ? r.emailStatus : "NOT_CONFIGURED"); // sin Resend: el enlace es copiable
    expect((await db.auditLog.findMany({ where: { tenantId: r.tenantId, action: "superadmin.client.create" } })).length).toBe(1);
  });

  it("nadie conoce la contraseña: no se puede entrar sin activar", async () => {
    const r = await make(); const owner = await db.user.findFirstOrThrow({ where: { tenantId: r.tenantId } });
    expect(await verifyPassword("", owner.passwordHash)).toBe(false);
    expect(await verifyPassword("password", owner.passwordHash)).toBe(false);
    expect(r.inviteUrl).toMatch(/\/activate\/[A-Za-z0-9_-]{43}$/);
  });

  it("solo un SuperAdmin activo puede crear clientes", async () => {
    await expect(createClient(otherOwner, input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createClient("no-existe", input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(reissueOwnerInvite(otherOwner, other)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("valida plan, módulos, correo y RUC duplicados", async () => {
    await expect(createClient(SA, input({ planId: planDemo }))).rejects.toThrow(/plan comercial/);
    await expect(createClient(SA, input({ planId: "nope" }))).rejects.toBeInstanceOf(BillingError);
    await expect(createClient(SA, input({ planId: planFree, modules: ["DAYCARE"] }))).rejects.toThrow(/no están incluidos/);
    const a = await make({ ruc: nextRuc() });
    const ownerEmail = (await db.user.findFirstOrThrow({ where: { tenantId: a.tenantId } })).email;
    await expect(createClient(SA, input({ ownerEmail }))).rejects.toThrow(/correo ya está registrado/);
    const t = await db.tenant.findFirstOrThrow({ where: { id: a.tenantId } });
    await expect(createClient(SA, input({ ruc: t.ruc! }))).rejects.toThrow(/RUC/);
    await expect(createClient(SA, input({ ruc: "20123456780" }))).rejects.toThrow();
    expect(await db.tenant.count({ where: { name: { contains: tag }, planId: planDemo } })).toBe(0);
  });

  it("un plan gratuito no crea suscripción de cobro", async () => {
    const r = await make({ planId: planFree });
    const sub = await db.subscription.findFirst({ where: { tenantId: r.tenantId } });
    expect(sub === null || sub.status === "CANCELED").toBe(true); expect(r.trialEndsAt).toBeNull();
  });

  it("activar: contraseña propia, sesión nueva, un solo uso y la invitación queda consumida", async () => {
    const r = await make(); const token = tokenOf(r.inviteUrl);
    const info = await inviteInfo(token); expect(info).toMatchObject({ email: r.ownerEmail, tenantName: r.tenantName });
    expect((await redeemInvite(token, "corta", "corta")).ok).toBe(false);
    expect(await redeemInvite(token, PW, PW + "x")).toMatchObject({ ok: false, error: expect.stringMatching(/no coinciden/) });
    const before = await db.user.findFirstOrThrow({ where: { tenantId: r.tenantId } });
    const ok = await redeemInvite(token, PW, PW);
    expect(ok.ok).toBe(true);
    const after = await db.user.findFirstOrThrow({ where: { tenantId: r.tenantId } });
    expect(after.mustChangePassword).toBe(false); expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    expect(await verifyPassword(PW, after.passwordHash)).toBe(true);
    const again = await redeemInvite(token, "Otra-Contrasena-999", "Otra-Contrasena-999");
    expect(again.ok).toBe(false);
    expect(await verifyPassword(PW, (await db.user.findFirstOrThrow({ where: { tenantId: r.tenantId } })).passwordHash)).toBe(true); // no se pisó
    expect(await inviteInfo(token)).toBeNull();
  });

  it("dos canjes simultáneos: solo uno gana", async () => {
    const r = await make(); const token = tokenOf(r.inviteUrl);
    const res = await Promise.all([redeemInvite(token, PW, PW), redeemInvite(token, PW + "1", PW + "1")]);
    expect(res.filter((x) => x.ok).length).toBe(1);
  });

  it("enlaces inválidos, vencidos, de otro formato o de cuentas suspendidas no sirven (mismo mensaje)", async () => {
    expect(await inviteInfo("x")).toBeNull(); expect(await inviteInfo("a".repeat(43))).toBeNull(); expect(await inviteInfo("../../etc/passwd")).toBeNull();
    const bad = await redeemInvite("a".repeat(43), PW, PW);
    const r = await make(); const token = tokenOf(r.inviteUrl);
    await db.userInvite.updateMany({ where: { tenantId: r.tenantId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await redeemInvite(token, PW, PW);
    expect(bad).toEqual(expired); expect(bad.ok).toBe(false);
    const s = await make(); await db.tenant.update({ where: { id: s.tenantId }, data: { status: "SUSPENDED", suspendedAt: new Date(), suspensionSource: "ADMIN" } });
    expect(await inviteInfo(tokenOf(s.inviteUrl))).toBeNull();
  });

  it("reenviar invitación: revoca la anterior; tras activar ya no se puede reenviar", async () => {
    const r = await make(); const old = tokenOf(r.inviteUrl);
    const n = await reissueOwnerInvite(SA, r.tenantId);
    expect(tokenOf(n.inviteUrl)).not.toBe(old);
    expect(await inviteInfo(old)).toBeNull(); expect(await inviteInfo(tokenOf(n.inviteUrl))).not.toBeNull();
    expect((await redeemInvite(tokenOf(n.inviteUrl), PW, PW)).ok).toBe(true);
    await expect(reissueOwnerInvite(SA, r.tenantId)).rejects.toThrow(/ya activó/);
  });

  it("una invitación no sirve para tomar una cuenta que ya tiene contraseña propia", async () => {
    const r = await make(); const token = tokenOf(r.inviteUrl);
    await db.user.updateMany({ where: { tenantId: r.tenantId }, data: { mustChangePassword: false } });
    expect(await inviteInfo(token)).toBeNull(); expect((await redeemInvite(token, PW, PW)).ok).toBe(false);
  });

  it("aislamiento: la invitación solo afecta a su propio propietario", async () => {
    const a = await make(), b = await make();
    await redeemInvite(tokenOf(a.inviteUrl), PW, PW);
    expect((await db.user.findFirstOrThrow({ where: { tenantId: b.tenantId } })).mustChangePassword).toBe(true);
    expect((await db.user.findFirstOrThrow({ where: { id: otherOwner } })).passwordHash).toBe("x");
  });
});
