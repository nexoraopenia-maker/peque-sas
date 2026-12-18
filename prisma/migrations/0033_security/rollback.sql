-- Reversión MANUAL de 0033_security. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas. Al quitar UserPermission los usuarios vuelven a tener exactamente los permisos de su rol.
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
DROP TABLE "AuditDiff";
DROP TABLE "UserPermission";
DELETE FROM "_app_migrations" WHERE "name" = '0033_security';
