import { describe, expect, it } from "vitest";
import { DEFAULT_OVERAGE_RULE } from "@/lib/playground/overage";
import { MAX_TICKET_NOTE, PAPER_COLS, buildTerms, formatTicketTime, normalizeTicketNote, parseTerms, parseTicketCode, qrPayload, ticketCode, ticketLines, type TicketView } from "@/lib/playground/ticket-pure";
import { qrMatrix, qrSvgPath } from "@/lib/playground/qr";
import { renderTicketPdf } from "@/lib/playground/ticket-pdf";

const terms = buildTerms({ rateName: "Plan 60 min", contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 100, graceMinutes: 5, overage: DEFAULT_OVERAGE_RULE });
const view = (o: Partial<TicketView> = {}): TicketView => ({
  businessName: "Ludoteca Peques", number: 123, childName: "Mateo Pérez Quispe", guardianName: "Rosa Quispe", braceletCode: "12", checkInAt: new Date("2026-12-17T19:35:00Z"),
  contractedMinutes: 60, workerName: "Ana", terms, footerMessage: "¡Gracias por visitarnos!", showTerms: true, showQr: true, reprint: 0, ...o,
});

describe("código y condiciones", () => {
  it("el código tiene correlativo de 6 dígitos y se reconoce al buscarlo", () => {
    expect(ticketCode(123)).toBe("T-000123");
    expect(qrPayload(7)).toBe("T-000007");
    expect(parseTicketCode("T-000123")).toBe(123);
    expect(parseTicketCode(" t123 ")).toBe(123);
    expect(parseTicketCode("12")).toBeNull();
    expect(parseTicketCode("T-12a")).toBeNull();
  });
  it("las condiciones se congelan con el ticket y se pueden leer de vuelta", () => {
    expect(terms.conditions).toEqual(["Tolerancia: 5 min sin costo después del tiempo contratado.", "Tiempo adicional: S/ 1.00 por minuto (se cobra todo lo iniciado)."]);
    expect(parseTerms(JSON.stringify(terms))).toEqual(terms);
    expect(parseTerms("{")).toBeNull();
    expect(parseTerms('{"v":2}')).toBeNull();
  });
  it("la hora se muestra en hora de Lima", () => {
    expect(formatTicketTime(new Date("2026-12-17T19:35:00Z"))).toBe("17/12/2026 14:35");
  });
});

describe("distribución en papel de 58 y 80 mm", () => {
  for (const mm of [58, 80] as const) {
    it(`ninguna línea supera las ${PAPER_COLS[mm]} columnas (${mm} mm)`, () => {
      const lines = ticketLines(view({ childName: "Valentina Alejandra Fernández de la Cruz y Mendoza", businessName: "Ludoteca Los Pequeños Exploradores del Sur" }), PAPER_COLS[mm]);
      for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(PAPER_COLS[mm]);
    });
  }
  it("incluye lo pedido: nombre, número, niño y responsable, ingreso, salida programada, tiempo, tarifa, tolerancia, adicional, QR y mensaje", () => {
    const txt = ticketLines(view(), 42).map((l) => l.text).join("\n");
    for (const s of ["LUDOTECA PEQUES", "T-000123", "Mateo Pérez Quispe", "Rosa Quispe", "17/12/2026 14:35", "17/12/2026 15:35", "60 min", "Plan 60 min · S/ 20.00", "Tolerancia: 5 min", "S/ 1.00 por minuto", "¡Gracias por visitarnos!"]) expect(txt).toContain(s);
    expect(ticketLines(view(), 42).some((l) => l.gap)).toBe(true);
  });
  it("la salida programada refleja una ampliación y la reimpresión se rotula", () => {
    const txt = ticketLines(view({ contractedMinutes: 90, reprint: 2 }), 42).map((l) => l.text).join("\n");
    expect(txt).toContain("17/12/2026 16:05");
    expect(txt).toContain("REIMPRESIÓN #2");
  });
  it("se puede omitir QR y condiciones", () => {
    const l = ticketLines(view({ showQr: false, showTerms: false }), 42);
    expect(l.some((x) => x.gap)).toBe(false);
    expect(l.map((x) => x.text).join("\n")).not.toContain("CONDICIONES");
  });
});

