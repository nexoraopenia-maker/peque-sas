import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { readFileSync, readdirSync } from "node:fs";
import { CLIENT_STATES, STATE_LABEL, clientState, matchesSearch, type StateInput } from "@/lib/superadmin/clients-pure";
import { PURGE_COVERAGE, USER_REF_IGNORED, USER_REF_TABLES, isDemoChildName, isDemoGuardian, isDemoProduct, isDemoStaff } from "@/lib/superadmin/convert-pure";
import { DEMO_FAMILIES, DEMO_PRODUCTS, demoDni } from "@/lib/superadmin/pure";
import { IMPERSONATION_DENIED_PERMISSIONS, IMP_ALLOWED_MINUTES } from "@/lib/auth/impersonation";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";
import { clientSchema } from "@/lib/superadmin/client-pure";

const now = new Date("2026-12-06T12:00:00Z"), later = new Date("2026-12-20T00:00:00Z"), before = new Date("2026-12-01T00:00:00Z");
const base: StateInput = { status: "ACTIVE", planIsDemo: false, planPriceCents: 9900, demoExpiresAt: null, sub: { status: "ACTIVE", currentPeriodEnd: later }, hasPaidInvoice: false, now };

describe("estado del cliente: prueba / activo / vencido / suspendido", () => {
  it("suspendido manda sobre todo y distingue impago", () => {
    expect(clientState({ ...base, status: "SUSPENDED", suspensionSource: "BILLING" })).toMatchObject({ state: "SUSPENDED", detail: "Suspendido por impago" });
    expect(clientState({ ...base, status: "SUSPENDED", suspensionSource: "ADMIN", planIsDemo: true })).toMatchObject({ state: "SUSPENDED", detail: "Suspendido por el SuperAdmin" });
  });
  it("demo: prueba hasta su fecha; después, vencido", () => {
    expect(clientState({ ...base, status: "DEMO", planIsDemo: true, planPriceCents: 0, demoExpiresAt: later, sub: null })).toMatchObject({ state: "TRIAL", expiresAt: later });
    expect(clientState({ ...base, status: "DEMO", planIsDemo: true, planPriceCents: 0, demoExpiresAt: before, sub: null })).toMatchObject({ state: "EXPIRED", detail: "Demo vencida" });
  });
  it("plan de pago: prueba sin pagos, vencido si no pagó a tiempo o el cobro venció, activo si ya pagó", () => {
    expect(clientState(base)).toMatchObject({ state: "TRIAL", expiresAt: later });
    expect(clientState({ ...base, sub: { status: "ACTIVE", currentPeriodEnd: before } })).toMatchObject({ state: "EXPIRED", detail: "Prueba terminada sin pago" });
    expect(clientState({ ...base, sub: { status: "PAST_DUE", currentPeriodEnd: before } })).toMatchObject({ state: "EXPIRED", detail: "Cobro vencido" });
    expect(clientState({ ...base, hasPaidInvoice: true })).toMatchObject({ state: "ACTIVE", expiresAt: later });
  });
  it("plan gratuito o sin suscripción: activo sin vencimiento", () => {
    expect(clientState({ ...base, planPriceCents: 0, sub: null })).toMatchObject({ state: "ACTIVE", expiresAt: null });
    expect(clientState({ ...base, sub: { status: "CANCELED", currentPeriodEnd: before } })).toMatchObject({ state: "ACTIVE", expiresAt: null });
  });
  it("etiquetas en español", () => { expect(CLIENT_STATES.map((s) => STATE_LABEL[s])).toEqual(["Prueba", "Activo", "Vencido", "Suspendido"]); });
  it("búsqueda: todas las palabras, sin tildes ni mayúsculas, en cualquier campo", () => {
    expect(matchesSearch("peques felic", ["Peques Felices SAC", null])).toBe(true);
    expect(matchesSearch("MARIA lópez", ["Dueña", "maria.lopez@x.pe", "María López"])).toBe(true);
    expect(matchesSearch("20131312955", ["Centro", "20131312955"])).toBe(true);
    expect(matchesSearch("zzz", ["Centro"])).toBe(false);
    expect(matchesSearch("   ", ["Centro"])).toBe(true);
  });
});

