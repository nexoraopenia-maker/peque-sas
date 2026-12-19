/**
 * «Cupón 5D» (V2-17): vista previa de un cupón para asociarlo a un pedido o a una cuenta abierta SIN rehacer la orden. Es solo lectura: no consume usos.
 * El descuento real lo aplica el servidor al cobrar (`preparePromos`), con el límite de usos atómico y la familia identificada; aquí solo se avisa.
 */
import { evaluateCoupon, type CouponLike } from "@/lib/marketing/pure";

export type CouponPreview =
  | { ok: true; code: string; summary: string; discountCents: number | null; warnings: string[] }
  | { ok: false; error: string };

const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
export const couponSummary = (c: Pick<CouponLike, "type" | "value">) => (c.type === "PERCENTAGE" ? `${c.value}% de descuento` : `${soles(c.value)} de descuento`);

/** Bloquea solo lo que no cambiará al cobrar (desactivado, fuera de fecha, sin usos). La compra mínima y el apoderado quedan como aviso. */
export function previewCoupon(c: CouponLike | null, subtotalCents: number, now: Date): CouponPreview {
  if (!c) return { ok: false, error: "Cupón no válido" };
  const hard = evaluateCoupon(c, { subtotalCents: Math.max(subtotalCents, c.minPurchaseCents, 1), now, guardianUses: 0, hasGuardian: true });
  if (!hard.ok && !/descuento en esta compra/.test(hard.reason)) return { ok: false, error: hard.reason };
  const warnings: string[] = [];
  if (subtotalCents > 0 && subtotalCents < c.minPurchaseCents) warnings.push(`Pide una compra mínima de ${soles(c.minPurchaseCents)}: se valida con el total al cobrar`);
  if (c.maxUsesPerGuardian !== null) warnings.push("Al cobrar se pedirá el DNI o teléfono del apoderado");
  const est = subtotalCents > 0 ? evaluateCoupon(c, { subtotalCents, now, guardianUses: 0, hasGuardian: true }) : null;
  return { ok: true, code: c.code, summary: couponSummary(c), discountCents: est && est.ok ? est.discountCents : null, warnings };
}
