import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MIN_DNI_DIGITS, isStillValid, verifyMessage, verifyPickup } from "@/lib/safety/verify";
import { INCIDENT_TYPE_LABEL, SEVERITIES, SEVERITY_LABEL, cleanDescription, isIncidentKind, isSeverity, severityAtLeast, severityOf } from "@/lib/incidents/pure";
import { incidentAlertMsg, incidentNoticeMsg, pickupDeniedMsg } from "@/lib/automations/messages";
import { RULES, ruleAvailable, ruleDef } from "@/lib/automations/rules";
import { allowedItems } from "@/lib/nav";
import { ROLE_PERMISSIONS, tenantCan } from "@/lib/rbac/permissions";

describe("verificación de quien retira (política)", () => {
  const v = (o: Partial<Parameters<typeof verifyPickup>[0]>) => verifyPickup({ kind: "AUTHORIZED", storedDni: "45678901", typed: "", confirmed: false, ...o });
  it("persona autorizada CON DNI registrado: hay que teclear los últimos dígitos y coincidir; marcar la casilla no basta", () => {
    expect(v({})).toEqual({ ok: false, reason: "NEEDS_VERIFICATION" });
    expect(v({ confirmed: true })).toEqual({ ok: false, reason: "NEEDS_VERIFICATION" });
    expect(v({ typed: "901" })).toEqual({ ok: true, method: "DNI_PARTIAL" });
    expect(v({ typed: "8901" })).toEqual({ ok: true, method: "DNI_PARTIAL" });
    expect(v({ typed: "45678901" })).toEqual({ ok: true, method: "DNI_PARTIAL" });
    expect(v({ typed: "902" })).toEqual({ ok: false, reason: "DNI_MISMATCH" });
    expect(v({ typed: "123", confirmed: true })).toEqual({ ok: false, reason: "DNI_MISMATCH" });       // confirmar no tapa un DNI que no coincide
    expect(v({ typed: "01" })).toEqual({ ok: false, reason: "DNI_TOO_SHORT" });
    expect(v({ typed: "9".repeat(13) })).toEqual({ ok: false, reason: "DNI_TOO_SHORT" });
  });
  it("persona autorizada SIN DNI registrado: solo vale la confirmación manual del personal", () => {
    expect(v({ storedDni: null })).toEqual({ ok: false, reason: "NEEDS_VERIFICATION" });
    expect(v({ storedDni: null, confirmed: true })).toEqual({ ok: true, method: "MANUAL" });
    expect(v({ storedDni: "", typed: "123" })).toEqual({ ok: false, reason: "NEEDS_VERIFICATION" });    // no hay con qué comparar
    expect(v({ storedDni: null, typed: "123", confirmed: true })).toEqual({ ok: true, method: "MANUAL" });
  });
  it("apoderado: la verificación es opcional, pero si teclea dígitos deben coincidir", () => {
    const g = (o: Partial<Parameters<typeof verifyPickup>[0]> = {}) => verifyPickup({ kind: "GUARDIAN", storedDni: "40111222", typed: "", confirmed: false, ...o });
    expect(g()).toEqual({ ok: true, method: "NONE" });
    expect(g({ typed: "222" })).toEqual({ ok: true, method: "DNI_PARTIAL" });
    expect(g({ typed: "999" })).toEqual({ ok: false, reason: "DNI_MISMATCH" });
    expect(g({ storedDni: null })).toEqual({ ok: true, method: "NONE" });
  });
  it("ignora espacios y guiones al comparar y los mensajes explican qué hacer sin revelar el DNI", () => {
    expect(v({ typed: " 8-901 " })).toEqual({ ok: true, method: "DNI_PARTIAL" });
    expect(v({ storedDni: "4567 8901", typed: "901" })).toEqual({ ok: true, method: "DNI_PARTIAL" });
    for (const r of ["DNI_MISMATCH", "DNI_TOO_SHORT", "NEEDS_VERIFICATION"] as const) { expect(verifyMessage(r, true)).not.toMatch(/45678901/); expect(verifyMessage(r, false).length).toBeGreaterThan(10); }
    expect(verifyMessage("DNI_TOO_SHORT", true)).toContain(String(MIN_DNI_DIGITS));
    expect(verifyMessage("NEEDS_VERIFICATION", true)).toMatch(/últimos dígitos/);
    expect(verifyMessage("NEEDS_VERIFICATION", false)).toMatch(/confirmación/);
  });
  it("vigencia: sin fecha no vence; vence al FINAL del día indicado", () => {
    expect(isStillValid(null, "2026-12-14")).toBe(true); expect(isStillValid(undefined, "2026-12-14")).toBe(true);
    expect(isStillValid("2026-12-14", "2026-12-14")).toBe(true);
    expect(isStillValid("2026-12-13", "2026-12-14")).toBe(false);
    expect(isStillValid("2027-01-01", "2026-12-31")).toBe(true);
  });
});

