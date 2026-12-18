-- 0034: endurece el disparador "AccountLine_move_logged" que creó la 0028 (la 0028 NO se modifica: conserva su huella aprobada).
-- Problema: la versión de la 0028 comparaba «(SELECT "status" FROM "Account" WHERE …) <> 'OPEN'». Si la cuenta NO existe en el establecimiento del cargo (por ejemplo, es de OTRO establecimiento) la subconsulta
-- devuelve NULL, «NULL <> 'OPEN'» no es verdadero y, con las claves foráneas desactivadas a propósito, el disparador no frenaba el movimiento. Con ellas activadas (Turso) ya lo impedía la clave compuesta.
-- Corrección: cada cuenta se exige con NOT EXISTS (… AND status = 'OPEN'), sin lógica de tres valores: no existir en el establecimiento del cargo o no estar abierta rechaza el movimiento.
-- Cambia SOLO esas dos comprobaciones (origen y destino). Se conservan idénticas la condición NEW <> OLD, el cargo anulado, el registro previo en AccountMove y el mensaje. No toca datos ni tablas.
-- Depende de la 0028. Reversión: rollback.sql restaura el texto exacto del disparador de la 0028.

DROP TRIGGER "AccountLine_move_logged";

CREATE TRIGGER "AccountLine_move_logged" BEFORE UPDATE OF "accountId" ON "AccountLine" WHEN NEW."accountId" <> OLD."accountId" AND (OLD."voidedAt" IS NOT NULL OR NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = OLD."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN') OR NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = NEW."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN') OR NOT EXISTS (SELECT 1 FROM "AccountMove" m WHERE m."tenantId" = OLD."tenantId" AND m."lineId" = OLD."id" AND m."fromAccountId" = OLD."accountId" AND m."toAccountId" = NEW."accountId"))
BEGIN SELECT RAISE(ABORT, 'Un cargo solo cambia de cuenta entre cuentas abiertas, sin estar anulado y con su registro de movimiento'); END;
