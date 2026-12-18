import { ALL_PERMISSIONS, type Permission } from "./permissions";

/** Etiquetas y agrupación de los permisos para la pantalla de permisos por usuario. Una prueba exige que todo permiso nuevo tenga etiqueta y grupo. */
export const PERMISSION_LABEL: Record<Permission, string> = {
  "dashboard:view": "Ver el panel principal",
  "families:read": "Ver familias y menores", "families:write": "Crear y editar familias y menores",
  "cash:use": "Usar la caja y cobrar", "cash:authorize": "Autorizar operaciones de caja (devoluciones, retiros, anulaciones)",
  "reservations:read": "Ver reservas", "reservations:write": "Crear y editar reservas", "refunds:manage": "Gestionar devoluciones de reservas",
  "playground:use": "Operar la ludoteca (ingresos y salidas)", "playground:extend": "Ampliar el tiempo de un menor", "capacity:override": "Autorizar excepciones de aforo",
  "teacherboard:use": "Usar la pizarra de la guardería",
  "whatsapp:use": "Atender la bandeja de WhatsApp", "whatsapp:configure": "Configurar WhatsApp y el chatbot",
  "automations:manage": "Gestionar automatizaciones",
  "incidents:view": "Ver y registrar incidencias y retiros",
  "settings:manage": "Configuración general del establecimiento", "settings:limited": "Configuración operativa limitada (tarifas, espacios)",
  "users:manage": "Gestionar trabajadores",
  "inventory:manage": "Gestionar inventario, recetas y compras",
  "daycare:manage": "Gestionar matrículas y fichas de guardería", "daycare:attendance": "Registrar asistencia de guardería",
  "coupons:view": "Ver cupones y promociones", "coupons:manage": "Gestionar cupones y promociones", "marketing:manage": "Gestionar marketing y campañas", "loyalty:configure": "Configurar puntos de fidelización",
  "expenses:record": "Registrar gastos", "expenses:manage": "Gestionar y aprobar gastos",
  "reports:view": "Ver y exportar reportes",
  "sunat:issue": "Emitir comprobantes electrónicos", "sunat:manage": "Gestionar comprobantes (notas, reenvíos, configuración)",
  "pos:use": "Tomar pedidos en cafetería y mesas", "pos:manage": "Gestionar el POS (mesas, medios de pago, carta)", "pos:authorize": "Autorizar cancelaciones de comandas", "kitchen:use": "Usar la pantalla de cocina",
  "menu:manage": "Gestionar la carta digital (QR, platos, configuradores y pedidos desde el celular)",
  "memberships:sell": "Vender y cobrar membresías", "memberships:manage": "Gestionar planes y membresías",
  "workshops:manage": "Gestionar talleres", "workshops:enroll": "Inscribir niños en talleres", "workshops:run": "Tomar asistencia y registrar progreso en talleres",
};

export type PermissionGroup = { key: string; label: string; permissions: Permission[] };
export const PERMISSION_GROUPS: PermissionGroup[] = [
  { key: "core", label: "Panel y familias", permissions: ["dashboard:view", "families:read", "families:write", "incidents:view"] },
  { key: "cash", label: "Caja y finanzas", permissions: ["cash:use", "cash:authorize", "expenses:record", "expenses:manage", "reports:view", "sunat:issue", "sunat:manage"] },
  { key: "playground", label: "Ludoteca", permissions: ["playground:use", "playground:extend", "capacity:override"] },
  { key: "daycare", label: "Guardería", permissions: ["daycare:manage", "daycare:attendance", "teacherboard:use"] },
  { key: "reservations", label: "Reservas y eventos", permissions: ["reservations:read", "reservations:write", "refunds:manage"] },
  { key: "pos", label: "Cafetería y cocina", permissions: ["pos:use", "pos:manage", "pos:authorize", "kitchen:use", "menu:manage", "inventory:manage"] },
  { key: "memberships", label: "Membresías y talleres", permissions: ["memberships:sell", "memberships:manage", "workshops:manage", "workshops:enroll", "workshops:run"] },
  { key: "marketing", label: "Marketing", permissions: ["coupons:view", "coupons:manage", "marketing:manage", "loyalty:configure"] },
  { key: "whatsapp", label: "WhatsApp y automatizaciones", permissions: ["whatsapp:use", "whatsapp:configure", "automations:manage"] },
  { key: "admin", label: "Administración", permissions: ["settings:manage", "settings:limited", "users:manage"] },
];
export const groupedPermissions = () => PERMISSION_GROUPS.flatMap((g) => g.permissions);
export const unlabeledPermissions = () => ALL_PERMISSIONS.filter((p) => !PERMISSION_LABEL[p] || !groupedPermissions().includes(p));
