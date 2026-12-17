-- Reversión MANUAL de 0026_ludoteca_v2. No la aplica ningún script automáticamente.
-- Úsala solo si no hay datos que conservar en estas 8 tablas y el código anterior a la V2-1 está desplegado
-- (las migraciones son aditivas: para volver al código anterior NO hace falta revertir).
-- Antes: hacer una copia del archivo/base (ver docs/ENSAYO_0026.md, «Recuperación»).
DROP TABLE "PlayCapacityException";
DROP TABLE "PlayCapacityRule";
DROP TABLE "PlayCapacitySettings";
DROP TABLE "PlaySessionZone";
DROP TABLE "PlayZone";
DROP TABLE "PlaygroundTicket";
DROP TABLE "PlaygroundTicketSettings";
DROP TABLE "PlaygroundOverageRule";
DELETE FROM "_app_migrations" WHERE "name" = '0026_ludoteca_v2';
