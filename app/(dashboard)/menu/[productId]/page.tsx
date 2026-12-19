import Link from "next/link";
import { notFound } from "next/navigation";
import { requireModule, requirePermission } from "@/lib/rbac";
import { db } from "@/lib/db";
import { formatSoles } from "@/lib/billing/money";
import { loadProduct } from "@/lib/menu/service";
import { presetsFor } from "@/lib/menu/presets";
import { addConflictAction, deleteGroupAction, deleteOptionAction, removeConflictAction, saveGroupAction, saveOptionAction } from "@/actions/menu";
import { StepConfigurator } from "@/components/menu/step-configurator";
import { ErrorBanner, OkBanner } from "@/components/dashboard/banner";
import { Button } from "@/components/ui/button";
import { ConfirmSubmit } from "@/components/ui/confirm-submit";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export const dynamic = "force-dynamic";

/** Constructor de un producto: grupos, opciones con precio y consumo de insumos, incompatibilidades y vista previa con las mismas reglas que verá el cliente. */
export default async function MenuProductPage({ params, searchParams }: { params: Promise<{ productId: string }>; searchParams: Promise<{ e?: string; ok?: string }> }) {
  await requireModule("MENU");
  const { tenantId } = await requirePermission("menu:manage");
  const { productId } = await params;
  const { e, ok } = await searchParams;
  const lp = await loadProduct(tenantId, productId);
  if (!lp) notFound();
  const [ingredients, conflicts] = await Promise.all([db.product.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, stock: true, unit: true }, orderBy: { name: "asc" }, take: 500 }), db.menuConflict.findMany({ where: { tenantId } })]);
  const optName = new Map(lp.groups.flatMap((g) => g.options.map((o) => [o.id, `${g.name} / ${o.name}`] as const)));
  const mine = conflicts.filter((c) => optName.has(c.optionAId) && optName.has(c.optionBId));
  const presets = presetsFor(lp.template === "GENERIC" ? "BURGER" : lp.template);
  const allOptions = lp.groups.flatMap((g) => g.options.map((o) => ({ id: o.id, label: `${g.name} / ${o.name}` })));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold" data-testid="menu-product-title">{lp.product.name} · opciones</h1><Link href="/menu" className="text-sm underline">← Carta digital</Link></div>
      <p className="text-sm text-muted-foreground">Precio base: {formatSoles(lp.product.basePriceCents)}. Cada opción puede sumar un precio por unidad sobre las incluidas y descontar un insumo del inventario cuando el pedido se confirma. Plantilla: <b>{lp.template}</b> (se cambia en la lista de productos).</p>
      <ErrorBanner message={e} /><OkBanner message={ok} />

      <section className="space-y-2" aria-label="Vista previa"><h2 className="font-semibold">Vista previa (lo que verá el cliente)</h2>
        <div className="rounded-lg border border-border p-3"><StepConfigurator bleed={false} name={lp.product.name} template={lp.template} config={lp.config} groups={lp.groups.map((g) => ({ id: g.id, name: g.name, minSelect: g.minSelect, maxSelect: g.maxSelect, allowHalves: g.allowHalves, options: g.options.map((o) => ({ id: o.id, name: o.name, priceCents: o.priceCents, includedQuantity: o.includedQuantity, maxQuantity: o.maxQuantity, isRequired: o.isRequired, isAvailable: o.isAvailable, presetKey: o.presetKey })) }))} /></div></section>

      <section className="space-y-3" aria-label="Grupos y opciones"><h2 className="font-semibold">Grupos y opciones</h2>
        <form action={saveGroupAction} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3" data-testid="new-group-form"><input type="hidden" name="productId" value={productId} />
          <Field label="Nuevo grupo"><Input name="name" required maxLength={40} className="w-44" /></Field><Field label="Mínimo a elegir"><Input name="minSelect" type="number" min={0} max={20} defaultValue={0} className="w-24" /></Field><Field label="Máximo a elegir (1 = excluyente)"><Input name="maxSelect" type="number" min={1} max={20} defaultValue={1} className="w-24" /></Field>
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="allowHalves" /> Admite mitades</label><Button size="sm">Crear grupo</Button></form>
        {lp.groups.map((g) => (
          <div key={g.id} className="space-y-2 rounded-lg border border-border p-3" data-testid="group-card">
            <form action={saveGroupAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="productId" value={productId} /><input type="hidden" name="groupId" value={g.id} />
              <Field label="Grupo"><Input name="name" required maxLength={40} defaultValue={g.name} className="w-44" /></Field><Field label={`Mínimo (${g.name})`}><Input name="minSelect" type="number" min={0} max={20} defaultValue={g.minSelect} className="w-20" /></Field><Field label={`Máximo (${g.name})`}><Input name="maxSelect" type="number" min={1} max={20} defaultValue={g.maxSelect} className="w-20" /></Field>
              <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="allowHalves" defaultChecked={g.allowHalves} /> Mitades</label><Button size="sm" variant="outline">Guardar grupo {g.name}</Button></form>
            <form action={deleteGroupAction}><input type="hidden" name="productId" value={productId} /><input type="hidden" name="groupId" value={g.id} /><ConfirmSubmit message={`¿Eliminar el grupo «${g.name}» y sus opciones de la carta?`} size="sm" variant="destructive">Eliminar grupo {g.name}</ConfirmSubmit></form>
            <ul className="space-y-1">
              {g.options.map((o) => (
                <li key={o.id} data-testid="option-row"><form action={saveOptionAction} className="flex flex-wrap items-end gap-2 text-sm"><input type="hidden" name="productId" value={productId} /><input type="hidden" name="groupId" value={g.id} /><input type="hidden" name="optionId" value={o.id} />
                  <Field label="Opción"><Input name="name" required maxLength={40} defaultValue={o.name} className="w-36" /></Field>
                  <Field label={`Precio extra de ${o.name} (S/)`}><Input name="price" inputMode="decimal" defaultValue={(o.priceCents / 100).toFixed(2)} className="w-24" /></Field>
                  <Field label={`Incluidas de ${o.name}`}><Input name="includedQty" type="number" min={0} max={20} defaultValue={o.includedQuantity} className="w-20" /></Field>
                  <Field label={`Máximo de ${o.name}`}><Input name="maxQty" type="number" min={1} max={20} defaultValue={o.maxQuantity} className="w-20" /></Field>
                  <Field label={`Dibujo de ${o.name}`}><Select name="presetKey" defaultValue={o.presetKey ?? ""} className="w-40"><option value="">Sin dibujo</option>{presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</Select></Field>
                  <Field label={`Insumo que descuenta ${o.name}`}><Select name="consumeProductId" defaultValue={o.consumeProductId ?? ""} className="w-52"><option value="">No descuenta</option>{ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.stock})</option>)}</Select></Field>
                  <Field label={`Cantidad que descuenta ${o.name}`}><Input name="consumeQty" type="number" min={1} defaultValue={o.consumeQty} className="w-20" /></Field>
                  <label className="flex items-center gap-1"><input type="checkbox" name="isRequired" defaultChecked={o.isRequired} /> Obligatoria</label><label className="flex items-center gap-1"><input type="checkbox" name="isActive" defaultChecked /> Disponible</label>
                  <Button size="sm" variant="outline">Guardar {o.name}</Button></form>
                  <form action={deleteOptionAction} className="mt-1"><input type="hidden" name="productId" value={productId} /><input type="hidden" name="optionId" value={o.id} /><ConfirmSubmit message={`¿Eliminar la opción «${o.name}»?`} size="xs" variant="destructive">Eliminar {o.name}</ConfirmSubmit></form></li>
              ))}
            </ul>
            <form action={saveOptionAction} className="flex flex-wrap items-end gap-2 rounded-md bg-muted/40 p-2 text-sm" data-testid="new-option-form"><input type="hidden" name="productId" value={productId} /><input type="hidden" name="groupId" value={g.id} /><input type="hidden" name="isActive" value="on" />
              <Field label={`Nueva opción en ${g.name}`}><Input name="name" required maxLength={40} className="w-40" /></Field><Field label={`Precio extra (${g.name}, S/)`}><Input name="price" inputMode="decimal" defaultValue="0.00" className="w-24" /></Field>
              <Field label={`Incluidas (${g.name})`}><Input name="includedQty" type="number" min={0} max={20} defaultValue={0} className="w-20" /></Field><Field label={`Máximo (${g.name})`}><Input name="maxQty" type="number" min={1} max={20} defaultValue={1} className="w-20" /></Field>
              <Field label={`Dibujo (${g.name})`}><Select name="presetKey" defaultValue="" className="w-40"><option value="">Sin dibujo</option>{presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</Select></Field>
              <Field label={`Insumo (${g.name})`}><Select name="consumeProductId" defaultValue="" className="w-52"><option value="">No descuenta</option>{ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.stock})</option>)}</Select></Field>
              <Field label={`Cantidad (${g.name})`}><Input name="consumeQty" type="number" min={1} defaultValue={1} className="w-20" /></Field><Button size="sm">Agregar opción a {g.name}</Button></form>
          </div>
        ))}
      </section>

      {allOptions.length >= 2 && (
        <section className="space-y-2" aria-label="Incompatibilidades"><h2 className="font-semibold">Opciones que no van juntas</h2>
          <ul className="space-y-1 text-sm">{mine.map((c) => <li key={c.id} className="flex items-center gap-2" data-testid="conflict-row"><span>{optName.get(c.optionAId)} ✕ {optName.get(c.optionBId)}</span><form action={removeConflictAction}><input type="hidden" name="productId" value={productId} /><input type="hidden" name="conflictId" value={c.id} /><Button size="xs" variant="outline">Quitar</Button></form></li>)}{mine.length === 0 && <li className="text-muted-foreground">Sin incompatibilidades.</li>}</ul>
          <form action={addConflictAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="productId" value={productId} />
            <Field label="Opción A"><Select name="a" className="w-60">{allOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select></Field><Field label="Opción B"><Select name="b" className="w-60" defaultValue={allOptions[1]?.id}>{allOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</Select></Field><Button size="sm" variant="outline">Agregar incompatibilidad</Button></form></section>
      )}
    </div>
  );
}
