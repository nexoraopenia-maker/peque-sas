import "server-only";
import * as XLSX from "xlsx";
import { parseCsv } from "@/lib/import/csv";
import { MAX_ROWS } from "./import-pure";

/**
 * Lee la hoja de la carta (.xlsx, .xls o .csv) a una tabla de textos. El tipo se decide por los BYTES (no por la extensión ni por lo que
 * declara el navegador). Solo valores: sin fórmulas, sin macros, sin HTML. Primera hoja con datos; como mucho MAX_ROWS + 100 filas.
 */
export const MAX_SHEET_BYTES = 900 * 1024;      // las Server Actions aceptan hasta 1 MB por petición
export type Table = { ok: true; rows: string[][]; sheet: string | null; format: "xlsx" | "xls" | "csv" } | { ok: false; error: string };

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isOle = (b: Uint8Array) => b.length > 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((x, i) => b[i] === x);
const looksBinary = (b: Uint8Array) => { const n = Math.min(b.length, 4096); let bad = 0; for (let i = 0; i < n; i++) { const c = b[i]!; if (c === 0 || (c < 9)) bad++; } return bad > 0; };

function decodeText(b: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); }
  catch { return new TextDecoder("windows-1252").decode(b); }      // CSV guardado por Excel en Windows («CSV» sin UTF-8)
}

const trimTable = (rows: string[][]) => rows.map((r) => r.map((c) => String(c ?? "").trim())).filter((r) => r.some((c) => c !== ""));

export function readSheet(bytes: Uint8Array, fileName: string): Table {
  if (bytes.length === 0) return { ok: false, error: "El archivo está vacío" };
  if (bytes.length > MAX_SHEET_BYTES) return { ok: false, error: "El archivo supera 900 KB: guarda solo la hoja de la carta o divídelo en varios archivos" };
  const zip = isZip(bytes), ole = isOle(bytes);
  if (zip || ole) {
    let wb: XLSX.WorkBook;
    try { wb = XLSX.read(bytes, { type: "array", sheetRows: MAX_ROWS + 101, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false, dense: true, WTF: false }); }
    catch { return { ok: false, error: zip ? "No se pudo leer el Excel (.xlsx). Ábrelo y vuelve a guardarlo, o expórtalo como CSV." : "No se pudo leer el Excel antiguo (.xls). Ábrelo y guárdalo como .xlsx o CSV." }; }
    if (!wb.SheetNames.length) return { ok: false, error: "El Excel no tiene hojas" };
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      if (!ws) continue;
      const rows = trimTable(XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: false }));
      if (rows.length === 0) continue;
      if (rows.length > MAX_ROWS + 100) return { ok: false, error: `La hoja «${name}» tiene demasiadas filas: el máximo es ${MAX_ROWS} productos por importación` };
      return { ok: true, rows, sheet: name, format: zip ? "xlsx" : "xls" };
    }
    return { ok: false, error: "El Excel no tiene datos en ninguna hoja" };
  }
  if (/\.(xlsx|xls)$/i.test(fileName) && looksBinary(bytes)) return { ok: false, error: "El archivo no es un Excel válido" };
  if (looksBinary(bytes)) return { ok: false, error: "Formato no admitido: sube un Excel (.xlsx o .xls) o un CSV" };
  const text = decodeText(bytes);
  // Algunos sistemas exportan «.xls» que en realidad es una tabla HTML o XML de Excel 2003: SheetJS los entiende como texto
  if (/^\s*(<\?xml|<html|<table|<!doctype html)/i.test(text)) {
    try {
      const wb = XLSX.read(text, { type: "string", sheetRows: MAX_ROWS + 101, cellFormula: false, cellHTML: false, dense: true });
      const ws = wb.Sheets[wb.SheetNames[0] ?? ""];
      const rows = ws ? trimTable(XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: false })) : [];
      if (rows.length) return { ok: true, rows: rows.slice(0, MAX_ROWS + 101), sheet: wb.SheetNames[0] ?? null, format: "xls" };
    } catch { /* cae al mensaje de abajo */ }
    return { ok: false, error: "No se pudo leer el archivo: guárdalo como .xlsx o CSV" };
  }
  const csv = parseCsv(text);
  if (!csv.ok) return { ok: false, error: csv.error };
  return { ok: true, rows: trimTable(csv.rows), sheet: null, format: "csv" };
}

/** Plantilla de ejemplo (.xlsx o .csv) con las columnas que se reconocen solas. */
export const TEMPLATE_ROWS: (string | number)[][] = [
  ["Nombre", "Categoría", "Precio", "Descripción", "Disponible"],
  ["Hamburguesa clásica", "Hamburguesas", 18, "Carne de res, lechuga, tomate y queso", "Sí"],
  ["Salchipapa", "Piqueos", 12.5, "", "Sí"],
  ["Chicha morada (vaso)", "Bebidas", 5, "Vaso de 12 oz", "Sí"],
  ["Limonada frozen", "Bebidas", 8, "", "No"],
  ["Helado de lúcuma (2 bolas)", "Helados", 7.5, "En vaso o cono", "Sí"],
];
export function templateXlsx(): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet(TEMPLATE_ROWS);
  ws["!cols"] = [{ wch: 30 }, { wch: 16 }, { wch: 10 }, { wch: 40 }, { wch: 12 }];
  for (let r = 1; r < TEMPLATE_ROWS.length; r++) { const c = ws[XLSX.utils.encode_cell({ r, c: 2 })]; if (c) c.z = "0.00"; }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Carta");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
export const templateCsv = () => "﻿" + TEMPLATE_ROWS.map((r) => r.map((c) => { const s = typeof c === "number" ? c.toFixed(2) : c; return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\r\n") + "\r\n";
