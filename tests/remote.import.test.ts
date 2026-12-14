import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { ImportError, applyFamilies, discardPreview, getPreview, listBatches, previewFamilies, undoFamilies } from "@/lib/import/service";
import { TEMPLATE_CSV } from "@/lib/import/families";

// Importación de familias (6c). Contra la base de pruebas (RUN_REMOTE_TESTS=1).
const run = process.env.RUN_REMOTE_TESTS === "1" ? describe : describe.skip;
const tag = `__imp_${Date.now()}`;
let planId = "", A = "", B = "", uA = "", uB = "";
const HEAD = "apoderado,dni,telefono,correo,menor,fecha_nacimiento,alergias";
const csv = (...rows: string[]) => [HEAD, ...rows].join("\n");
const counts = async (t: string) => ({ g: await db.guardian.count({ where: { tenantId: t } }), c: await db.child.count({ where: { tenantId: t } }), l: await db.childGuardian.count({ where: { tenantId: t } }) });
const apply = (t = A, id: string) => applyFamilies(t, id);

run("importación de familias (base de pruebas)", () => {
  beforeAll(async () => {
    planId = (await db.plan.create({ data: { name: tag, modules: [] } })).id;
    A = (await db.tenant.create({ data: { name: `${tag}-A`, businessType: "t", planId, modules: ["PLAYGROUND", "DAYCARE"] } })).id;
    B = (await db.tenant.create({ data: { name: `${tag}-B`, businessType: "t", planId, modules: ["PLAYGROUND"] } })).id;
    uA = (await db.user.create({ data: { email: `${tag}-a@example.test`, name: "Dueña A", role: "OWNER", tenantId: A, passwordHash: "x" } })).id;
    uB = (await db.user.create({ data: { email: `${tag}-b@example.test`, name: "Dueña B", role: "OWNER", tenantId: B, passwordHash: "x" } })).id;
  }, 120000);
  afterAll(async () => {
    const w = { where: { tenantId: { in: [A, B] } } };
    for (const m of ["importBatchItem", "importBatch", "consentEvent", "playgroundSession", "childGuardian", "guardian", "child", "auditLog", "user"] as const) await (db[m] as unknown as { deleteMany: (a: object) => Promise<unknown> }).deleteMany(w);
    await db.tenant.deleteMany({ where: { id: { in: [A, B] } } }); await db.plan.deleteMany({ where: { id: planId } });
  }, 120000);

  it("la vista previa NO crea familias: valida, cuenta, reporta errores por fila y guarda las filas solo en el lote", async () => {
    const before = await counts(A);
    const id = await previewFamilies(A, uA, "familias.csv", csv("María Pérez,40111222,987654321,maria@example.com,Luis Pérez,2021-03-15,Maní", "María Pérez,40111222,987654321,,Ana Pérez,15/08/2019,", "Juan Soto,12,,,Beto,2020-01-01,", ",,,,Sin apoderado,,", "Rosa,,955000111,no-correo,Caro,2031-01-01,"));
    expect(await counts(A)).toEqual(before);
    const p = (await getPreview(A, id))!;
    expect(p).toMatchObject({ status: "PREVIEW", totalRows: 5, validRows: 2, errorRows: 3, newGuardians: 1, newChildren: 2, linkedGuardians: 0, skippedRows: 0 });
    expect(p.errors.map((e) => e.line)).toEqual([4, 5, 6]);
    expect(p.errors[0]!.message).toMatch(/dni/); expect(p.errors[1]!.message).toMatch(/apoderado/); expect(p.errors[2]!.message).toMatch(/correo.*fecha_nacimiento|fecha_nacimiento.*correo/);
    expect(p.sample.map((r) => r.childName)).toEqual(["Luis Pérez", "Ana Pérez"]);
    // otro establecimiento no ve ni puede aplicar la vista previa
    expect(await getPreview(B, id)).toBeNull();
    await expect(apply(B, id)).rejects.toThrow(/ya no está disponible/);
    await discardPreview(A, id);
    expect(await getPreview(A, id)).toBeNull();
    await expect(discardPreview(A, id)).rejects.toThrow(ImportError);
  });

  it("archivos inválidos se rechazan con un mensaje claro y sin crear lote", async () => {
    const n = await db.importBatch.count({ where: { tenantId: A } });
    await expect(previewFamilies(A, uA, "x.csv", "")).rejects.toThrow(/vacío/);
    await expect(previewFamilies(A, uA, "x.csv", "apoderado,dni\nAna,123")).rejects.toThrow(/«menor»/);
    await expect(previewFamilies(A, uA, "x.csv", 'apoderado,menor\n"abierta,Beto')).rejects.toThrow(/comillas/);
    await expect(previewFamilies(A, uA, "x.csv", "a,b\n" + "x".repeat(1_100_000))).rejects.toThrow(/1 MB/);
    expect(await db.importBatch.count({ where: { tenantId: A } })).toBe(n);
  });

  it("aplicar crea apoderados, menores y vínculos con los datos limpios, sin consentimiento de marketing; borra las filas del lote y se aplica UNA sola vez", async () => {
    const id = await previewFamilies(A, uA, "plantilla.csv", TEMPLATE_CSV);
    const before = await counts(A);
    const r = await apply(A, id);
    expect(r).toEqual({ newGuardians: 2, newChildren: 2, linkedGuardians: 0, skipped: 0 });
    expect(await counts(A)).toEqual({ g: before.g + 2, c: before.c + 2, l: before.l + 3 });
    const maria = await db.guardian.findFirstOrThrow({ where: { tenantId: A, dni: "40111222" } });
    expect(maria).toMatchObject({ fullName: "María Pérez", phone: "987654321", phoneDigits: "987654321", email: "maria@example.com", marketingConsent: false, loyaltyPoints: 0 });
    const luis = await db.child.findFirstOrThrow({ where: { tenantId: A, fullName: "Luis Pérez" }, include: { guardians: true } });
    expect(luis.guardians).toHaveLength(2);                                                     // padre y madre del mismo menor
    expect(luis).toMatchObject({ allergies: "Maní" }); expect(luis.birthDate?.toISOString().slice(0, 10)).toBe("2021-03-15");
    expect((await db.child.findFirstOrThrow({ where: { tenantId: A, fullName: "Ana Pérez" } })).birthDate?.toISOString().slice(0, 10)).toBe("2019-08-15");
    expect((await db.child.findFirstOrThrow({ where: { tenantId: A, fullName: "Ana Pérez" } })).medicalAlerts).toBe("Asma");
    const b = await db.importBatch.findFirstOrThrow({ where: { id } });
    expect(b).toMatchObject({ status: "APPLIED", payload: null, newChildren: 2, newGuardians: 2 }); expect(b.appliedAt).not.toBeNull();   // los datos personales del lote ya no se conservan
    expect(await db.importBatchItem.count({ where: { tenantId: A, batchId: id } })).toBe(2 + 2 + 3);
    await expect(apply(A, id)).rejects.toThrow(/ya no está disponible/);                         // no se aplica dos veces
    expect(await db.consentEvent.count({ where: { tenantId: A } })).toBe(0);
    // cada menor importado queda con su apoderado autorizado a recoger (igual que al crear una familia a mano)
    expect((await db.childGuardian.findMany({ where: { tenantId: A, childId: luis.id } })).every((l) => l.canPickup)).toBe(true);
  });

  it("al importar de nuevo, el apoderado que ya existe se vincula (no se duplica) y el menor repetido se omite", async () => {
    const before = await counts(A);
    const id = await previewFamilies(A, uA, "otra.csv", csv("María Pérez,40111222,,,Luis Pérez,2021-03-15,", "María Pérez,40111222,,,Caro Pérez,2023-05-05,", "Otra persona,,987654321,,Dani Otro,,"));
    expect(await getPreview(A, id)).toMatchObject({ newGuardians: 0, newChildren: 2, linkedGuardians: 1, skippedRows: 1 });     // María por DNI; «Otra persona» por teléfono (987654321 = María)
    const r = await apply(A, id);
    expect(r).toMatchObject({ newGuardians: 0, newChildren: 2, linkedGuardians: 1, skipped: 1 });
    expect(await counts(A)).toEqual({ g: before.g, c: before.c + 2, l: before.l + 2 });
    expect(await db.guardian.count({ where: { tenantId: A, dni: "40111222" } })).toBe(1);
    expect((await db.childGuardian.count({ where: { tenantId: A, guardian: { dni: "40111222" } } }))).toBe(4);       // Luis, Ana, Caro y Dani (esta última coincidió por el teléfono)
  });

  it("dos «Confirmar» simultáneos crean las familias UNA sola vez", async () => {
    const id = await previewFamilies(A, uA, "carrera.csv", csv("Carrera Uno,45000001,,,Niño Carrera,2020-02-02,"));
    const before = await counts(A);
    const res = await Promise.allSettled([apply(A, id), apply(A, id)]);
    expect(res.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await counts(A)).toEqual({ g: before.g + 1, c: before.c + 1, l: before.l + 1 });
  });

  it("deshacer borra EXACTAMENTE lo que creó el lote y nada más; no se puede deshacer dos veces", async () => {
    const keep = await counts(A);
    const id = await previewFamilies(A, uA, "deshacer.csv", csv("Temporal Uno,46000001,,,Temp Niño,2020-02-02,", "Temporal Dos,46000002,987000111,,Temp Niña,2021-02-02,"));
    await apply(A, id);
    expect(await counts(A)).toEqual({ g: keep.g + 2, c: keep.c + 2, l: keep.l + 2 });
    expect(await undoFamilies(A, uA, id)).toEqual({ guardians: 2, children: 2 });
    expect(await counts(A)).toEqual(keep);
    expect(await db.importBatch.findFirstOrThrow({ where: { id } })).toMatchObject({ status: "UNDONE", undoneById: uA });
    await expect(undoFamilies(A, uA, id)).rejects.toThrow(/aplicada y no deshecha/);
    await expect(undoFamilies(B, uB, id)).rejects.toThrow(/aplicada y no deshecha/);                                        // otro establecimiento ni lo ve
  });

  it("no se puede deshacer si ya se usó lo importado (todo o nada) y el mensaje dice qué lo usa", async () => {
    const id = await previewFamilies(A, uA, "usado.csv", csv("Usada Uno,47000001,,,Niño Usado,2020-02-02,", "Usada Dos,47000002,,,Niña Libre,2020-03-03,"));
    await apply(A, id);
    const used = await db.child.findFirstOrThrow({ where: { tenantId: A, fullName: "Niño Usado" } });
    const rate = await db.playgroundRate.create({ data: { tenantId: A, name: "Tarifa import", minutes: 30, priceCents: 1000, extraMinuteCents: 40 } });
    await db.playgroundSession.create({ data: { tenantId: A, childId: used.id, rateId: rate.id, braceletCode: "ZZ", contractedMinutes: 30, basePriceCents: 1000, extraMinuteCents: 40, checkedInById: uA } });
    const before = await counts(A);
    await expect(undoFamilies(A, uA, id)).rejects.toThrow(/sesiones de ludoteca \(1\)/);
    expect(await counts(A)).toEqual(before);                                                                                // nada se borró (ni la «Niña Libre»)
    expect((await db.importBatch.findFirstOrThrow({ where: { id } })).status).toBe("APPLIED");
    await db.playgroundSession.deleteMany({ where: { tenantId: A, childId: used.id } }); await db.playgroundRate.deleteMany({ where: { id: rate.id } });
    // un consentimiento registrado después también lo impide
    const g = await db.guardian.findFirstOrThrow({ where: { tenantId: A, dni: "47000002" } });
    await db.consentEvent.create({ data: { tenantId: A, guardianId: g.id, granted: true, source: "FORM", evidence: "formulario firmado", recordedById: uA } });
    // y un apoderado vinculado después a otro menor
    const other = await db.child.create({ data: { tenantId: A, fullName: "Menor posterior" } });
    await db.childGuardian.create({ data: { tenantId: A, childId: other.id, guardianId: g.id, canPickup: false } });
    await expect(undoFamilies(A, uA, id)).rejects.toThrow(/consentimientos registrados \(1\).*apoderados vinculados a otros menores \(1\)|apoderados vinculados a otros menores \(1\).*consentimientos registrados \(1\)/);
    await db.childGuardian.deleteMany({ where: { tenantId: A, childId: other.id } }); await db.child.delete({ where: { id: other.id } });
    await db.consentEvent.deleteMany({ where: { tenantId: A, guardianId: g.id } });
    expect(await undoFamilies(A, uA, id)).toEqual({ guardians: 2, children: 2 });                                           // sin usos, ahora sí
  });

  it("una vista previa caducada (24 h) ya no se puede aplicar", async () => {
    const id = await previewFamilies(A, uA, "vieja.csv", csv("Vieja Uno,48000001,,,Niño Viejo,2020-02-02,"));
    await db.importBatch.update({ where: { id }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
    await expect(apply(A, id)).rejects.toThrow(/caducó/);
    const n = await counts(A);
    expect(await db.guardian.count({ where: { tenantId: A, dni: "48000001" } })).toBe(0); expect(n.c).toBeGreaterThan(0);
    await previewFamilies(A, uA, "nueva.csv", csv("Nueva,48000002,,,Niño Nuevo,2020-02-02,"));                              // crear una vista previa limpia las caducadas
    expect(await db.importBatch.count({ where: { id } })).toBe(0);
  });

  it("500 filas se importan y se deshacen en una transacción; el historial se lista por establecimiento", async () => {
    const rows = Array.from({ length: 500 }, (_, i) => `Padre Masivo ${i},${String(50_000_000 + i)},9${String(60_000_000 + i)},,Hijo Masivo ${i},${2018 + (i % 6)}-0${1 + (i % 9)}-1${i % 9},`);
    const before = await counts(A);
    const t0 = Date.now();
    const id = await previewFamilies(A, uA, "masivo.csv", csv(...rows));
    expect(await getPreview(A, id)).toMatchObject({ totalRows: 500, validRows: 500, errorRows: 0, newGuardians: 500, newChildren: 500 });
    await apply(A, id);
    expect(await counts(A)).toEqual({ g: before.g + 500, c: before.c + 500, l: before.l + 500 });
    expect(Date.now() - t0).toBeLessThan(60_000);
    await undoFamilies(A, uA, id);
    expect(await counts(A)).toEqual(before);
    expect((await listBatches(A)).length).toBeGreaterThan(3); expect(await listBatches(B)).toEqual([]);
  }, 240000);
});
