-- Reversión MANUAL de 0031_menu_qr. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas y el código anterior a la V2-6 está desplegado (las migraciones son aditivas: para volver al código anterior NO hace falta revertir).
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
DROP TABLE "AccountLineOption";
DROP TABLE "PosOrderItemOption";
DROP TABLE "MenuConflict";
DROP TABLE "MenuOption";
DROP TABLE "MenuGroup";
DROP TABLE "MenuProduct";
DROP TABLE "MenuSettings";
DELETE FROM "_app_migrations" WHERE "name" = '0031_menu_qr';
