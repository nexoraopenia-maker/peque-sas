-- Reversión MANUAL de 0034_account_move_hardening. No la aplica ningún script automáticamente.
-- Restaura el texto EXACTO del disparador "AccountLine_move_logged" tal como lo crea la 0028. No toca datos.
DROP TRIGGER "AccountLine_move_logged";
CREATE TRIGGER "AccountLine_move_logged" BEFORE UPDATE OF "accountId" ON "AccountLine" WHEN NEW."accountId" <> OLD."accountId" AND (OLD."voidedAt" IS NOT NULL OR (SELECT "status" FROM "Account" WHERE "id" = OLD."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN' OR (SELECT "status" FROM "Account" WHERE "id" = NEW."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN' OR NOT EXISTS (SELECT 1 FROM "AccountMove" m WHERE m."tenantId" = OLD."tenantId" AND m."lineId" = OLD."id" AND m."fromAccountId" = OLD."accountId" AND m."toAccountId" = NEW."accountId"))
BEGIN SELECT RAISE(ABORT, 'Un cargo solo cambia de cuenta entre cuentas abiertas, sin estar anulado y con su registro de movimiento'); END;
DELETE FROM "_app_migrations" WHERE "name" = '0034_account_move_hardening';
