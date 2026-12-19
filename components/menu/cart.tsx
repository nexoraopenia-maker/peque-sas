"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { placeQrOrderAction } from "@/actions/menu-public";
import { type CfgGroup } from "@/components/menu/configurator";
import { StepConfigurator } from "@/components/menu/step-configurator";
import type { EngineConfig, Selection } from "@/lib/menu/engine";
import type { Template } from "@/lib/menu/presets";

export type CartLine = { productId: string; name: string; quantity: number; unitCents: number; summary: string; selections: Selection[] };
const soles = (c: number) => `S/ ${(c / 100).toFixed(2)}`;
const keyOf = (slug: string) => `carta:${slug}`;
const read = (slug: string): CartLine[] => { try { const v = JSON.parse(localStorage.getItem(keyOf(slug)) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (slug: string, lines: CartLine[]) => { localStorage.setItem(keyOf(slug), JSON.stringify(lines)); window.dispatchEvent(new Event("carta-cart")); };
const subscribe = (cb: () => void) => { window.addEventListener("carta-cart", cb); window.addEventListener("storage", cb); return () => { window.removeEventListener("carta-cart", cb); window.removeEventListener("storage", cb); }; };
/** Lee el carrito del navegador (no hay carrito en el servidor hasta enviar el pedido). */
function useCart(slug: string) { const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(keyOf(slug)) ?? "[]", () => "[]"); return useMemo(() => { try { const v = JSON.parse(raw); return Array.isArray(v) ? (v as CartLine[]) : []; } catch { return []; } }, [raw]); }

export function CartLink({ slug, color, text }: { slug: string; color: string; text: string }) {
  const cart = useCart(slug);
  const n = cart.reduce((s, l) => s + l.quantity, 0);
  return <Link href={`/carta/${slug}/pedido`} className="fixed right-3 bottom-3 z-20 rounded-full px-5 py-3 text-sm font-semibold shadow-lg" style={{ background: color, color: text }} data-testid="cart-link">Mi pedido{n > 0 ? ` (${n})` : ""}</Link>;
}

/** Guarda la mesa del código QR (?m=…) para el pedido. */
export function RememberTable({ slug, tableId }: { slug: string; tableId: string | null }) {
  useEffect(() => { if (tableId) localStorage.setItem(`${keyOf(slug)}:mesa`, tableId); }, [slug, tableId]);
  return null;
}

export function ProductConfigurator({ slug, productId, name, template, config, groups, accent, accentText, orderable }: { slug: string; productId: string; name: string; template: Template; config: EngineConfig; groups: CfgGroup[]; accent: string; accentText: string; orderable: boolean }) {
  const router = useRouter();
  return <StepConfigurator name={name} template={template} config={config} groups={groups} accent={accent} accentText={accentText} addLabel={orderable ? "Agregar a mi pedido" : "Agregar"}
    onAdd={orderable ? (r) => { const cur = read(slug), k = JSON.stringify(r.selections); const same = cur.find((l) => l.productId === productId && JSON.stringify(l.selections) === k); write(slug, same ? cur.map((l) => (l === same ? { ...l, quantity: Math.min(20, l.quantity + r.quantity) } : l)) : [...cur, { productId, name, quantity: r.quantity, unitCents: r.unitPriceCents, summary: r.summary, selections: r.selections }]); router.push(`/carta/${slug}/pedido`); } : undefined} />;
}

export function CartPage({ slug, accent, accentText, takeaway, tableName }: { slug: string; accent: string; accentText: string; takeaway: boolean; tableName: string | null }) {
  const router = useRouter();
  const cart = useCart(slug);
  const [name, setName] = useState(""), [phone, setPhone] = useState(""), [notes, setNotes] = useState(""), [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [more, setMore] = useState(false);
  const [key] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()));
  const total = cart.reduce((n, l) => n + l.unitCents * l.quantity, 0);
  const send = async () => {
    setBusy(true); setError(null);
    const r = await placeQrOrderAction({ slug, items: cart.map((l) => ({ productId: l.productId, quantity: l.quantity, selections: l.selections })), tableId: localStorage.getItem(`${keyOf(slug)}:mesa`), customerName: name, phone, notes, key, website });
    setBusy(false);
    if (!r.ok) { setError(r.error); if (/teléfono/i.test(r.error)) setMore(true); return; }   // si falla un dato opcional, se despliega para corregirlo
    write(slug, []); router.push(`/carta/${slug}/gracias?n=${r.number}&t=${r.totalCents}`);
  };
  if (cart.length === 0) return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm" data-testid="cart-empty">Tu pedido está vacío. <Link href={`/carta/${slug}`} className="underline">Ver la carta</Link></p>;
  return (
    <div className="space-y-4" data-testid="cart">
      <ul className="divide-y divide-border rounded-lg border border-border">
        {cart.map((l, i) => (
          <li key={i} className="flex items-start justify-between gap-3 p-3 text-sm" data-testid="cart-line">
            <div><p className="font-medium">{l.quantity} × {l.name}</p>{l.summary && <p className="text-xs text-muted-foreground">{l.summary}</p>}
              <button type="button" className="mt-1 text-xs underline" onClick={() => write(slug, cart.filter((_, k) => k !== i))}>Quitar {l.name}</button></div>
            <p className="whitespace-nowrap font-semibold">{soles(l.unitCents * l.quantity)}</p>
          </li>
        ))}
        <li className="flex justify-between p-3 text-base font-bold"><span>Total estimado</span><span data-testid="cart-total">{soles(total)}</span></li>
      </ul>
      <p className="text-xs text-muted-foreground">El precio final lo confirma el local al recibir tu pedido. El pago se hace en caja.</p>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <p className="text-sm">{tableName ? <>Tu pedido va a la <b>mesa {tableName}</b>.</> : takeaway ? "Es un pedido para llevar: te llamaremos por tu nombre." : ""}</p>
        {/* Mínima fricción: SOLO el nombre es obligatorio. Lo demás va plegado y es opcional. text-base (16 px) evita el zoom automático de Safari en iPhone. */}
        <label className="block text-sm font-medium">Tu nombre<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} autoComplete="given-name" enterKeyHint="send" placeholder="Ej.: Lucía, Mesa 4, Mateo" className="mt-1 h-12 w-full rounded-md border border-input bg-card px-3 text-base" data-testid="cart-name" /></label>
        <details open={more} onToggle={(e) => setMore(e.currentTarget.open)} className="rounded-md border border-border px-3 py-2 text-sm" data-testid="cart-more">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Más datos (opcional)</summary>
          <div className="space-y-3 pb-2 pt-1">
            <label className="block text-sm font-medium">Tu teléfono (opcional)<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={20} autoComplete="tel" placeholder={takeaway && !tableName ? "Para avisarte cuando esté listo" : ""} className="mt-1 h-12 w-full rounded-md border border-input bg-card px-3 text-base" /></label>
            <label className="block text-sm font-medium">Comentarios (opcional)<input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={150} placeholder="Ej.: sin hielo, para el cumpleaños" className="mt-1 h-12 w-full rounded-md border border-input bg-card px-3 text-base" /></label>
          </div>
        </details>
        <div aria-hidden className="absolute -left-[9999px]"><label>No llenar este campo<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} name="website" /></label></div>
        {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger-fg" data-testid="cart-error">{error}</p>}
        <button disabled={busy} className="h-14 w-full text-base rounded-lg font-semibold disabled:opacity-60" style={{ background: accent, color: accentText }} data-testid="cart-send">{busy ? "Enviando…" : `Enviar pedido · ${soles(total)}`}</button>
      </form>
    </div>
  );
}
