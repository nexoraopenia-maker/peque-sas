"use client";
import { Button } from "@/components/ui/button";

/** Abre el cuadro de impresión del navegador (la hoja oculta el menú al imprimir). */
export function PrintButton({ label = "Imprimir" }: { label?: string }) {
  return <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>{label}</Button>;
}
