import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { readFileSync, readdirSync } from "node:fs";
import { MAX_IMPORT_ROWS, parseCsv } from "@/lib/import/csv";
import { TEMPLATE_CSV, mapHeaders, parseDate, planImport, validateRow, type Existing, type ImportRow } from "@/lib/import/families";
import { CHILD_DEPENDENTS, CHILD_FK_TABLES, GUARDIAN_DEPENDENTS, GUARDIAN_FK_TABLES } from "@/lib/import/dependents";

const TODAY = "2026-12-14";
const ok = (r: ReturnType<typeof parseCsv>) => { if (!r.ok) throw new Error(r.error); return r; };

describe("lector CSV", () => {
  it("lee comillas, comillas dobles escapadas, saltos de línea dentro de comillas, BOM y CRLF", () => {
    const r = ok(parseCsv('﻿a,b,c\r\n"Pérez, María","dijo ""hola""","línea 1\nlínea 2"\r\nx,y,z\r\n'));
    expect(r.rows).toEqual([["a", "b", "c"], ["Pérez, María", 'dijo "hola"', "línea 1\nlínea 2"], ["x", "y", "z"]]);
  });
  it("detecta punto y coma (Excel en español) y tabulación, y salta filas vacías", () => {
    expect(ok(parseCsv("a;b\n1;2\n\n;;\n3;4")).rows).toEqual([["a", "b"], ["1", "2"], ["3", "4"]]);
    expect(ok(parseCsv("a\tb\n1\t2")).delimiter).toBe("\t");
    expect(ok(parseCsv('a,b\n"x;y",2')).delimiter).toBe(",");                         // el «;» dentro de comillas no cuenta
  });
  it("rechaza archivos vacíos, sin datos, con comillas sin cerrar o con demasiadas filas", () => {
    expect(parseCsv("   ")).toMatchObject({ ok: false }); expect(parseCsv("solo,titulos")).toMatchObject({ ok: false, error: expect.stringMatching(/al menos una fila de datos/) });
    expect(parseCsv('a,b\n"abierta,2')).toMatchObject({ ok: false, error: expect.stringMatching(/comillas sin cerrar/) });
    expect(parseCsv("a\n" + Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `v${i}`).join("\n"))).toMatchObject({ ok: false, error: expect.stringContaining(`máximo por importación es ${MAX_IMPORT_ROWS}`) });
    expect(parseCsv("a\n" + Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => `v${i}`).join("\n")).ok).toBe(true);
  });
});

describe("títulos de columnas y fechas", () => {
  it("reconoce alias en español e inglés sin tildes ni mayúsculas ni guiones y avisa de las obligatorias", () => {
    const m = mapHeaders(["Nombre del Apoderado", "DNI", "Celular", "E-mail", "Niño", "Fecha_de_Nacimiento", "Alergias", "Observaciones médicas", "Parentesco", "Columna rara"]);
    expect(m).toMatchObject({ ok: true, index: { guardianName: 0, guardianDni: 1, guardianPhone: 2, guardianEmail: 3, childName: 4, childBirthDate: 5, allergies: 6, medicalAlerts: 7, relationship: 8 }, ignored: ["Columna rara"] });
    expect(mapHeaders(["apoderado", "dni"])).toMatchObject({ ok: false, error: expect.stringContaining("«menor»") });
    expect(mapHeaders(["x", "y"])).toMatchObject({ ok: false, error: expect.stringMatching(/«apoderado» y «menor»/) });
  });
  it("acepta AAAA-MM-DD y DD/MM/AAAA y rechaza fechas que no existen", () => {
    expect(parseDate("2021-03-15")).toBe("2021-03-15"); expect(parseDate("15/03/2021")).toBe("2021-03-15"); expect(parseDate("5-3-2021")).toBe("2021-03-05"); expect(parseDate("1.2.2020")).toBe("2020-02-01");
    for (const bad of ["31/02/2021", "2021-13-01", "hoy", "15/03/21", "2021/03/15", ""]) expect(parseDate(bad), bad).toBeNull();
  });
});

