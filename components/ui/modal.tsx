"use client";
import * as React from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Button } from "./button";

/**
 * Diálogo modal accesible (foco atrapado, Esc para cerrar). El disparador es un botón con `trigger` como texto.
 * El contenido se renderiza solo cuando está abierto.
 */
export function Modal({ trigger, title, description, children, variant = "outline", size = "sm" }: {
  trigger: string; title: string; description?: string; children: React.ReactNode;
  variant?: React.ComponentProps<typeof Button>["variant"]; size?: React.ComponentProps<typeof Button>["size"];
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button type="button" variant={variant} size={size} />}>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none">
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          {description && <Dialog.Description className="mt-1 text-sm text-muted-foreground">{description}</Dialog.Description>}
          <div className="mt-4">{children}</div>
          <div className="mt-4 flex justify-end"><Dialog.Close render={<Button type="button" variant="outline" />}>Cerrar</Dialog.Close></div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
