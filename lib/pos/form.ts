import { parseSoles } from "@/lib/billing/money";
import { parsePayment } from "@/lib/billing/form";
import type { Payment } from "@/lib/billing/service";
import { isAreaKey } from "./areas";
import { MAX_PAY_LINES, type PayLineInput } from "./payments-pure";

/**
 * Lee el cobro de un formulario del POS: `payLines` (JSON con hasta 4 medios: código, importe en S/ —vacío en el último = el resto— y referencia) o, sin él, los campos
 * de siempre (método, monto y método para el resto). El servidor valida cada medio contra los configurados del establecimiento y recalcula el total.
 */
export function parsePosPayment(form: FormData): Payment | { error: string } {
  const raw = String(form.get("payLines") ?? "").trim();
  const area = String(form.get("posArea") ?? "");
  const posArea = isAreaKey(area) ? area : undefined;
  if (!raw) { const p = parsePayment(form); return "error" in p ? p : { ...p, ...(posArea ? { posArea } : {}) }; }
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { return { error: "Los medios de pago no son válidos: vuelve a elegirlos" }; }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_PAY_LINES) return { error: `Elige de 1 a ${MAX_PAY_LINES} medios de pago` };
  const lines: PayLineInput[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i] as { code?: unknown; amount?: unknown; reference?: unknown };
    const code = String(r?.code ?? "").trim();
    if (!code) return { error: "Elige el medio de pago de cada línea" };
    const amt = String(r?.amount ?? "").trim();
    let amountCents: number | null = null;
    if (amt) { amountCents = parseSoles(amt); if (amountCents === null) return { error: "Importe inválido (máx. 2 decimales)" }; }
    lines.push({ code, amountCents, reference: String(r?.reference ?? "").trim().slice(0, 60) || null });
  }
  return { first: "EFECTIVO", firstAmountCents: null, lines, ...(posArea ? { posArea } : {}) };
}
