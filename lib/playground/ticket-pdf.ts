import { winAnsi } from "@/lib/reports/pdf";
import { PAPER_COLS, type PaperMm, type TicketLine } from "./ticket-pure";

// PDF de ticket térmico (sin dependencias): página angosta de 58 u 80 mm y alto ajustado al contenido; texto Courier y QR en vectores.
const PT_PER_MM = 72 / 25.4, SIZE = 8, LEAD = 10.5, CHAR = SIZE * 0.6, MARGIN = 6;

export function renderTicketPdf(i: { title: string; lines: TicketLine[]; paperMm: PaperMm; qr: boolean[][] | null }): Buffer {
  const cols = PAPER_COLS[i.paperMm];
  const W = Math.round(i.paperMm * PT_PER_MM * 10) / 10;
  const qrSide = Math.min(W - 2 * MARGIN, 110);
  const gaps = i.lines.filter((l) => l.gap).length;
  const H = Math.ceil(MARGIN * 2 + i.lines.length * LEAD + (i.qr ? gaps * (qrSide + 4) : 0) + 4);
  let y = H - MARGIN - SIZE;
  const ops: Buffer[] = [];
  const b = (s: string) => Buffer.from(s, "latin1");
  for (const l of i.lines) {
    if (l.gap) {
      if (i.qr) {
        const n = i.qr.length, cell = qrSide / (n + 0) , x0 = (W - qrSide) / 2, top = y + SIZE - 1;
        ops.push(b("0 g\n"));
        i.qr.forEach((row, r) => { let c = 0; while (c < n) { if (!row[c]) { c++; continue; } let e = c; while (e < n && row[e]) e++; ops.push(b(`${(x0 + c * cell).toFixed(2)} ${(top - (r + 1) * cell).toFixed(2)} ${((e - c) * cell).toFixed(2)} ${cell.toFixed(2)} re f\n`)); c = e; } });
        y -= qrSide + 4;
      }
      continue;
    }
    const w = l.text.length * CHAR;
    const x = l.center ? Math.max(MARGIN, (W - w) / 2) : MARGIN;
    ops.push(b(`BT /${l.bold ? "F2" : "F1"} ${SIZE} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (`), Buffer.from(winAnsi(l.text)), b(") Tj ET\n"));
    y -= LEAD;
  }
  void cols;
  const content = Buffer.concat(ops);
  const objs: Buffer[] = [];
  const add = (x: Buffer | string) => { objs.push(Buffer.isBuffer(x) ? x : Buffer.from(x, "latin1")); return objs.length; };
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("<< /Type /Pages /Kids [5 0 R] /Count 1 >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>");
  add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`);
  add(Buffer.concat([b(`<< /Length ${content.length} >>\nstream\n`), content, b("\nendstream")]));
  const info = add(`<< /Title (${Buffer.from(winAnsi(i.title)).toString("latin1")}) /Producer (PequesSaaS) >>`);
  const chunks: Buffer[] = [b("%PDF-1.4\n")];
  const offsets: number[] = []; let pos = chunks[0]!.length;
  objs.forEach((o, k) => { offsets.push(pos); const piece = Buffer.concat([b(`${k + 1} 0 obj\n`), o, b("\nendobj\n")]); chunks.push(piece); pos += piece.length; });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  chunks.push(b(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
  return Buffer.concat(chunks);
}
