import Link from "next/link";
import type { Notice } from "@/lib/portal/notices-pure";

const STYLE = { danger: "border-danger/50 text-danger-fg", warn: "border-warning/40 bg-warning/10 text-warning-fg", info: "border-border" } as const;
const ICON = { danger: "⛔", warn: "⚠", info: "ℹ" } as const;

/** Avisos calculados del portal. No son mensajes enviados: se muestran al abrir la página. */
export function NoticeList({ notices, compact = false }: { notices: Notice[]; compact?: boolean }) {
  if (notices.length === 0) return null;
  return (
    <ul className={compact ? "space-y-1" : "space-y-2"} data-testid="portal-notices" aria-label="Avisos">
      {notices.map((n) => (
        <li key={n.id} className={`rounded-md border px-3 py-2 text-sm ${STYLE[n.level]}`} data-level={n.level}>
          {ICON[n.level]} {n.href ? <Link href={n.href} className="underline">{n.text}</Link> : n.text}
        </li>
      ))}
    </ul>
  );
}
