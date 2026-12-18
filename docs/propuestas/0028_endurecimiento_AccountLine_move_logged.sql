-- PROPUESTA (NO aplicada, NO forma parte de prisma/migrations): endurecer el disparador "AccountLine_move_logged" de la 0028.
-- Problema: la versión aprobada usa «(SELECT "status" FROM "Account" WHERE …) <> 'OPEN'». Si la cuenta de destino NO existe en ese establecimiento (p. ej. es de OTRO
-- establecimiento) la subconsulta devuelve NULL, «NULL <> 'OPEN'» no es verdadero y, con las claves foráneas DESACTIVADAS explícitamente (por defecto están activadas), el disparador no frena el movimiento.
-- En Turso las claves foráneas se imponen (clave compuesta (tenantId, accountId)) y lo impiden; esta propuesta lo impide TAMBIÉN en el propio disparador.
-- Corrección: sin lógica de tres valores. Cada cuenta se exige con «NOT EXISTS (… id = cuenta AND tenantId = el del cargo AND status = 'OPEN')»: si no existe en el
-- establecimiento del cargo, o no está abierta, el movimiento se rechaza. El resto de condiciones (cargo anulado, registro previo en AccountMove) queda IGUAL.
--
-- Opciones (decide el propietario):
--   A) Dejarlo como está: protegido por la clave foránea en Turso. Riesgo residual bajo.
--   B) Enmendar la 0028 ANTES de su primera aplicación (nunca se aplicó en producción): cambia su huella, obliga a regenerar el manifiesto aprobado y repetir los ensayos.
--   C) Una migración nueva 0034 con este reemplazo (la 0028 queda intacta; se aplica después).
-- Huellas y diferencias: docs/AUDITORIA_0028.md §6 y docs/evidencia/propuesta-0028.json (las comprueba tests/migration-0028-triggers.test.ts).

DROP TRIGGER "AccountLine_move_logged";

CREATE TRIGGER "AccountLine_move_logged" BEFORE UPDATE OF "accountId" ON "AccountLine" WHEN NEW."accountId" <> OLD."accountId" AND (OLD."voidedAt" IS NOT NULL OR NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = OLD."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN') OR NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = NEW."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN') OR NOT EXISTS (SELECT 1 FROM "AccountMove" m WHERE m."tenantId" = OLD."tenantId" AND m."lineId" = OLD."id" AND m."fromAccountId" = OLD."accountId" AND m."toAccountId" = NEW."accountId"))
BEGIN SELECT RAISE(ABORT, 'Un cargo solo cambia de cuenta entre cuentas abiertas, sin estar anulado y con su registro de movimiento'); END;
