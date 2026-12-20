/** Comandas y mesas (V2-3). Lógica PURA, sin base de datos. */
export const ORDER_STATUSES = ["RECEIVED", "CONFIRMED", "PREPARING", "READY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_LABEL: Record<OrderStatus, string> = { RECEIVED: "Pedido recibido", CONFIRMED: "Confirmado", PREPARING: "En preparación", READY: "Listo", DELIVERED: "Entregado", CANCELLED: "Cancelado" };

/** Siguiente estado del flujo normal. */
export const NEXT: Partial<Record<OrderStatus, OrderStatus>> = { RECEIVED: "CONFIRMED", CONFIRMED: "PREPARING", PREPARING: "READY", READY: "DELIVERED" };
export const NEXT_ACTION: Partial<Record<OrderStatus, string>> = { RECEIVED: "Confirmar", CONFIRMED: "Empezar a preparar", PREPARING: "Marcar listo", READY: "Marcar entregado" };
export const isFinal = (s: OrderStatus) => s === "DELIVERED" || s === "CANCELLED";
export const isOrderStatus = (v: unknown): v is OrderStatus => typeof v === "string" && (ORDER_STATUSES as readonly string[]).includes(v);

/** ¿Se puede pasar de `from` a `to`? Solo el siguiente del flujo, o cancelar (nunca una comanda ya entregada o cancelada). */
export const canTransition = (from: OrderStatus, to: OrderStatus) => (to === "CANCELLED" ? !isFinal(from) : NEXT[from] === to);
/** Cancelar una comanda que ya está en preparación (o lista) exige la autorización de un administrador. */
export const cancelNeedsAuthorization = (status: OrderStatus) => status === "PREPARING" || status === "READY";

export function validateReason(r: unknown): { ok: true; reason: string } | { ok: false; error: string } {
  const t = String(r ?? "").trim().replace(/\s+/g, " ");
  return t.length >= 3 && t.length <= 120 ? { ok: true, reason: t } : { ok: false, error: "Indica el motivo (3 a 120 caracteres)" };
}
export function validateNote(r: unknown, max = 120): string | null {
  const t = String(r ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  return t.length > 0 ? t : null;
}

// ---------- Mapa de mesas ----------
export const TABLE_STATES = ["FREE", "OCCUPIED", "ORDER_PENDING", "PREPARING", "READY", "BILL_REQUESTED"] as const;
export type TableState = (typeof TABLE_STATES)[number];
export const TABLE_STATE_LABEL: Record<TableState, string> = { FREE: "Disponible", OCCUPIED: "Ocupada", ORDER_PENDING: "Pedido pendiente", PREPARING: "En preparación", READY: "Lista", BILL_REQUESTED: "Cuenta solicitada" };
const PRIORITY: Record<TableState, number> = { FREE: 0, OCCUPIED: 1, ORDER_PENDING: 2, PREPARING: 3, READY: 4, BILL_REQUESTED: 5 };

/** Estado de una mesa a partir de sus cuentas abiertas y las comandas de ellas. Gana el estado más urgente. */
export function tableState(tabs: { billRequested: boolean; orders: OrderStatus[] }[]): TableState {
  let best: TableState = "FREE";
  const up = (s: TableState) => { if (PRIORITY[s] > PRIORITY[best]) best = s; };
  for (const t of tabs) {
    up("OCCUPIED");
    if (t.billRequested) up("BILL_REQUESTED");
    for (const o of t.orders) { if (o === "READY") up("READY"); else if (o === "PREPARING") up("PREPARING"); else if (o === "RECEIVED" || o === "CONFIRMED") up("ORDER_PENDING"); }
  }
  return best;
}

export const SERVICE_KINDS = ["TABLE", "TAKEAWAY", "COUNTER", "QR"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const SERVICE_LABEL: Record<ServiceKind, string> = { TABLE: "Mesa", TAKEAWAY: "Para llevar", COUNTER: "Mostrador", QR: "Pedido QR" };

export function validateTable(i: { name: unknown; zone: unknown; capacity: unknown; posX: unknown; posY: unknown; shape: unknown }): { ok: true; name: string; zone: string | null; capacity: number; posX: number; posY: number; shape: "SQUARE" | "ROUND" | "RECT" } | { ok: false; error: string } {
  const name = String(i.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > 30) return { ok: false, error: "El nombre de la mesa debe tener de 1 a 30 caracteres" };
  const zone = String(i.zone ?? "").trim().replace(/\s+/g, " ").slice(0, 30) || null;
  const capacity = Number(i.capacity), posX = Number(i.posX), posY = Number(i.posY);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 50) return { ok: false, error: "La capacidad debe ser de 1 a 50 personas" };
  if (!Number.isInteger(posX) || !Number.isInteger(posY) || posX < 0 || posX > 100 || posY < 0 || posY > 100) return { ok: false, error: "La ubicación debe estar entre 0 y 100" };
  const shape = String(i.shape ?? "SQUARE");
  if (shape !== "SQUARE" && shape !== "ROUND" && shape !== "RECT") return { ok: false, error: "Forma de mesa no válida" };
  return { ok: true, name, zone, capacity, posX, posY, shape };
}

/** Etiqueta de la cuenta según el servicio. */
export const tabLabel = (kind: ServiceKind, tableName: string | null, number: number, customer: string | null) =>
  kind === "TABLE" ? `Mesa ${tableName ?? ""}`.trim() : `${SERVICE_LABEL[kind]} #${number}${customer ? ` · ${customer}` : ""}`;

/** Minutos desde `since` hasta `now` (para mostrar la espera en cocina). */
export const waitMinutes = (since: Date, now = new Date()) => Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60000));
/** Color de urgencia en cocina: verde < 10 min, ámbar < 20, rojo después. */
export const urgency = (minutes: number): "ok" | "warn" | "late" => (minutes < 10 ? "ok" : minutes < 20 ? "warn" : "late");

