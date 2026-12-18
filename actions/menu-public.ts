"use server";
import { BillingError } from "@/lib/billing/service";
import { placeQrOrder, type QrItem } from "@/lib/menu/service";

/** Acción PÚBLICA (sin sesión): el cliente envía su pedido desde la carta. El servidor valida y calcula todo; del navegador solo recibe ids y cantidades. */
export async function placeQrOrderAction(payload: { slug: string; items: QrItem[]; tableId?: string | null; customerName: string; phone: string; notes: string; key: string; website?: string }): Promise<{ ok: true; number: number; totalCents: number } | { ok: false; error: string }> {
  try {
    const r = await placeQrOrder({ slug: String(payload.slug ?? ""), items: payload.items, tableId: payload.tableId ?? null, customerName: payload.customerName, phone: payload.phone, notes: payload.notes, idempotencyKey: String(payload.key ?? ""), honeypot: payload.website });
    return { ok: true, number: r.number, totalCents: r.totalCents };
  } catch (e) {
    if (e instanceof BillingError) return { ok: false, error: e.message };
    return { ok: false, error: "No se pudo registrar el pedido. Inténtalo de nuevo o pide en caja." };
  }
}