describe("qué es un dato ficticio de una demo (nunca borrar algo real)", () => {
  it("las familias sembradas por la demo se reconocen con DOS marcas (nombre y DNI)", () => {
    expect(isDemoGuardian({ fullName: DEMO_FAMILIES[0].guardian, dni: demoDni(0) })).toBe(true);
    expect(isDemoGuardian({ fullName: "Lucía Ramos (demo)", dni: "45678912" })).toBe(false);        // mismo nombre, DNI real: se conserva
    expect(isDemoGuardian({ fullName: "Lucía Ramos", dni: "00000001" })).toBe(false);               // DNI de ejemplo pero sin la marca del nombre
    expect(isDemoGuardian({ fullName: "X (demo)", dni: null })).toBe(false);
    expect(isDemoChildName(DEMO_FAMILIES[0].child)).toBe(true); expect(isDemoChildName("Mateo Real")).toBe(false);
  });
  it("productos: solo el catálogo de ejemplo exacto (SKU y nombre)", () => {
    expect(isDemoProduct({ sku: DEMO_PRODUCTS[0].sku, name: DEMO_PRODUCTS[0].name })).toBe(true);
    expect(isDemoProduct({ sku: DEMO_PRODUCTS[0].sku, name: "Gaseosa propia" })).toBe(false);
    expect(isDemoProduct({ sku: null, name: DEMO_PRODUCTS[0].name })).toBe(false);
  });
  it("usuarios: solo cuentas de ejemplo que no son propietario", () => {
    expect(isDemoStaff({ email: "reception.ab12@demo.example.test", role: "RECEPTION" })).toBe(true);
    expect(isDemoStaff({ email: "owner@demo.example.test", role: "OWNER" })).toBe(false);
    expect(isDemoStaff({ email: "ana@gmail.com", role: "RECEPTION" })).toBe(false);
  });
});

describe("cobertura del borrado de la conversión contra el esquema REAL (todas las migraciones en memoria)", () => {
  async function schema() {
    const c = createClient({ url: ":memory:" });
    const dirs = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    for (const d of dirs) {
      const sql = readFileSync(`prisma/migrations/${d}/migration.sql`, "utf8");
      await c.batch(sql.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x)).map((x) => ({ sql: x })), "write");
    }
    const tables = (await c.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)).rows.map((r) => String(r.name));
    const refs = new Map<string, Set<string>>();
    for (const t of tables) for (const f of (await c.execute(`PRAGMA foreign_key_list("${t}")`)).rows) { const p = String(f.table); if (p === t) continue; if (!refs.has(p)) refs.set(p, new Set()); refs.get(p)!.add(t); }
    return refs;
  }
  it("toda tabla con clave foránea hacia lo que se borra está cubierta por el borrado (si añades una, esta prueba falla)", async () => {
    const refs = await schema();
    const missing: string[] = [];
    for (const [parent, covered] of Object.entries(PURGE_COVERAGE)) for (const t of refs.get(parent) ?? []) if (!covered.includes(t)) missing.push(`${t} → ${parent}`);
    expect(missing, `Tablas que apuntan a datos de ejemplo y el borrado no cubre:\n${missing.join("\n")}`).toEqual([]);
  });
  it("las referencias a User que se revisan antes de borrar un usuario de ejemplo coinciden con el esquema", async () => {
    const refs = await schema();
    const real = [...(refs.get("User") ?? [])].filter((t) => !USER_REF_IGNORED.includes(t)).sort();
    expect(real).toEqual([...USER_REF_TABLES].sort());
    const src = readFileSync("lib/superadmin/convert.ts", "utf8");
    for (const t of USER_REF_TABLES) expect(src, `convert.ts no revisa ${t}`).toContain(`"${t}"`);
  });
});

describe("sesión de soporte: límites", () => {
  it("duraciones permitidas: 15, 30 y 60 minutos", () => { expect([...IMP_ALLOWED_MINUTES]).toEqual([15, 30, 60]); });
  it("lo vetado durante una impersonación son permisos reales y cubre credenciales, usuarios, mensajes, facturación y campañas", () => {
    const all = new Set(Object.values(ROLE_PERMISSIONS).flatMap((s) => [...s]));
    for (const p of IMPERSONATION_DENIED_PERMISSIONS) expect(all.has(p as never), p).toBe(true);
    for (const p of ["users:manage", "whatsapp:configure", "whatsapp:use", "settings:manage", "sunat:manage", "marketing:manage"]) expect(IMPERSONATION_DENIED_PERMISSIONS as readonly string[]).toContain(p);
  });
});

describe("asistente de nuevo cliente: validación", () => {
  const ok = { name: "Peques Feliz", businessType: "ludoteca", ownerName: "Ana Quispe", ownerEmail: "a@b.pe", planId: "p" };
  it("los datos de ejemplo vienen desactivados por defecto", () => { expect(clientSchema.parse(ok).seedSample).toBe(false); expect(clientSchema.parse({ ...ok, seedSample: true }).seedSample).toBe(true); });
});
