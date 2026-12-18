-- Reversión MANUAL de 0029_memberships. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas y el código anterior a la V2-4 está desplegado (las migraciones son aditivas: para volver al código anterior NO hace falta revertir).
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
DROP TABLE "FrequencyRule";
DROP TABLE "LoyaltyRewardRedemption";
DROP TABLE "LoyaltyReward";
DROP TABLE "MembershipLedger";
DROP TABLE "MembershipChild";
DROP TABLE "Membership";
DROP TABLE "MembershipPlan";
DELETE FROM "_app_migrations" WHERE "name" = '0029_memberships';
