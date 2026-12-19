import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readSheet, templateCsv, templateXlsx, TEMPLATE_ROWS } from "@/lib/menu/import-file";
import { buildDrafts, checkRows, guessMapping } from "@/lib/menu/import-pure";

const book = (rows: unknown[][], type: "xlsx" | "biff8") => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Carta"); return new Uint8Array(XLSX.write(wb, { type: "array", bookType: type }) as ArrayBuffer); };
const enc = (s: string) => new TextEncoder().encode(s);

describe("readSheet", () => {
  it("lee .xlsx (números de Excel incluidos)", () => {
    const r = readSheet(book([["Producto", "Precio"], ["Salchipapa", 12.5], ["Hamburguesa", 18]], "xlsx"), "carta.xlsx");
    expect(r).toMatchObject({ ok: true, format: "xlsx", sheet: "Carta", rows: [["Producto", "Precio"], ["Salchipapa", "12.5"], ["Hamburguesa", "18"]] });
  });
  it("lee .xls antiguo (BIFF8)", () => {
    const r = readSheet(book([["Nombre", "Precio"], ["Café pasado", 6]], "biff8"), "carta.xls");
    expect(r).toMatchObject({ ok: true, format: "xls", rows: [["Nombre", "Precio"], ["Café pasado", "6"]] });
  });
  it("lee CSV con punto y coma, BOM y tildes; y CSV en Windows-1252", () => {
    expect(readSheet(enc("﻿Nombre;Precio\r\nAjí de gallina;\"20,50\"\r\n"), "c.csv")).toMatchObject({ ok: true, format: "csv", rows: [["Nombre", "Precio"], ["Ají de gallina", "20,50"]] });
    const latin1 = new Uint8Array([...enc("Nombre,Precio\nCaf"), 0xe9, ...enc(",5\n")]);
    expect(readSheet(latin1, "c.csv")).toMatchObject({ ok: true, rows: [["Nombre", "Precio"], ["Café", "5"]] });
  });
  it("lee un «.xls» que en realidad es una tabla HTML", () => {
    const r = readSheet(enc("<html><body><table><tr><td>Nombre</td><td>Precio</td></tr><tr><td>Flan</td><td>8</td></tr></table></body></html>"), "export.xls");
    expect(r).toMatchObject({ ok: true, rows: [["Nombre", "Precio"], ["Flan", "8"]] });
  });
  it("rechaza vacío, binario desconocido, Excel corrupto y archivos grandes", () => {
    expect(readSheet(new Uint8Array(), "a.csv")).toEqual({ ok: false, error: "El archivo está vacío" });
    expect(readSheet(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]), "foto.csv").ok).toBe(false);
    expect(readSheet(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]), "a.xlsx")).toMatchObject({ ok: false, error: expect.stringMatching(/No se pudo leer el Excel/) });
    expect(readSheet(new Uint8Array(950 * 1024).fill(65), "a.csv")).toMatchObject({ ok: false, error: expect.stringMatching(/900 KB/) });
  });
  it("no evalúa fórmulas: usa el valor guardado", () => {
    const ws = XLSX.utils.aoa_to_sheet([["Nombre", "Precio"], ["Combo", 0]]);
    ws.B2 = { t: "n", v: 15, f: "10+5" };
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "H");
    const r = readSheet(new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer), "f.xlsx");
    expect(r).toMatchObject({ ok: true, rows: [["Nombre", "Precio"], ["Combo", "15"]] });
  });
});

describe("plantilla", () => {
  it("la plantilla Excel y la CSV se leen solas y sin errores", () => {
    for (const [bytes, name] of [[templateXlsx(), "p.xlsx"], [enc(templateCsv()), "p.csv"]] as const) {
      const r = readSheet(bytes, name);
      expect(r.ok).toBe(true); if (!r.ok) return;
      const g = guessMapping(r.rows);
      expect(g.mapping).toEqual({ name: 0, category: 1, price: 2, description: 3, available: 4 });
      const d = buildDrafts(r.rows, g.mapping, g.hasHeader);
      expect(d).toHaveLength(TEMPLATE_ROWS.length - 1);
      expect(checkRows(d, new Map()).every((c) => c.errors.length === 0)).toBe(true);
      expect(d.find((x) => x.name === "Limonada frozen")?.available).toBe(false);
      expect(d.find((x) => x.name === "Salchipapa")?.price).toBe("12.50");
    }
  });
});
