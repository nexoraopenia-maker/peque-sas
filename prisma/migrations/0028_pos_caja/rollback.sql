-- Reversión MANUAL de 0028_pos_caja. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas y el código anterior a la V2-3 está desplegado (las migraciones son aditivas: para volver al código anterior NO hace falta revertir).
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
-- Un cargo que se movió de cuenta con la V2-3 queda en la cuenta a la que se movió (el disparador original no lo impide al restaurarse).
DROP TRIGGER "AccountLine_move_logged";
DROP TRIGGER "AccountLine_immutable";
CREATE TRIGGER "AccountLine_immutable" BEFORE UPDATE OF "tenantId","accountId","kind","productId","description","quantity","unitPriceCents","totalCents","included","idempotencyKey","createdById","createdAt" ON "AccountLine"
BEGIN SELECT RAISE(ABORT, 'Un cargo de cuenta no se edita: anúlalo y vuelve a cargarlo'); END;
DROP TABLE "AccountMove";
DROP TABLE "PosOrderEvent";
DROP TABLE "PosOrderItem";
DROP TABLE "PosOrder";
DROP TABLE "TabInfo";
DROP TABLE "DiningTable";
DROP TABLE "SaleRefund";
DROP TABLE "CashMovement";
DROP TABLE "ProductArea";
DROP TABLE "SaleArea";
DROP TABLE "SalePayment";
DROP TABLE "PaymentMethodConfig";
DELETE FROM "_app_migrations" WHERE "name" = '0028_pos_caja';
