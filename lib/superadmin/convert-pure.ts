import { DEMO_PRODUCTS } from "./pure";

// Qué es «dato ficticio» de una demo (lógica pura). La siembra de demos (lib/superadmin/demo.ts) marca lo que crea de forma reconocible:
//   familias: nombres terminados en « (demo)» y DNI 0000nnnn · productos: SKU y nombre del catálogo de ejemplo · usuarios: @demo.example.test.
// Se exigen VARIAS marcas a la vez para no borrar jamás algo real que se parezca (p. ej. una persona real llamada «… (demo)» sin ese DNI).
export const DEMO_EMAIL_DOMAIN = "@demo.example.test";
export const isDemoGuardian = (g: { fullName: string; dni: string | null }) => g.fullName.endsWith(" (demo)") && /^0000\d{4}$/.test(g.dni ?? "");
export const isDemoChildName = (name: string) => name.endsWith(" (demo)");
export const isDemoProduct = (p: { sku: string | null; name: string }) => DEMO_PRODUCTS.some((d) => d.sku === p.sku && d.name === p.name);
export const isDemoStaff = (u: { email: string; role: string }) => u.role !== "OWNER" && u.role !== "SUPERADMIN" && u.email.toLowerCase().endsWith(DEMO_EMAIL_DOMAIN);

/**
 * Tablas con clave foránea hacia lo que se borra al convertir una demo y que el borrado cubre explícitamente. Una prueba compara esta lista con el
 * esquema real (PRAGMA foreign_key_list): si aparece una tabla nueva que apunta a menores, apoderados, productos, sesiones, matrículas o reservas
 * y no está aquí, la prueba falla (así no se rompe la conversión sin darse cuenta).
 */
export const PURGE_COVERAGE: Record<string, string[]> = {
  Child: ["WorkshopEnrollment", "WorkshopAttendance", "WorkshopProgress", "MembershipChild", "ChildGuardian", "PlaygroundSession", "AuthorizedPickup", "PlaygroundIncident", "Enrollment", "DaycareAttendance", "DaycareLog", "DaycareIncident", "DaycareNotification", "DaycareProfile", "PrepaidLedger"],
  Guardian: ["Membership", "LoyaltyRewardRedemption", "ChildGuardian", "ParentAccessCode", "LoyaltyLedger", "ConsentEvent", "CampaignRecipient"],
  Product: ["StockMovement", "PlaygroundConsumption", "ProductDetail", "ProductPriceChange", "Recipe", "RecipeItem", "StockConsumption", "PurchaseItem", "ProductArea", "PosOrderItem", "MenuProduct", "MenuGroup", "MenuOption"],
  StockMovement: ["StockMovementDetail"],
  Recipe: ["RecipeItem"],
  Purchase: ["PurchaseItem"],
  PlaygroundSession: ["PlaygroundConsumption", "PlaygroundExtension", "PlaygroundTicket", "PlaySessionZone"],
  Enrollment: ["DaycareAttendance", "DaycareInvoice"],
  Reservation: ["ReservationChecklistItem", "ReservationLine", "ReservationStaff", "ReservationKitUse"],
  Membership: ["MembershipChild", "MembershipLedger"],
  Workshop: ["WorkshopSlot", "WorkshopSession", "WorkshopEnrollment", "WorkshopProgress"],
  WorkshopSession: ["WorkshopAttendance"],
  WorkshopEnrollment: ["WorkshopAttendance"],
  PosOrderItem: ["PosOrderItemOption"],
  AccountLine: ["AccountLineOption"],
  MenuGroup: ["MenuOption"],
  MenuOption: ["MenuConflict"],
  Sale: ["SaleItem", "SalePayment", "SaleArea", "SaleRefund"],
};
export type PurgeCounts = { families: number; children: number; products: number; staff: number; activity: number };

/** Tablas con clave foránea hacia User que `convertDemoToReal` revisa antes de borrar un usuario de ejemplo (una prueba la compara con el esquema). AuditLog se anula sola (SET NULL). */
export const USER_REF_TABLES = ["StockMovement", "PlaygroundSession", "AuthorizedPickup", "PlaygroundIncident", "PlaygroundExtension", "UserInvite", "Impersonation", "CashMovement", "SaleRefund", "Membership", "MembershipLedger", "LoyaltyRewardRedemption", "Workshop", "WorkshopEnrollment", "WorkshopAttendance", "WorkshopProgress", "UserPermission"];
export const USER_REF_IGNORED = ["AuditLog"];
