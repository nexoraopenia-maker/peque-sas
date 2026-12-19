"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { Search, UserPlus, Users } from "lucide-react";
import { QuickRegister } from "./quick-register";
import { checkInAction, searchChildrenAction, type ChildHit } from "@/actions/playground";
import { isSearchable, pickDefaultRate } from "@/lib/search/pure";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export type CheckInRate = { id: string; label: string; minutes: number; priceCents: number };
export type CheckInZone = { id: string; label: string };

/**
 * Registrar un ingreso en 3 acciones: (1) escribir para buscar (menor, apoderado, DNI o teléfono; sin listas de cientos de nombres),
 * (2) pulsar al menor, (3) «Registrar ingreso» con la tarifa y la pulsera ya sugeridas (se pueden cambiar). El servidor vuelve a validar todo.
 */
export function QuickCheckIn({ rates, zones = [], autoFocus = false, canManageRates = false, canRegister = false }: { rates: CheckInRate[]; zones?: CheckInZone[]; autoFocus?: boolean; canManageRates?: boolean; canRegister?: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ChildHit[]>([]);
  const [tooShort, setTooShort] = useState(true);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bracelet, setBracelet] = useState("");
  const [picked, setPicked] = useState<ChildHit | null>(null);
  const [rateId, setRateId] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [zoneId, setZoneId] = useState("");
  const [custom, setCustom] = useState("");
  const [override, setOverride] = useState(false);
  const [reason, setReason] = useState("");
  const [ticketHref, setTicketHref] = useState<string | null>(null);
  const [warn, setWarn] = useState<string[]>([]);
  const [registering, setRegistering] = useState<{ guardian: { id: string; name: string } | null; name: string } | null>(null);
  const [state, action, pending] = useActionState(checkInAction, undefined);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const lastSubmit = useRef<{ name: string; bracelet: string } | null>(null);

  // Búsqueda con retardo; las respuestas atrasadas se descartan
  useEffect(() => {
    if (picked || !isSearchable(query)) return;
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await searchChildrenAction(query);
        if (mine !== seq.current) return;
        setHits(r.hits); setTooShort(r.tooShort); setBracelet(r.bracelet); setSearched(true);
      } catch { if (mine === seq.current) { setHits([]); setSearched(true); } }
      finally { if (mine === seq.current) setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [query, picked]);

  // Éxito: mensaje y listo para el siguiente niño (si el ticket se abre solo, se pasa a la pantalla de impresión)
  useEffect(() => {
    if (!state?.ok) return;
    setDone(lastSubmit.current ? `${lastSubmit.current.name} ingresó con la pulsera ${lastSubmit.current.bracelet}.` : "Ingreso registrado.");
    setWarn(state.warnings ?? []);
    const href = state.ticket ? `/playground/tickets/${state.ticket.sessionId}` : null;
    setTicketHref(href);
    setPicked(null); setQuery(""); setHits([]); setSearched(false);
    if (href && state.ticket?.open) router.push(href); else input.current?.focus();
  }, [state, router]);

  const sel = rates.find((r) => r.id === rateId);
  const cm = Number(custom);
  const customHint = sel && custom !== "" && Number.isInteger(cm) && cm >= 5 && cm <= 480 ? `${cm} min por S/ ${((sel.priceCents * cm) / sel.minutes / 100).toFixed(2)} (proporcional a la tarifa elegida)` : "Déjalo vacío para usar el tiempo de la tarifa.";
  const startNew = (guardian: { id: string; name: string } | null = null) => setRegistering({ guardian, name: guardian ? "" : (/\d/.test(query) ? "" : query.trim()) });
  const registered = useCallback((child: ChildHit, message: string) => {
    setRegistering(null); setQuery(""); setHits([]); setSearched(false); setDone(message);
    if (child.inPlayground) return;
    setZoneId(""); setCustom(""); setOverride(false); setReason(""); setPicked(child); setRateId(pickDefaultRate(rates, null) ?? "");
  }, [rates]);
  const choose = (h: ChildHit) => { setZoneId(""); setCustom(""); setOverride(false); setReason(""); setPicked(h); setRateId(pickDefaultRate(rates, h.lastRateId) ?? ""); setDone(null); };

  if (rates.length === 0) {
    return (
      <Alert tone="warning">
        Aún no hay tarifas de ludoteca, así que no se pueden registrar ingresos.{" "}
        {canManageRates ? <Link href="/playground" className="font-medium underline">Crear una tarifa</Link> : "Pide a un administrador que cree una."}
      </Alert>
    );
  }

  return (
    <div className="space-y-3">
      {done && <Alert tone="success">✓ {done} Míralo en «Ver en vivo».{ticketHref && <> <Link href={ticketHref} className="font-medium underline" data-testid="ticket-link">Ver / imprimir ticket</Link>.</>}</Alert>}
      {warn.length > 0 && <Alert tone="warning" data-testid="admission-warnings">⚠ Ingreso permitido con advertencia: {warn.join(" · ")}.</Alert>}

      {registering ? (
        <QuickRegister guardian={registering.guardian} initialName={registering.name} onDone={registered} onCancel={() => { setRegistering(null); setTimeout(() => input.current?.focus(), 0); }} />
      ) : !picked ? (
        <>
          <div className="flex flex-wrap items-end gap-2">
          <Field label="Buscar menor, apoderado, DNI o teléfono" hint="Escribe al menos 2 letras o números. No importan las tildes ni las mayúsculas." className="min-w-64 flex-1">
            <Input ref={input} autoFocus={autoFocus} name="q" value={query} onChange={(e) => { const v = e.target.value; setQuery(v); setDone(null); if (!isSearchable(v)) { seq.current++; setHits([]); setTooShort(true); setSearched(false); setBusy(false); } }} autoComplete="off" inputMode="search"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const first = hits.find((h) => !h.inPlayground); if (first) choose(first); } }} />
          </Field>
          {canRegister && <Button type="button" variant="outline" size="lg" onClick={() => startNew()} data-testid="new-client"><UserPlus className="size-4" aria-hidden />Nuevo cliente</Button>}
          </div>
          <div aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
            {busy ? "Buscando…" : searched && hits.length === 0 && !tooShort ? (canRegister
              ? <span>No hay coincidencias. <button type="button" className="font-medium text-foreground underline" onClick={() => startNew()} data-testid="register-from-search">Registrar a «{query.trim()}» como cliente nuevo</button></span>
              : "No hay coincidencias. Revisa la escritura o pide que registren a la familia en «Familias».") : null}
          </div>
          {hits.length > 0 && (
            <ul aria-label="Resultados de la búsqueda" className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {hits.map((h) => (
                <li key={h.id} className="flex items-stretch">
                  <button type="button" disabled={h.inPlayground} onClick={() => choose(h)} className="flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{h.name}</span>
                      <span className="block truncate text-sm text-muted-foreground">{h.guardians || "Sin apoderado"}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {h.alerts && <Badge tone="warning">⚠ Alerta</Badge>}
                      {h.inPlayground ? <Badge tone="info">Ya está dentro</Badge> : <Search aria-hidden className="size-4 text-muted-foreground" />}
                    </span>
                  </button>
                  {canRegister && h.guardianId && <button type="button" onClick={() => startNew({ id: h.guardianId!, name: h.guardians.split(", ")[0] ?? "" })} className="flex shrink-0 items-center gap-1 border-l border-border px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Agregar hermano o hermana a la familia de ${h.guardians.split(", ")[0] ?? "este apoderado"}`}><Users className="size-4" aria-hidden />+ Hermano/a</button>}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <form action={action} onSubmit={() => { lastSubmit.current = { name: picked.name, bracelet }; }} className="space-y-3 rounded-lg border border-border bg-card p-4">
          <input type="hidden" name="childId" value={picked.id} />
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-lg font-semibold">{picked.name}</p>
              <p className="text-sm text-muted-foreground">{picked.guardians || "Sin apoderado"}</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => { setPicked(null); setTimeout(() => input.current?.focus(), 0); }}>Cambiar menor</Button>
          </div>
          {picked.alerts && <Alert tone="warning"><strong>⚠ Alerta médica o alergia:</strong> {picked.alerts}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tarifa"><Select name="rateId" value={rateId} onChange={(e) => setRateId(e.target.value)} required>{rates.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</Select></Field>
            <Field label="Pulsera" hint="Sugerida: la siguiente libre."><Input name="braceletCode" value={bracelet} onChange={(e) => setBracelet(e.target.value)} required maxLength={20} /></Field>
            <Field label="Tiempo personalizado (min, opcional)" hint={customHint}><Input name="customMinutes" type="number" inputMode="numeric" min="5" max="480" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="ej. 45" /></Field>
          </div>
          {zones.length > 0 && <Field label="Zona de juego" hint="Cada zona tiene su propia capacidad."><Select name="zoneId" value={zoneId} onChange={(e) => setZoneId(e.target.value)}><option value="">Sin zona específica</option>{zones.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}</Select></Field>}
          {state?.blocked && (
            <Alert tone="danger" data-testid="admission-blocked">
              <p className="font-medium">No se puede registrar el ingreso: {state.blocked.issues.join(" · ")}.</p>
              {state.blocked.canOverride ? (
                <div className="mt-2 space-y-2">
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="override" checked={override} onChange={(e) => setOverride(e.target.checked)} /> <span>Autorizar una excepción (queda registrada con mi usuario)</span></label>
                  <Field label="Motivo de la excepción"><Input name="overrideReason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="ej. Hermano del cumpleañero, ingresa con su familia" /></Field>
                </div>
              ) : <p className="mt-1 text-sm">Solo un propietario o administrador puede autorizar una excepción.</p>}
            </Alert>
          )}
          {state?.error && <Alert tone="danger">{state.error}</Alert>}
          <Button type="submit" size="lg" disabled={pending} className="w-full sm:w-auto">{pending ? "Registrando…" : "Registrar ingreso"}</Button>
        </form>
      )}
    </div>
  );
}
