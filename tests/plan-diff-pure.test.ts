import { describe, expect, it } from "vitest";
import { diffPlan } from "@/lib/superadmin/plan-diff";

const base = { name: "Plus", priceCents: 9900, billingPeriodDays: 30, maxUsers: 5, storageMb: 500, botMonthlyReplies: 300, modules: ["PLAYGROUND", "INVENTORY"] as const };

describe("diferencias de un plan editado (puro)", () => {
  it("sin cambios", () => { expect(diffPlan(base, { ...base, modules: [...base.modules] }).empty).toBe(true); });
  it("campos con etiqueta y valores legibles; precio en soles y «gratis»", () => {
    const d = diffPlan(base, { ...base, priceCents: 0, maxUsers: 8 });
    expect(d.fields).toEqual([{ field: "priceCents", label: "Precio", before: "S/ 99.00", after: "gratis" }, { field: "maxUsers", label: "Usuarios máx.", before: "5", after: "8" }]);
    expect(d.priceChanged).toBe(true); expect(d.empty).toBe(false);
  });
  it("módulos que se activan y se desactivan, en el orden del catálogo", () => {
    const d = diffPlan(base, { ...base, modules: ["DAYCARE", "PLAYGROUND"] });
    expect(d.modulesAdded).toEqual(["DAYCARE"]); expect(d.modulesRemoved).toEqual(["INVENTORY"]); expect(d.fields).toEqual([]);
  });
});
