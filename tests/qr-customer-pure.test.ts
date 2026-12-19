import { describe, expect, it } from "vitest";
import { normalizeQrCustomer, qrOrderNote } from "@/lib/menu/qr-customer-pure";

describe("pedido por QR: datos del cliente con mínima fricción", () => {
  it("solo el nombre es obligatorio (sirve un identificador corto de mesa o niño)", () => {
    expect(normalizeQrCustomer({ customerName: "", phone: "", notes: "" })).toEqual({ ok: false, error: expect.stringMatching(/tu nombre/) });
    expect(normalizeQrCustomer({ customerName: "   ", phone: undefined, notes: null })).toMatchObject({ ok: false });
    expect(normalizeQrCustomer({ customerName: "4", phone: "", notes: "" })).toEqual({ ok: true, value: { customer: "4", phone: null, notes: "" } });
    expect(normalizeQrCustomer({ customerName: "  Mesa   4 ", phone: undefined, notes: undefined })).toEqual({ ok: true, value: { customer: "Mesa 4", phone: null, notes: "" } });
  });

  it("el teléfono es opcional, pero si se escribe debe ser válido; se guarda solo en dígitos", () => {
    expect(normalizeQrCustomer({ customerName: "Ana", phone: "12", notes: "" })).toEqual({ ok: false, error: expect.stringMatching(/teléfono no es válido/) });
    expect(normalizeQrCustomer({ customerName: "Ana", phone: "1234567890123456", notes: "" })).toMatchObject({ ok: false });
    expect(normalizeQrCustomer({ customerName: "Ana", phone: "+51 987 654 321", notes: "" })).toMatchObject({ ok: true, value: { phone: "51987654321" } });
    expect(normalizeQrCustomer({ customerName: "Ana", phone: " - ", notes: "" })).toMatchObject({ ok: true, value: { phone: null } });   // sin dígitos = vacío
  });

  it("recorta nombre y comentarios a su largo máximo", () => {
    const r = normalizeQrCustomer({ customerName: "x".repeat(99), phone: "", notes: "y".repeat(300) });
    expect(r.ok && r.value.customer.length).toBe(60); expect(r.ok && r.value.notes.length).toBe(150);
  });

  it("la nota interna omite lo que el cliente no dio", () => {
    expect(qrOrderNote({ customer: "Mateo", phone: null, notes: "" })).toBe("Pedido por QR · Mateo");
    expect(qrOrderNote({ customer: "Mateo", phone: "987654321", notes: "sin hielo" })).toBe("Pedido por QR · Mateo · 987654321 · sin hielo");
    expect(qrOrderNote({ customer: "x".repeat(60), phone: "1".repeat(15), notes: "y".repeat(150) }).length).toBe(200);
  });
});
