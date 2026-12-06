-- Fase 3: módulos habilitables por cliente (aditiva; no borra ni cambia lo que cada cliente tiene hoy).
-- Antes solo había 4 claves (PLAYGROUND, DAYCARE, WHATSAPP, SUNAT) y el resto del producto estaba disponible para todos. Para que NINGÚN cliente
-- existente pierda acceso, se agregan las claves nuevas equivalentes a lo que hoy puede usar:
--   RESERVATIONS, INVENTORY, EXPENSES, MARKETING, PARENT_PORTAL, STAFF: estaban disponibles para todos.
--   TEACHER_BOARD y SUBSCRIPTIONS: estaban atadas al módulo DAYCARE.
--   REPORTS: según la bandera del plan (reportsEnabled); AUTOMATIONS: según la bandera del plan (automationsEnabled) y tener WHATSAPP.
-- Es idempotente: solo agrega una clave si aún no está. Se aplica a Tenant (lo que el cliente tiene) y a Plan (lo que el plan incluye).
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'RESERVATIONS') WHERE NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'RESERVATIONS');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'INVENTORY') WHERE NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'INVENTORY');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'EXPENSES') WHERE NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'EXPENSES');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'MARKETING') WHERE NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'MARKETING');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'PARENT_PORTAL') WHERE NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'PARENT_PORTAL');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'STAFF') WHERE NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'STAFF');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'TEACHER_BOARD') WHERE EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'DAYCARE') AND NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'TEACHER_BOARD');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'SUBSCRIPTIONS') WHERE EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'DAYCARE') AND NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'SUBSCRIPTIONS');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'REPORTS') WHERE "Plan"."reportsEnabled" = 1 AND NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'REPORTS');
UPDATE "Plan" SET "modules" = json_insert("modules", '$[#]', 'AUTOMATIONS') WHERE "Plan"."automationsEnabled" = 1 AND EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'WHATSAPP') AND NOT EXISTS (SELECT 1 FROM json_each("Plan"."modules") WHERE "value" = 'AUTOMATIONS');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'RESERVATIONS') WHERE NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'RESERVATIONS');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'INVENTORY') WHERE NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'INVENTORY');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'EXPENSES') WHERE NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'EXPENSES');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'MARKETING') WHERE NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'MARKETING');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'PARENT_PORTAL') WHERE NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'PARENT_PORTAL');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'STAFF') WHERE NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'STAFF');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'TEACHER_BOARD') WHERE EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'DAYCARE') AND NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'TEACHER_BOARD');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'SUBSCRIPTIONS') WHERE EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'DAYCARE') AND NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'SUBSCRIPTIONS');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'REPORTS') WHERE EXISTS (SELECT 1 FROM "Plan" p WHERE p."id" = "Tenant"."planId" AND p."reportsEnabled" = 1) AND NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'REPORTS');
UPDATE "Tenant" SET "modules" = json_insert("modules", '$[#]', 'AUTOMATIONS') WHERE EXISTS (SELECT 1 FROM "Plan" p WHERE p."id" = "Tenant"."planId" AND p."automationsEnabled" = 1) AND EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'WHATSAPP') AND NOT EXISTS (SELECT 1 FROM json_each("Tenant"."modules") WHERE "value" = 'AUTOMATIONS');