describe("validación de filas", () => {
  const idx = { guardianName: 0, guardianDni: 1, guardianPhone: 2, guardianEmail: 3, childName: 4, childBirthDate: 5, allergies: 6, medicalAlerts: 7, relationship: 8 } as const;
  const v = (cells: string[]) => validateRow(2, cells, idx, TODAY);
  it("normaliza una fila correcta (DNI, teléfono con +51, correo en minúsculas, fecha) y limpia espacios y caracteres de control", () => {
    expect(v(["  María   Pérez ", "40.111.222", "+51 987 654 321", "MARIA@Example.COM", "Luis\tPérez", "15/03/2021", "Maní", "", "Madre"])).toEqual({ ok: true, row: {
      line: 2, guardianName: "María Pérez", guardianDni: "40111222", guardianPhone: "987654321", guardianEmail: "maria@example.com", childName: "Luis Pérez", childBirthDate: "2021-03-15", allergies: "Maní", medicalAlerts: null, relationship: "Madre" } });
  });
  it("solo exige apoderado y menor; lo demás es opcional", () => {
    expect(v(["Ana", "", "", "", "Beto", "", "", "", ""])).toMatchObject({ ok: true });
    expect(v(["", "", "", "", "Beto", "", "", "", ""])).toMatchObject({ ok: false, errors: [expect.stringContaining("apoderado")] });
    expect(v(["Ana", "", "", "", "", "", "", "", ""])).toMatchObject({ ok: false, errors: [expect.stringContaining("menor")] });
  });
  it("rechaza DNI, teléfono, correo y fechas inválidos, y reúne TODOS los errores de la fila", () => {
    const r = v(["Ana", "1234", "12", "no-es-correo", "Beto", "31/02/2021", "x".repeat(501), "", "p".repeat(41)]);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.errors).toHaveLength(6); expect(r.errors.join(" | ")).toMatch(/dni.*telefono.*correo.*fecha_nacimiento.*alergias.*parentesco/); }
    expect(v(["Ana", "ABC123456", "", "", "Beto", "", "", "", ""])).toMatchObject({ ok: true, row: { guardianDni: "ABC123456" } });          // carné de extranjería (9–12 letras/números)
    expect(v(["Ana", "123456789", "", "", "Beto", "", "", "", ""])).toMatchObject({ ok: true });                                              // 9 dígitos: carné numérico
    expect(v(["Ana", "", "", "", "Beto", "2027-01-01", "", "", ""])).toMatchObject({ ok: false, errors: [expect.stringContaining("futura")] });
    expect(v(["Ana", "", "", "", "Beto", "1990-01-01", "", "", ""])).toMatchObject({ ok: false, errors: [expect.stringContaining("más de 25 años")] });
  });
});

describe("plan de importación", () => {
  const none: Existing = { guardiansByDni: new Map(), guardiansByPhone: new Map(), childrenByGuardian: new Map() };
  const row = (o: Partial<ImportRow> & { line: number }): ImportRow => ({ guardianName: "Madre", guardianDni: null, guardianPhone: null, guardianEmail: null, childName: "Niño", childBirthDate: null, allergies: null, medicalAlerts: null, relationship: null, ...o });
  it("la plantilla de ejemplo se lee, valida y planifica sin errores: 2 apoderados, 2 menores (Luis con padre y madre) y 3 vínculos", () => {
    const csv = ok(parseCsv(TEMPLATE_CSV)); const m = mapHeaders(csv.rows[0]!); if (!m.ok) throw new Error(m.error);
    const rows = csv.rows.slice(1).map((c, i) => { const r = validateRow(i + 2, c, m.index, TODAY); if (!r.ok) throw new Error(r.errors.join()); return r.row; });
    const p = planImport(rows, none);
    expect(p).toMatchObject({ newGuardians: 2, newChildren: 2, linkedGuardians: 0, skipped: [] }); expect(p.links).toHaveLength(3);
  });
  it("el mismo apoderado en varias filas (por DNI, por teléfono o por nombre) es UNO y trae varios hijos; filas repetidas se omiten", () => {
    const p = planImport([row({ line: 2, guardianDni: "40111222", childName: "Luis" }), row({ line: 3, guardianDni: "40111222", childName: "Ana" }), row({ line: 4, guardianDni: "40111222", childName: "luis" }),
      row({ line: 5, guardianName: "Rosa", guardianPhone: "987654321", childName: "Beto" }), row({ line: 6, guardianName: "Rosa", guardianPhone: "987654321", childName: "Caro" }),
      row({ line: 7, guardianName: "Tía Pepa", childName: "Dani" }), row({ line: 8, guardianName: "TIA pepa", childName: "Eli" })], none);
    expect(p.newGuardians).toBe(3); expect(p.newChildren).toBe(6); expect(p.skipped).toEqual([{ line: 4, reason: "fila repetida (mismo menor y mismo apoderado)" }]);
  });
  it("un apoderado que ya existe se REUTILIZA (no se duplica) y un menor que ya tiene con ese apoderado se omite", () => {
    const ex: Existing = { guardiansByDni: new Map([["40111222", "g-1"]]), guardiansByPhone: new Map([["955123456", "g-2"]]), childrenByGuardian: new Map([["g-1", [{ name: "luis perez", birth: "2021-03-15" }]]]) };
    const p = planImport([row({ line: 2, guardianDni: "40111222", childName: "Luis Pérez", childBirthDate: "2021-03-15" }), row({ line: 3, guardianDni: "40111222", childName: "Ana Pérez" }), row({ line: 4, guardianName: "Otro nombre", guardianPhone: "955123456", childName: "Beto" })], ex);
    expect(p.skipped).toEqual([{ line: 2, reason: "ese menor ya está registrado con ese apoderado" }]);
    expect(p).toMatchObject({ newGuardians: 0, linkedGuardians: 2, newChildren: 2 });
    expect(p.guardians.map((g) => g.existingId).sort()).toEqual(["g-1", "g-2"]);
    expect(planImport([row({ line: 2, guardianDni: "40111222", childName: "Luis Pérez", childBirthDate: "2022-01-01" })], ex).skipped).toHaveLength(0);       // otra fecha de nacimiento: es otro menor
  });
  it("un menor con fecha de nacimiento en dos filas (padre y madre) es UN menor con dos apoderados; sin fecha no se unifican apoderados distintos", () => {
    const withDate = planImport([row({ line: 2, guardianName: "Mamá", guardianDni: "40111222", childName: "Luis", childBirthDate: "2021-03-15" }), row({ line: 3, guardianName: "Papá", guardianPhone: "955123456", childName: "Luis", childBirthDate: "2021-03-15" })], none);
    expect(withDate).toMatchObject({ newChildren: 1, newGuardians: 2 }); expect(withDate.links).toHaveLength(2);
    const noDate = planImport([row({ line: 2, guardianName: "Mamá", guardianDni: "40111222", childName: "Luis" }), row({ line: 3, guardianName: "Papá", guardianPhone: "955123456", childName: "Luis" })], none);
    expect(noDate.newChildren).toBe(2);
  });
});

