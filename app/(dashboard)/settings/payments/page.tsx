import Link from "next/link";
import { requirePermission } from "@/lib/rbac";
import { tenantHasModule } from "@/lib/plans/modules";
import { db } from "@/lib/db";
import { listMethods, paymentsReady } from "@/lib/pos/payments";
import { BASES, BASE_LABEL } from "@/lib/pos/payments-pure";
import { AREAS, AREA_LABEL, DEFAULT_PRODUCT_AREA } from "@/lib/pos/areas";
import { productAreaMap } from "@/lib/pos/sale-extras";
import { savePaymentMethodAction, saveProductAreaAction } from "@/actions/pos";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";

function MethodFields({ m }: { m?: { code: string; label: string; base: string; requiresReference: boolean; isActive: boolean } }) {
  return (
    <>
      {m ? <><input type="hidden" name="code" value={m.code} /><span className="w-28 text-sm font-medium">{m.code}</span></> : <Field label="Código (ej. LINK)"><Input name="code" required minLength={2} maxLength={24} className="w-32" /></Field>}
      <Field label="Nombre que verá el cajero"><Input name="label" required maxLength={30} defaultValue={m?.label ?? ""} className="w-44" /></Field>
      <Field label="Suma en la caja como"><Select name="base" defaultValue={m?.base ?? "TRANSFERENCIA"} className="w-56">{BASES.map((b) => <option key={b} value={b}>{BASE_LABEL[b]}</option>)}</Select></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="requiresReference" defaultChecked={m?.requiresReference ?? false} /> Pedir n.º de operación</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isActive" defaultChecked={m?.isActive ?? true} /> Activo</label>
    </>
  );
}

export default async function PaymentsSettingsPage({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { user, tenantId } = await requirePermission("settings:manage");
  const { e, ok } = await searchParams;
  const ready = await paymentsReady();
  const methods = await listMethods(tenantId, { includeInactive: true });
  const hasInventory = tenantHasModule(user.tenant?.modules, "INVENTORY");
  const products = hasInventory ? await db.product.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" }, take: 500, select: { id: true, name: true } }) : [];
  const areas = await productAreaMap(db, tenantId, products.map((p) => p.id));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">Medios de pago y áreas de caja</h1><Link href="/cash-register/areas" className="text-sm underline">Ver caja por áreas</Link></div>
      <ErrorBanner message={e} /><OkBanner message={ok} />
      {!ready && <Alert tone="warning">Falta aplicar la migración 0028 en la base de datos: la configuración aún no está disponible. Mientras tanto rigen Efectivo, Yape, Plin, Tarjeta y Transferencia.</Alert>}
      <section className="space-y-2">
        <h2 className="font-semibold">Medios de pago</h2>
        <p className="text-sm text-muted-foreground">Yape y Plin se registran por separado pero suman en la misma columna de la caja. «Suma en la caja como» decide dónde entra cada medio: solo «Efectivo (cajón)» toca el efectivo del cajón y su arqueo. Un medio desactivado deja de ofrecerse, pero conserva su historial.</p>
        {ready && (
          <>
            <ul className="space-y-2">{methods.map((m) => <li key={m.code}><form action={savePaymentMethodAction} className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3" data-testid="method-row"><MethodFields m={m} /><Button size="sm" variant="outline">Guardar {m.label}</Button></form></li>)}</ul>
            <form action={savePaymentMethodAction} className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3" data-testid="new-method-form"><MethodFields /><Button>Agregar medio de pago</Button></form>
          </>
        )}
      </section>
      {ready && hasInventory && (
        <section className="space-y-2">
          <h2 className="font-semibold">Área de caja de cada producto</h2>
          <p className="text-sm text-muted-foreground">Decide a qué área suma cada producto en la caja central. Sin configurar, suma en «{AREA_LABEL[DEFAULT_PRODUCT_AREA]}». El tiempo de ludoteca, las cuponeras, las reservas y las mensualidades tienen su área propia.</p>
          <ul className="space-y-1">{products.map((p) => (
            <li key={p.id}><form action={saveProductAreaAction} className="flex flex-wrap items-end gap-2 text-sm"><input type="hidden" name="productId" value={p.id} />
              <span className="w-56 truncate font-medium">{p.name}</span>
              <Field label={`Área de ${p.name}`}><Select name="area" defaultValue={areas.get(p.id) ?? DEFAULT_PRODUCT_AREA} className="w-60">{AREAS.map((a) => <option key={a} value={a}>{AREA_LABEL[a]}</option>)}</Select></Field>
              <Button size="sm" variant="outline">Guardar</Button></form></li>
          ))}{products.length === 0 && <li className="text-sm text-muted-foreground">Aún no hay productos.</li>}</ul>
        </section>
      )}
    </div>
  );
}
