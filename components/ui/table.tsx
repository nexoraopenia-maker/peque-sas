import * as React from "react";
import { cn } from "@/lib/utils";

/** Tabla con desplazamiento horizontal en pantallas pequeñas. */
export function Table({ className, ...props }: React.ComponentProps<"table">) {
  return <div className="overflow-x-auto rounded-lg border border-border"><table className={cn("w-full text-sm", className)} {...props} /></div>;
}
export const THead = (p: React.ComponentProps<"thead">) => <thead className={cn("bg-muted/50 text-left text-muted-foreground", p.className)} {...p} />;
export const TBody = (p: React.ComponentProps<"tbody">) => <tbody {...p} />;
export const TR = ({ className, ...p }: React.ComponentProps<"tr">) => <tr className={cn("border-t border-border first:border-t-0", className)} {...p} />;
export const TH = ({ className, ...p }: React.ComponentProps<"th">) => <th scope="col" className={cn("px-3 py-2 font-medium", className)} {...p} />;
export const TD = ({ className, ...p }: React.ComponentProps<"td">) => <td className={cn("px-3 py-2", className)} {...p} />;
