"use client";
import { useId, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Trash2 } from "lucide-react";
import { deleteProductAction, purgeSampleCatalogAction } from "@/actions/inventory";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

const POPUP = "fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-5 text-popover-foreground shadow-xl outline-none";

/** «Borrar» en la fila del catálogo: confirmación explícita; el servidor vuelve a comprobar que no tenga historia. */
export function DeleteProductButton({ id, name }: { id: string; name: string }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [ok, setOk] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="text-danger-fg" onClick={() => { setOk(false); setOpen(true); }} aria-label={`Borrar ${name}`} data-testid="product-delete">
        <Trash2 className="size-4" aria-hidden /> Borrar
      </Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup className={POPUP} data-testid="product-delete-dialog">
            <Dialog.Title className="text-lg font-semibold">Borrar «{name}»</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">Se borra de forma definitiva con su ficha, receta, opciones de carta, historial de precios y movimientos manuales. No tiene ventas, compras ni consumos, así que no se pierde historia. No se puede deshacer.</Dialog.Description>
            <form id={formId} action={deleteProductAction}>
              <input type="hidden" name="id" value={id} />
              <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1 size-5" /> Entiendo que «{name}» se borrará definitivamente.</label>
            </form>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>Volver</Dialog.Close>
              <Button type="submit" form={formId} variant="destructive" disabled={!ok}>Borrar definitivamente</Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** Limpieza de golpe del catálogo de ejemplo: muestra qué se borra y qué se queda (con el motivo) antes de confirmar. */
export function PurgeSampleCatalog({ deletable, kept }: { deletable: string[]; kept: { name: string; reason: string }[] }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [ok, setOk] = useState(false);
  return (
    <section aria-labelledby="sample-title" className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm" data-testid="sample-catalog">
      <h2 id="sample-title" className="font-semibold">Catálogo de ejemplo</h2>
      <p className="text-muted-foreground">Hay <b>{deletable.length}</b> productos e insumos de ejemplo (de la demo o de la «Carta de ejemplo») sin ventas ni compras. Puedes borrarlos todos de una vez para empezar con tu propio catálogo.{kept.length > 0 && <> Otros <b>{kept.length}</b> se conservan porque ya tienen historia.</>}</p>
      <Button type="button" variant="destructive" size="sm" onClick={() => { setOk(false); setOpen(true); }}>Limpiar catálogo de ejemplo</Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Popup className={POPUP} data-testid="sample-catalog-dialog">
            <Dialog.Title className="text-lg font-semibold">Limpiar catálogo de ejemplo</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">Se borran definitivamente {deletable.length} productos e insumos de ejemplo y las categorías de ejemplo que queden vacías. No se puede deshacer.</Dialog.Description>
            <details className="mt-3 text-sm"><summary className="cursor-pointer font-medium text-danger-fg">Se borrará ({deletable.length})</summary><p className="mt-1 text-muted-foreground">{deletable.join(" · ")}</p></details>
            {kept.length > 0 && <Alert tone="info" className="mt-3"><p className="font-medium">Se conserva ({kept.length}): ya tiene historia. Puedes desactivarlo desde su ficha.</p><ul className="mt-1 list-disc pl-5">{kept.slice(0, 12).map((k) => <li key={k.name}>{k.name}: {k.reason}</li>)}</ul></Alert>}
            <form id={formId} action={purgeSampleCatalogAction}>
              <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" name="confirm" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1 size-5" /> Entiendo que se borrará el catálogo de ejemplo y que no se puede deshacer.</label>
            </form>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Dialog.Close render={<Button type="button" variant="outline" />}>Volver</Dialog.Close>
              <Button type="submit" form={formId} variant="destructive" disabled={!ok}>Borrar catálogo de ejemplo</Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  );
}
