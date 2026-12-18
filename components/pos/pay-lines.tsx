"use client";
import { useState } from "react";
import { formatSoles, parseSoles } from "@/lib/billing/money";
import { equalShares } from "@/lib/pos/payments-pure";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export type PayMethod = { code: string; label: string; requiresReference: boolean };
type Line = { code: string; amount: string; reference: string };

/**
 * Cobro con hasta 4 medios de pago configurables (Efectivo, Yape, Plin, tarjeta, transferencia y otros). El último puede quedar sin importe: toma el resto.
 * «Dividir entre N» reparte el total en partes iguales (cada persona elige cómo paga la suya). El servidor valida todo y recalcula el total.
 */
export function PayLines({ methods, totalCents }: { methods: PayMethod[]; totalCents: number }) {
  const first = methods[0]?.code ?? "EFECTIVO";
  const [lines, setLines] = useState<Line[]>([{ code: first, amount: "", reference: "" }]);
  const [people, setPeople] = useState("2");
  const upd = (i: number, p: Partial<Line>) => setLines((s) => s.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const typed = lines.reduce((n, l, i) => n + (i < lines.length - 1 || l.amount ? (parseSoles(l.amount) ?? 0) : 0), 0);
  const rest = totalCents - typed;
  const split = () => {
    const n = Math.min(4, Math.max(2, Number(people) || 2));
    const shares = equalShares(totalCents, n);
    setLines(shares.map((c, i) => ({ code: lines[i]?.code ?? first, amount: i === shares.length - 1 ? "" : (c / 100).toFixed(2), reference: lines[i]?.reference ?? "" })));
  };
  const payload = JSON.stringify(lines.map((l, i) => ({ code: l.code, amount: i === lines.length - 1 && !l.amount ? "" : l.amount, reference: l.reference })));
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-3" data-testid="pay-lines">
      <legend className="px-1 text-sm font-medium">Cómo se paga</legend>
      <input type="hidden" name="payLines" value={payload} />
      {lines.map((l, i) => {
        const m = methods.find((x) => x.code === l.code);
        const last = i === lines.length - 1;
        return (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Field label={`Medio de pago ${i + 1}`}><Select value={l.code} onChange={(e) => upd(i, { code: e.target.value })} className="w-44">{methods.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}</Select></Field>
            <Field label={last && lines.length > 1 ? `Importe ${i + 1} (S/, vacío = el resto)` : `Importe ${i + 1} (S/, vacío = todo)`}><Input value={l.amount} onChange={(e) => upd(i, { amount: e.target.value })} inputMode="decimal" className="w-40" placeholder={last ? formatSoles(Math.max(0, rest)).replace("S/ ", "") : ""} /></Field>
            {m?.requiresReference && <Field label={`N.º de operación ${i + 1}`}><Input value={l.reference} onChange={(e) => upd(i, { reference: e.target.value })} maxLength={60} className="w-40" /></Field>}
            {lines.length > 1 && <Button type="button" size="sm" variant="outline" onClick={() => setLines((s) => s.filter((_, k) => k !== i))}>Quitar medio {i + 1}</Button>}
          </div>
        );
      })}
      <div className="flex flex-wrap items-end gap-2">
        {lines.length < 4 && <Button type="button" size="sm" variant="outline" onClick={() => setLines((s) => [...s, { code: first, amount: "", reference: "" }])}>Agregar otro medio de pago</Button>}
        <Field label="Dividir entre (personas)"><Input value={people} onChange={(e) => setPeople(e.target.value)} inputMode="numeric" className="w-20" /></Field>
        <Button type="button" size="sm" variant="outline" onClick={split}>Dividir en partes iguales</Button>
      </div>
      <p className="text-xs text-muted-foreground">Total a cobrar: <span className="font-semibold">{formatSoles(totalCents)}</span>{lines.length > 1 || typed > 0 ? ` · resto: ${formatSoles(rest)}` : ""}</p>
    </fieldset>
  );
}