// ---------- Cola simplificada (V2-17) ----------
// La cola principal ya no muestra el embudo «confirmado → en preparación → listo»: son 2 listas. Los estados de la base NO cambian (sin migración);
// esto es solo cómo se agrupan y cómo se despacha.
export type QueueLane = "QR" | "QUEUE";
export const QUEUE_TITLE: Record<QueueLane, string> = { QR: "Pedidos QR", QUEUE: "Tomados / en cola" };
/** Lista de la cola en la que va una comanda: los QR por confirmar, o los ya aceptados (tomados por la moza o QR confirmados) hasta despacharlos. */
export const laneOf = (s: OrderStatus): QueueLane | null => (s === "RECEIVED" ? "QR" : s === "CONFIRMED" || s === "PREPARING" || s === "READY" ? "QUEUE" : null);
export const canDispatch = (s: OrderStatus) => laneOf(s) === "QUEUE";
/** Pasos que faltan, en orden, para llevar una comanda aceptada a «entregada» (se registran todos: el historial y los reportes siguen completos). */
export function dispatchSteps(from: OrderStatus): OrderStatus[] {
  if (!canDispatch(from)) return [];
  const out: OrderStatus[] = [];
  for (let s = NEXT[from]; s; s = NEXT[s]) out.push(s);
  return out;
}
/** Etiqueta corta para el personal (sin el embudo intermedio). */
export const SIMPLE_LABEL: Record<OrderStatus, string> = { RECEIVED: "QR por confirmar", CONFIRMED: "En cola", PREPARING: "En cola", READY: "En cola", DELIVERED: "Despachado", CANCELLED: "Cancelado" };

/** Leyenda indispensable del mapa: libre, ocupada o pide la cuenta. */
export type SimpleTableState = "FREE" | "OCCUPIED" | "BILL";
export const SIMPLE_TABLE_STATES: SimpleTableState[] = ["FREE", "OCCUPIED", "BILL"];
export const SIMPLE_TABLE_LABEL: Record<SimpleTableState, string> = { FREE: "Disponible", OCCUPIED: "Ocupada", BILL: "Pide la cuenta" };
export const simpleTableState = (s: TableState): SimpleTableState => (s === "FREE" ? "FREE" : s === "BILL_REQUESTED" ? "BILL" : "OCCUPIED");