describe("QR y PDF", () => {
  it("el QR es una matriz cuadrada y determinista, y su trazado SVG cubre todos los módulos oscuros", () => {
    const m = qrMatrix("T-000123");
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((r) => r.length === m.length)).toBe(true);
    expect(qrMatrix("T-000123")).toEqual(m);
    expect(qrMatrix("T-000124")).not.toEqual(m);
    const path = qrSvgPath(m);
    const dark = m.flat().filter(Boolean).length;
    const covered = [...path.matchAll(/h(\d+)v1/g)].reduce((n, x) => n + Number(x[1]), 0);
    expect(covered).toBe(dark);
  });
  it("el PDF es válido, tiene el ancho del papel y contiene el código y el QR en vectores", () => {
    for (const [mm, pt] of [[58, 164.4], [80, 226.8]] as const) {
      const pdf = renderTicketPdf({ title: "Ticket T-000123", lines: ticketLines(view(), PAPER_COLS[mm]), paperMm: mm, qr: qrMatrix("T-000123") }).toString("latin1");
      expect(pdf.startsWith("%PDF-1.4")).toBe(true);
      expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
      expect(pdf).toContain(`/MediaBox [0 0 ${pt} `);
      expect(pdf).toContain("(T-000123)");
      expect(pdf).toContain(" re f");
      expect(pdf).toMatch(/startxref\n\d+\n%%EOF/);
    }
  });
  it("sin QR el PDF no dibuja rectángulos", () => {
    const pdf = renderTicketPdf({ title: "t", lines: ticketLines(view({ showQr: false }), 42), paperMm: 80, qr: null }).toString("latin1");
    expect(pdf).not.toContain(" re f");
  });
});

describe("V2-16: tolerancia visible y nota por ticket", () => {
  it("el ticket muestra SIEMPRE la tolerancia, aunque se oculten las condiciones, y la hora prevista de salida", () => {
    const txt = ticketLines(view({ showTerms: false }), 42).map((l) => l.text).join("\n");
    expect(txt).toContain("Toler.:  5 min sin costo");
    expect(txt).toMatch(/Salida:\s+17\/12\/2026 15:35/);                       // ingreso 14:35 (Lima) + 60 min
    expect(txt).toMatch(/Ingreso:\s+17\/12\/2026 14:35/);
    expect(txt).not.toContain("CONDICIONES");
    const sin = ticketLines(view({ terms: buildTerms({ rateName: "x", contractedMinutes: 60, basePriceCents: 2000, extraMinuteCents: 100, graceMinutes: 0, overage: DEFAULT_OVERAGE_RULE }) }), 42).map((l) => l.text).join("\n");
    expect(sin).toContain("sin tolerancia");
  });
  it("la nota del ticket: se normaliza, tiene tope y vacía vuelve a la nota por defecto", () => {
    expect(normalizeTicketNote("  Cuidado   con el   piso  ")).toEqual({ ok: true, note: "Cuidado con el piso" });
    expect(normalizeTicketNote("")).toEqual({ ok: true, note: null });
    expect(normalizeTicketNote("   ")).toEqual({ ok: true, note: null });
    expect(normalizeTicketNote(null)).toEqual({ ok: true, note: null });
    expect(normalizeTicketNote("x".repeat(MAX_TICKET_NOTE))).toMatchObject({ ok: true });
    expect(normalizeTicketNote("x".repeat(MAX_TICKET_NOTE + 1))).toMatchObject({ ok: false });
    expect(normalizeTicketNote("a\u0000b\u0007c")).toEqual({ ok: true, note: "a b c" });          // sin caracteres de control
  });
  it("la nota propia se imprime al pie sin alterar las condiciones congeladas", () => {
    const txt = ticketLines(view({ footerMessage: "Traer calcetines antideslizantes" }), 42).map((l) => l.text).join("\n");
    expect(txt).toContain("Traer calcetines");
    expect(txt).toContain("Tolerancia: 5 min sin costo");
  });
});