describe("«deshacer»: las listas de dependencias coinciden con las claves foráneas REALES del esquema", () => {
  async function refs() {
    const c = createClient({ url: ":memory:" });
    for (const d of readdirSync("prisma/migrations", { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name).sort())
      await c.batch(readFileSync(`prisma/migrations/${d}/migration.sql`, "utf8").split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !/^(--[^\n]*\n?)*$/.test(x)).map((x) => ({ sql: x })), "write");
    const tables = (await c.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)).rows.map((r) => String(r.name));
    const out = new Map<string, Set<string>>();
    for (const t of tables) for (const f of (await c.execute(`PRAGMA foreign_key_list("${t}")`)).rows) { const p = String(f.table); if (p === t) continue; if (!out.has(p)) out.set(p, new Set()); out.get(p)!.add(t); }
    return out;
  }
  it("toda tabla con clave foránea hacia Child o Guardian está contemplada (si añades una, esta prueba falla hasta que la incluyas)", async () => {
    const r = await refs();
    const child = [...(r.get("Child") ?? [])].filter((t) => t !== "ChildGuardian").sort(), guardian = [...(r.get("Guardian") ?? [])].filter((t) => t !== "ChildGuardian").sort();
    expect(child, "Tablas que apuntan a Child y «deshacer» no revisa").toEqual([...CHILD_FK_TABLES].sort());
    expect(guardian, "Tablas que apuntan a Guardian y «deshacer» no revisa").toEqual([...GUARDIAN_FK_TABLES].sort());
    const camel = (t: string) => t[0]!.toLowerCase() + t.slice(1);
    for (const t of CHILD_FK_TABLES) expect(CHILD_DEPENDENTS.map((d) => d.delegate), t).toContain(camel(t));
    for (const t of GUARDIAN_FK_TABLES) expect(GUARDIAN_DEPENDENTS.map((d) => d.delegate), t).toContain(camel(t));
  });
  it("la migración 0024 es aditiva: solo tablas nuevas y ninguna columna en Guardian ni Child", () => {
    const sql = readFileSync("prisma/migrations/0024_import_batches/migration.sql", "utf8");
    expect(sql).not.toMatch(/ALTER TABLE|DROP TABLE/i); expect(sql.match(/CREATE TABLE "(\w+)"/g)).toEqual(['CREATE TABLE "ImportBatch"', 'CREATE TABLE "ImportBatchItem"']);
  });
});
