"use client";
import * as React from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";

/**
 * Panel lateral (derecha en escritorio, de abajo hacia arriba en el móvil). Es un diálogo accesible: el foco queda dentro, Esc lo cierra y el
 * lector de pantalla anuncia el título. Controlado desde fuera con `open` / `onOpenChange`; el contenido se monta solo mientras está abierto.
 */
export function Drawer({ open, onOpenChange, title, description, children, footer }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50 transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-2xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none transition-transform duration-200 data-[ending-style]:translate-y-full data-[starting-style]:translate-y-full sm:inset-y-0 sm:right-0 sm:left-auto sm:max-h-none sm:w-[min(32rem,100vw)] sm:rounded-none sm:rounded-l-2xl sm:data-[ending-style]:translate-x-full sm:data-[ending-style]:translate-y-0 sm:data-[starting-style]:translate-x-full sm:data-[starting-style]:translate-y-0" data-testid="drawer">
          <div className="flex items-start justify-between gap-3 border-b border-border p-4">
            <div className="min-w-0"><Dialog.Title className="truncate text-lg font-semibold">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-0.5 text-sm text-muted-foreground">{description}</Dialog.Description>}</div>
            <Dialog.Close className="rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" aria-label="Cerrar panel"><X className="size-5" aria-hidden /></Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
          {footer && <div className="border-t border-border p-4">{footer}</div>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
