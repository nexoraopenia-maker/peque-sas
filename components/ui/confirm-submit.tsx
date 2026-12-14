"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";

/**
 * Botón de envío que pide confirmación antes de una acción difícil de revertir (cancelar, devolver dinero, deshacer una importación…).
 * Usa el cuadro de confirmación del navegador: accesible, funciona con teclado y no depende de JavaScript adicional en el servidor.
 */
export function ConfirmSubmit({ message, children, ...props }: { message: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      {...props}
      type="submit"
      onClick={(e) => { props.onClick?.(e); if (!e.defaultPrevented && !window.confirm(message)) e.preventDefault(); }}
    >
      {children}
    </Button>
  );
}
