import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva("rounded-md border p-3 text-sm", {
  variants: {
    tone: {
      danger: "border-danger/40 bg-danger/10 text-danger-fg",
      success: "border-success/40 bg-success/10 text-success-fg",
      warning: "border-warning/40 bg-warning/10 text-warning-fg",
      info: "border-info/40 bg-info/10 text-info-fg",
    },
  },
  defaultVariants: { tone: "info" },
});

/** Los errores usan role="alert" (se anuncian de inmediato); el resto role="status". */
export function Alert({ className, tone = "info", ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div role={tone === "danger" ? "alert" : "status"} className={cn(alertVariants({ tone }), className)} {...props} />;
}
