"use client";
import { useSearchParams } from "next/navigation";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** Campo «Código de cupón». Si la página llega con `?cupon=CODIGO` («Cupón 5D» asociado desde la toma de pedido, V2-17) aparece ya escrito. */
export function CouponInput() {
  const pre = (useSearchParams().get("cupon") ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 30);
  return <Field label="Código de cupón"><Input name="coupon" maxLength={32} className="w-32" autoComplete="off" defaultValue={pre} /></Field>;
}
