/**
 * Lector CSV mínimo y seguro (RFC 4180): comillas con comillas dobles escapadas, saltos de línea dentro de comillas, BOM de Excel y
 * delimitador coma, punto y coma o tabulación (detectado en la primera línea). Sin dependencias. Puro: no toca archivos ni red.
 */
export const MAX_IMPORT_BYTES = 1_000_000;
export const MAX_IMPORT_ROWS = 500;

export type CsvResult = { ok: true; rows: string[][]; delimiter: "," | ";" | "\t" } | { ok: false; error: string };

function detectDelimiter(text: string): "," | ";" | "\t" {
  let inQ = false; const n = { ",": 0, ";": 0, "\t": 0 };
  for (const ch of text) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && (ch === "\n" || ch === "\r")) break;
    else if (!inQ && ch in n) n[ch as keyof typeof n]++;
  }
  return n[";"] > n[","] && n[";"] >= n["\t"] ? ";" : n["\t"] > n[","] ? "\t" : ",";
}

export function parseCsv(input: string): CsvResult {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) return { ok: false, error: "El archivo está vacío" };
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [], cell = "", inQ = false, i = 0;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim() !== "")) rows.push(row); row = []; };
  while (i < text.length) {
    const ch = text[i]!;
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue; } inQ = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === "") { inQ = true; i++; continue; }
    if (ch === delimiter) { endCell(); i++; continue; }
    if (ch === "\r") { endRow(); i += text[i + 1] === "\n" ? 2 : 1; continue; }
    if (ch === "\n") { endRow(); i++; continue; }
    cell += ch; i++;
  }
  if (inQ) return { ok: false, error: "Hay unas comillas sin cerrar: revisa que cada texto entre comillas termine con comillas" };
  if (cell !== "" || row.length) endRow();
  if (rows.length < 2) return { ok: false, error: "El archivo debe tener una fila de títulos y al menos una fila de datos" };
  if (rows.length - 1 > MAX_IMPORT_ROWS) return { ok: false, error: `El archivo tiene ${rows.length - 1} filas: el máximo por importación es ${MAX_IMPORT_ROWS}. Divídelo en varios archivos.` };
  return { ok: true, rows, delimiter };
}
