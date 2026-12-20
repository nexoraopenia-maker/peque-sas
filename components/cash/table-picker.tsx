import Link from "next/link";
import { formatSoles } from "@/lib/billing/money";
import { TABLE_STATE_LABEL, TABLE_STATES } from "@/lib/pos/orders-pure";
import { tableTitle } from "@/lib/pos/caja-pure";
import { STATE_TONE, TABLE_STYLE } from "@/components/pos/state-style";
import { Badge } from "@/components/ui/badge";
import type { TableCard, TabSummary } from "@/lib/pos/tabs";

/**
 * Selector de mesas de Caja: una tarjeta por mesa con su estado (mismos colores que el mapa de Cafetería) y lo que debe. Al tocar una, se abren sus cuentas para cobrar ahí mismo.
 * El estado se deriva de las cuentas abiertas: al cobrar una mesa vuelve sola a «Disponible» y su color cambia aquí y en el mapa de Cafetería.
 * Los pedidos para llevar y de mostrador (sin mesa) van aparte, como fichas.
 */
export function TablePicker({ tables, loose, selectedTableId, selectedAccountId }: { tables: TableCard[]; loose: TabSummary[]; selectedTableId: string | null; selectedAccountId: string | null }) {
  return (
    <div className="space-y-3" data-testid="caja-tables">
      {tables.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">Aún no hay mesas configuradas.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {tables.map((t) => {
            const owed = t.tabs.reduce((n, x) => n + x.totalCents, 0);
            return (
              <li key={t.id}>
                <Link href={`/cash-register?mesa=${t.id}`} scroll={false} data-testid="caja-table" data-state={t.state} aria-current={selectedTableId === t.id ? "true" : undefined} aria-label={`${tableTitle(t.name)}: ${TABLE_STATE_LABEL[t.state]}${owed > 0 ? `, ${formatSoles(owed)}` : ""}`}
                  className={`flex min-h-20 flex-col items-center justify-center rounded-lg border-2 p-2 text-center text-sm transition-colors hover:brightness-95 ${TABLE_STYLE[t.state]} ${selectedTableId === t.id ? "ring-2 ring-ring" : ""}`}>
                  <span className="font-bold">{tableTitle(t.name)}</span>
                  <span className="text-xs leading-tight">{TABLE_STATE_LABEL[t.state]}</span>
                  {owed > 0 && <span className="text-sm font-semibold">{formatSoles(owed)}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {loose.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Para llevar y mostrador</p>
          <ul className="flex flex-wrap gap-2">
            {loose.map((t) => (
              <li key={t.accountId}>
                <Link href={`/cash-register?pedido=${t.accountId}`} scroll={false} data-testid="caja-loose" aria-current={selectedAccountId === t.accountId ? "true" : undefined}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border-2 px-3 text-sm ${t.billRequested ? TABLE_STYLE.BILL_REQUESTED : TABLE_STYLE.OCCUPIED} ${selectedAccountId === t.accountId ? "ring-2 ring-ring" : ""}`}>
                  <span className="font-medium">{t.label}</span><span className="font-semibold">{formatSoles(t.totalCents)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="flex flex-wrap gap-2 text-xs" aria-label="Colores de las mesas">{TABLE_STATES.map((s) => <Badge key={s} tone={STATE_TONE[s]}>{TABLE_STATE_LABEL[s]}</Badge>)}</p>
    </div>
  );
}
