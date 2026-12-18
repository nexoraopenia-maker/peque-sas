/**
 * Qué impide DESHACER una importación: si algo ya usa lo importado (una sesión de ludoteca, una matrícula, una venta, una reserva, puntos, consentimientos…)
 * deshacer se rechaza entero (todo o nada) y se explica qué lo usa. Una prueba compara estas listas con las claves foráneas REALES del esquema:
 * si se añade una tabla que apunta a un menor o a un apoderado, la prueba falla hasta que se incluya aquí.
 */
export type Dependent = { delegate: string; label: string; column: string };

// Con clave foránea hacia Child (la prueba lo verifica contra el esquema) + referencias por valor sin clave foránea
export const CHILD_DEPENDENTS: Dependent[] = [
  { delegate: "playgroundSession", label: "sesiones de ludoteca", column: "childId" },
  { delegate: "authorizedPickup", label: "personas autorizadas a recoger", column: "childId" },
  { delegate: "playgroundIncident", label: "incidencias de ludoteca", column: "childId" },
  { delegate: "enrollment", label: "matrículas de guardería", column: "childId" },
  { delegate: "daycareAttendance", label: "asistencias de guardería", column: "childId" },
  { delegate: "daycareLog", label: "registros del día de guardería", column: "childId" },
  { delegate: "daycareIncident", label: "incidencias de guardería", column: "childId" },
  { delegate: "daycareNotification", label: "novedades para padres", column: "childId" },
  { delegate: "daycareProfile", label: "fichas médicas", column: "childId" },
  { delegate: "prepaidLedger", label: "movimientos de cuponera", column: "childId" },
  { delegate: "sale", label: "ventas", column: "childId" },
  { delegate: "reservation", label: "reservas", column: "childId" },
  { delegate: "daycareInvoice", label: "mensualidades", column: "childId" },
  { delegate: "membershipChild", label: "membresías", column: "childId" },
  { delegate: "workshopEnrollment", label: "inscripciones a talleres", column: "childId" },     // tablas de la migración 0030 (ver LATE_TABLES)
  { delegate: "workshopAttendance", label: "asistencias a talleres", column: "childId" },
  { delegate: "workshopProgress", label: "notas de progreso de talleres", column: "childId" },                // tabla de la migración 0029 (ver LATE_TABLES)
];
export const CHILD_OPTIONAL_DEPENDENTS: Dependent[] = [{ delegate: "pickupEvent", label: "retiros registrados", column: "childId" }];   // tabla de la migración 0022
export const CHILD_FK_TABLES = ["PlaygroundSession", "AuthorizedPickup", "PlaygroundIncident", "Enrollment", "DaycareAttendance", "DaycareLog", "DaycareIncident", "DaycareNotification", "DaycareProfile", "PrepaidLedger", "MembershipChild", "WorkshopEnrollment", "WorkshopAttendance", "WorkshopProgress"];

export const GUARDIAN_DEPENDENTS: Dependent[] = [
  { delegate: "parentAccessCode", label: "códigos de acceso al portal", column: "guardianId" },
  { delegate: "loyaltyLedger", label: "movimientos de puntos", column: "guardianId" },
  { delegate: "consentEvent", label: "consentimientos registrados", column: "guardianId" },
  { delegate: "campaignRecipient", label: "campañas", column: "guardianId" },
  { delegate: "membership", label: "membresías", column: "guardianId" },
  { delegate: "loyaltyRewardRedemption", label: "canjes de recompensas", column: "guardianId" },
];
export const GUARDIAN_FK_TABLES = ["ParentAccessCode", "LoyaltyLedger", "ConsentEvent", "CampaignRecipient", "Membership", "LoyaltyRewardRedemption"];
/** Delegados de tablas de migraciones posteriores: se consultan solo si la tabla existe (antes de migrar no hay nada que revisar). */
export const LATE_TABLES: Record<string, string> = { workshopEnrollment: "WorkshopEnrollment", workshopAttendance: "WorkshopAttendance", workshopProgress: "WorkshopProgress", membershipChild: "MembershipChild", membership: "Membership", loyaltyRewardRedemption: "LoyaltyRewardRedemption" };
// ChildGuardian apunta a ambos y se trata aparte (los vínculos del propio lote se borran con él; uno añadido después bloquea)
