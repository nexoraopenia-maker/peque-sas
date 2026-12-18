import type { TableState } from "@/lib/pos/orders-pure";

/** Colores del mapa de mesas con los tokens semánticos del sistema (nunca colores sueltos). */
export const TABLE_STYLE: Record<TableState, string> = {
  FREE: "border-border bg-card",
  OCCUPIED: "border-info/40 bg-info/10",
  ORDER_PENDING: "border-warning/40 bg-warning/10",
  PREPARING: "border-warning bg-warning/20",
  READY: "border-success/50 bg-success/10",
  BILL_REQUESTED: "border-danger/50 bg-danger/10",
};
export const STATE_TONE: Record<TableState, "neutral" | "info" | "warning" | "success" | "danger"> = { FREE: "neutral", OCCUPIED: "info", ORDER_PENDING: "warning", PREPARING: "warning", READY: "success", BILL_REQUESTED: "danger" };
