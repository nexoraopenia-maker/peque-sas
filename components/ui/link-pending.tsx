"use client";
import { useLinkStatus } from "next/link";

/** Indicador de «navegando» dentro de un <Link>. Sustituye a loading.tsx, que haría que forbidden()/notFound() respondieran 200 (ver tests/ui-components.test.ts). */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className={pending ? "ml-auto size-3 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" : "hidden"} />;
}
