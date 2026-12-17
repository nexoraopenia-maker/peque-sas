import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/products", label: "Catálogo" },
  { href: "/products/recipes", label: "Recetas" },
  { href: "/products/movements", label: "Movimientos" },
  { href: "/products/purchases", label: "Compras y proveedores" },
];

export function InventoryNav({ active }: { active: string }) {
  return (
    <nav aria-label="Secciones del inventario" className="flex flex-wrap gap-2 border-b border-border pb-2">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={t.href === active ? "page" : undefined} className={cn("rounded-md px-3 py-1.5 text-sm font-medium hover:bg-muted", t.href === active && "bg-accent text-accent-foreground")}>{t.label}</Link>
      ))}
    </nav>
  );
}