describe("incidencias (lógica pura)", () => {
  it("gravedad: orden, validación y valor por omisión para incidencias anteriores a la 0022", () => {
    expect(SEVERITIES).toEqual(["LOW", "MEDIUM", "HIGH"]);
    expect(severityAtLeast("HIGH", "MEDIUM")).toBe(true); expect(severityAtLeast("MEDIUM", "HIGH")).toBe(false); expect(severityAtLeast("LOW", "LOW")).toBe(true);
    expect(severityOf(undefined)).toBe("LOW"); expect(severityOf("HIGH")).toBe("HIGH"); expect(severityOf("X")).toBe("LOW");
    expect(isSeverity("MEDIUM")).toBe(true); expect(isSeverity("medium")).toBe(false);
    expect(isIncidentKind("DAYCARE")).toBe(true); expect(isIncidentKind("OTHER")).toBe(false);
    expect(SEVERITY_LABEL.HIGH).toBe("Grave"); expect(INCIDENT_TYPE_LABEL.FALL).toBe("Caída");
  });
  it("la descripción se recorta y se valida (3 a 1000 caracteres)", () => {
    expect(cleanDescription("  se cayó  ")).toEqual({ ok: true, text: "se cayó" });
    expect(cleanDescription("ab").ok).toBe(false); expect(cleanDescription("   ").ok).toBe(false); expect(cleanDescription(null).ok).toBe(false);
    expect(cleanDescription("x".repeat(1001)).ok).toBe(false); expect(cleanDescription("x".repeat(1000)).ok).toBe(true);
  });
  it("los avisos NO cuentan lo ocurrido (dato de un menor): solo menor, tipo y gravedad", () => {
    const m = [pickupDeniedMsg({ tenant: "Peques", child: "Luis", person: "Carlos", time: "17:05" }), incidentAlertMsg({ tenant: "Peques", child: "Luis", type: "Caída", severity: "grave" }), incidentNoticeMsg({ guardian: "Ana", child: "Luis", type: "Caída", tenant: "Peques" })];
    expect(m[0]!.vars).toEqual(["Peques", "Luis", "Carlos", "17:05"]); expect(m[1]!.vars).toEqual(["Peques", "Luis", "Caída", "grave"]); expect(m[2]!.vars).toEqual(["Ana", "Luis", "Caída", "Peques"]);
    for (const x of m) { expect(x.text).not.toMatch(/\n/); expect(x.text).not.toMatch(/tobog|sangr|golpe|alerg/i); }
  });
});

describe("reglas y menú de la 6a", () => {
  it("las tres reglas nuevas necesitan la 0022; la de apoderado es manual; las de alerta van al propietario", () => {
    for (const k of ["PICKUP_DENIED_ALERT", "INCIDENT_ALERT", "INCIDENT_PARENT_NOTICE"] as const) expect(ruleDef(k).needsMigration, k).toBe("0022_pickup_incidents");
    expect(RULES.filter((r) => r.needsMigration).map((r) => r.key).sort()).toEqual(["INCIDENT_ALERT", "INCIDENT_PARENT_NOTICE", "PICKUP_DENIED_ALERT"]);
    expect(ruleDef("INCIDENT_PARENT_NOTICE").trigger).toBe("MANUAL");
    expect(ruleDef("PICKUP_DENIED_ALERT").audience).toMatch(/propietario/i); expect(ruleDef("INCIDENT_ALERT").audience).toMatch(/propietario/i);
    expect(ruleDef("INCIDENT_PARENT_NOTICE").audience).toMatch(/NO cuenta lo ocurrido/);
    expect(ruleAvailable(["PLAYGROUND", "WHATSAPP"], ruleDef("INCIDENT_ALERT"))).toBe(false);               // sin Automatizaciones
    expect(ruleAvailable(["WHATSAPP", "AUTOMATIONS"], ruleDef("INCIDENT_ALERT"))).toBe(true);
  });
  it("«Incidencias y retiros» aparece solo si el cliente tiene ludoteca o guardería, para todo rol operativo", () => {
    const f = { WHATSAPP: false, SUNAT: false, REPORTS: true, AUTOMATIONS: false };
    const has = (role: "OWNER" | "ADMIN" | "RECEPTION" | "TEACHER", modules: string[]) => allowedItems({ role, modules, features: f }).some((i) => i.href === "/incidents");
    expect(has("OWNER", ["PLAYGROUND"])).toBe(true); expect(has("TEACHER", ["DAYCARE"])).toBe(true); expect(has("RECEPTION", ["PLAYGROUND", "DAYCARE"])).toBe(true);
    expect(has("OWNER", ["RESERVATIONS", "INVENTORY"])).toBe(false);
    for (const r of ["OWNER", "ADMIN", "RECEPTION", "TEACHER"] as const) expect(ROLE_PERMISSIONS[r].has("incidents:view"), r).toBe(true);
    expect(tenantCan("OWNER", ["PLAYGROUND"], "incidents:view")).toBe(true);                               // núcleo: sin módulo propio; la página filtra por tipo
  });
});

describe("cableado de seguridad (si alguien lo quita, esta prueba lo avisa)", () => {
  const src = (f: string) => readFileSync(f, "utf8");
  it("las dos salidas verifican a quien retira, respetan la vigencia y registran los denegados", () => {
    for (const f of ["actions/playground.ts", "actions/daycare.ts"]) {
      const s = src(f);
      expect(s, f).toContain("resolvePickup("); expect(s, f).toContain("verifyPickup("); expect(s, f).toContain("logDenied(");
      expect(s, f).not.toContain("resolvePickupName");
      expect(s, f).toMatch(/DNI_MISMATCH/);
    }
    expect(src("lib/billing/service.ts")).toContain('outcome: "RELEASED"');                                  // la bitácora se escribe en la transacción del cobro
    expect(src("actions/daycare.ts")).toContain('outcome: "RELEASED"');
  });
  it("los dígitos del DNI tecleados nunca se guardan ni se registran", () => {
    for (const f of ["actions/playground.ts", "actions/daycare.ts", "lib/safety/events.ts", "lib/safety/denied.ts", "lib/billing/service.ts"]) expect(src(f), f).not.toMatch(/docDigits[^)]*(audit|create|metadata|note)/);
    const events = src("lib/safety/events.ts"); expect(events).not.toMatch(/typed|docDigits/);
  });
});
