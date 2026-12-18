-- Reversión MANUAL de 0030_workshops. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas y el código anterior a la V2-5 está desplegado (las migraciones son aditivas: para volver al código anterior NO hace falta revertir).
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
DROP TABLE "WorkshopProgress";
DROP TABLE "WorkshopAttendance";
DROP TABLE "WorkshopEnrollment";
DROP TABLE "WorkshopSession";
DROP TABLE "WorkshopSlot";
DROP TABLE "Workshop";
DELETE FROM "_app_migrations" WHERE "name" = '0030_workshops';
