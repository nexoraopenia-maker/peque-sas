/**
 * Datos del cliente en un pedido por QR (lógica pura, sin base de datos).
 * Regla de mínima fricción: SOLO el nombre (o un identificador corto: «Mesa 4», «Mateo») es obligatorio.
 * Teléfono y comentarios son opcionales; si el cliente escribe un teléfono, debe ser válido.
 */
export type QrCustomer = { customer: string; phone: string | null; notes: string };
export type QrCustomerResult = { ok: true; value: QrCustomer } | { ok: false; error: string };

const clean = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);

export function normalizeQrCustomer(i: { customerName: unknown; phone: unknown; notes: unknown }): QrCustomerResult {
  const customer = clean(i.customerName, 60);
  if (customer.length < 1) return { ok: false, error: "Escribe tu nombre (o el de tu mesa)" };
  const digits = String(i.phone ?? "").replace(/\D/g, "");
  if (digits.length > 0 && (digits.length < 7 || digits.length > 15)) return { ok: false, error: "El teléfono no es válido: corrígelo o déjalo vacío" };
  return { ok: true, value: { customer, phone: digits || null, notes: clean(i.notes, 150) } };
}

/** Nota interna del pedido: lo que ve el personal en la lista de pedidos QR por confirmar. */
export const qrOrderNote = (c: QrCustomer) => `Pedido por QR · ${c.customer}${c.phone ? ` · ${c.phone}` : ""}${c.notes ? ` · ${c.notes}` : ""}`.slice(0, 200);
