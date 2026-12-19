-- Reversión MANUAL de 0035_ux_comercial. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas: sin ellas el plano vuelve a la posición 0–100 % de cada mesa y el sistema a la apariencia de PequesSaaS.
-- Antes: hacer una copia de la base (ver docs/RECUPERACION_TURSO.md).
DROP TABLE "TenantBranding";
DROP TABLE "DiningTableLayout";
DROP TABLE "FloorPlan";
DELETE FROM "_app_migrations" WHERE "name" = '0035_ux_comercial';
