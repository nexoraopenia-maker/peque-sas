-- V2-4 Membresías, paquetes y fidelización: planes configurables, membresías por niño con saldo de visitas/minutos/crédito, historial de uso inmutable,
-- catálogo de recompensas canjeables con puntos y reglas de beneficio por frecuencia.
-- Migración ADITIVA: solo tablas nuevas; NO se añaden columnas a Sale, Child, Guardian, PrepaidPackage ni a ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

-- Plan de membresía o paquete. Un paquete (5 horas, 10 visitas, familiar, combinado con cafetería) es un plan con saldo y sin vencimiento obligatorio.
CREATE TABLE "MembershipPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'CUSTOM',
    "priceCents" INTEGER NOT NULL,
    "durationDays" INTEGER,
    "visitsIncluded" INTEGER,
    "minutesIncluded" INTEGER,
    "minutesPerVisit" INTEGER,
    "productCreditCents" INTEGER,
    "discountPercent" INTEGER NOT NULL DEFAULT 0,
    "maxChildren" INTEGER NOT NULL DEFAULT 1,
    "shareable" BOOLEAN NOT NULL DEFAULT false,
    "weekdays" TEXT,
    "benefits" TEXT,
    "restrictions" TEXT,
    "renewable" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MembershipPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MembershipPlan_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 60),
    CONSTRAINT "MembershipPlan_kind_check" CHECK ("kind" IN ('WEEKLY','MONTHLY','FAMILY','PREMIUM','HOURS','VISITS','COMBO','CUSTOM')),
    CONSTRAINT "MembershipPlan_price_check" CHECK ("priceCents" BETWEEN 0 AND 100000000),
    CONSTRAINT "MembershipPlan_duration_check" CHECK ("durationDays" IS NULL OR "durationDays" BETWEEN 1 AND 3650),
    CONSTRAINT "MembershipPlan_balances_check" CHECK (("visitsIncluded" IS NULL OR "visitsIncluded" BETWEEN 1 AND 100000) AND ("minutesIncluded" IS NULL OR "minutesIncluded" BETWEEN 1 AND 10000000) AND ("minutesPerVisit" IS NULL OR "minutesPerVisit" BETWEEN 1 AND 1440) AND ("productCreditCents" IS NULL OR "productCreditCents" BETWEEN 1 AND 100000000)),
    CONSTRAINT "MembershipPlan_discount_check" CHECK ("discountPercent" BETWEEN 0 AND 100),
    CONSTRAINT "MembershipPlan_children_check" CHECK ("maxChildren" BETWEEN 1 AND 20),
    CONSTRAINT "MembershipPlan_weekdays_check" CHECK ("weekdays" IS NULL OR (length("weekdays") BETWEEN 1 AND 13 AND "weekdays" NOT GLOB '*[^0-6,]*')),
    CONSTRAINT "MembershipPlan_text_check" CHECK (("benefits" IS NULL OR length("benefits") <= 500) AND ("restrictions" IS NULL OR length("restrictions") <= 500))
);

CREATE UNIQUE INDEX "MembershipPlan_tenantId_id_key" ON "MembershipPlan"("tenantId","id");
CREATE UNIQUE INDEX "MembershipPlan_tenantId_name_key" ON "MembershipPlan"("tenantId","name");

-- Membresía vendida. Guarda una COPIA de las condiciones del plan al venderla (editar el plan después no cambia lo ya vendido).
-- Los saldos (NULL = sin límite en ese concepto) se descuentan con sentencias condicionadas y nunca quedan negativos; el historial es el libro MembershipLedger.
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "planKind" TEXT NOT NULL,
    "guardianId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "startsOn" TEXT NOT NULL,
    "endsOn" TEXT,
    "visitsLeft" INTEGER,
    "minutesLeft" INTEGER,
    "creditLeftCents" INTEGER,
    "minutesPerVisit" INTEGER,
    "discountPercent" INTEGER NOT NULL DEFAULT 0,
    "weekdays" TEXT,
    "shareable" BOOLEAN NOT NULL DEFAULT false,
    "maxChildren" INTEGER NOT NULL DEFAULT 1,
    "priceCents" INTEGER NOT NULL,
    "saleId" TEXT,
    "renewedFromId" TEXT,
    "autoRenew" BOOLEAN NOT NULL DEFAULT false,
    "cancelledAt" DATETIME,
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Membership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Membership_plan_fkey" FOREIGN KEY ("tenantId","planId") REFERENCES "MembershipPlan" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Membership_guardian_fkey" FOREIGN KEY ("tenantId","guardianId") REFERENCES "Guardian" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Membership_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Membership_status_check" CHECK ("status" IN ('PENDING','ACTIVE','CANCELLED')),
    CONSTRAINT "Membership_dates_check" CHECK ("startsOn" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND ("endsOn" IS NULL OR ("endsOn" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND "endsOn" >= "startsOn"))),
    CONSTRAINT "Membership_balances_check" CHECK (("visitsLeft" IS NULL OR "visitsLeft" >= 0) AND ("minutesLeft" IS NULL OR "minutesLeft" >= 0) AND ("creditLeftCents" IS NULL OR "creditLeftCents" >= 0)),
    CONSTRAINT "Membership_discount_check" CHECK ("discountPercent" BETWEEN 0 AND 100),
    CONSTRAINT "Membership_price_check" CHECK ("priceCents" >= 0),
    CONSTRAINT "Membership_cancel_check" CHECK ("status" <> 'CANCELLED' OR ("cancelledAt" IS NOT NULL AND "cancelReason" IS NOT NULL AND length(trim("cancelReason")) >= 3))
);

CREATE UNIQUE INDEX "Membership_tenantId_id_key" ON "Membership"("tenantId","id");
CREATE INDEX "Membership_tenantId_status_endsOn_idx" ON "Membership"("tenantId","status","endsOn");
CREATE INDEX "Membership_tenantId_guardianId_idx" ON "Membership"("tenantId","guardianId");

-- Niños cubiertos por una membresía (varios si el plan es familiar o compartible)
CREATE TABLE "MembershipChild" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MembershipChild_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MembershipChild_membership_fkey" FOREIGN KEY ("tenantId","membershipId") REFERENCES "Membership" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MembershipChild_child_fkey" FOREIGN KEY ("tenantId","childId") REFERENCES "Child" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "MembershipChild_tenantId_membershipId_childId_key" ON "MembershipChild"("tenantId","membershipId","childId");
CREATE INDEX "MembershipChild_tenantId_childId_idx" ON "MembershipChild"("tenantId","childId");

-- Libro de la membresía (inmutable): compra, renovación, uso, ajuste y cancelación. Una sesión de ludoteca solo puede descontar UNA vez (índice único).
CREATE TABLE "MembershipLedger" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "visitsDelta" INTEGER NOT NULL DEFAULT 0,
    "minutesDelta" INTEGER NOT NULL DEFAULT 0,
    "creditDelta" INTEGER NOT NULL DEFAULT 0,
    "visitsAfter" INTEGER,
    "minutesAfter" INTEGER,
    "creditAfter" INTEGER,
    "childId" TEXT,
    "playgroundSessionId" TEXT,
    "saleId" TEXT,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MembershipLedger_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MembershipLedger_membership_fkey" FOREIGN KEY ("tenantId","membershipId") REFERENCES "Membership" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MembershipLedger_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MembershipLedger_type_check" CHECK ("type" IN ('PURCHASE','RENEWAL','USE','ADJUST','CANCEL')),
    CONSTRAINT "MembershipLedger_note_check" CHECK ("note" IS NULL OR length("note") <= 200)
);

CREATE UNIQUE INDEX "MembershipLedger_session_once_key" ON "MembershipLedger"("tenantId","membershipId","playgroundSessionId","type");
CREATE INDEX "MembershipLedger_tenantId_membershipId_createdAt_idx" ON "MembershipLedger"("tenantId","membershipId","createdAt");

-- Recompensas canjeables con puntos de fidelización (minutos de ludoteca para un menor o un cupón de descuento)
CREATE TABLE "LoyaltyReward" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "pointsCost" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "validDays" INTEGER NOT NULL DEFAULT 30,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LoyaltyReward_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LoyaltyReward_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 60),
    CONSTRAINT "LoyaltyReward_desc_check" CHECK ("description" IS NULL OR length("description") <= 200),
    CONSTRAINT "LoyaltyReward_cost_check" CHECK ("pointsCost" BETWEEN 1 AND 1000000),
    CONSTRAINT "LoyaltyReward_kind_check" CHECK ("kind" IN ('MINUTES','COUPON_PERCENT','COUPON_FIXED')),
    CONSTRAINT "LoyaltyReward_value_check" CHECK ("value" > 0 AND ("kind" <> 'COUPON_PERCENT' OR "value" <= 100) AND ("kind" <> 'MINUTES' OR "value" <= 1440)),
    CONSTRAINT "LoyaltyReward_valid_check" CHECK ("validDays" BETWEEN 1 AND 365)
);

CREATE UNIQUE INDEX "LoyaltyReward_tenantId_id_key" ON "LoyaltyReward"("tenantId","id");
CREATE UNIQUE INDEX "LoyaltyReward_tenantId_name_key" ON "LoyaltyReward"("tenantId","name");

-- Canjes de recompensas (inmutable): quién, qué, cuántos puntos y qué se entregó
CREATE TABLE "LoyaltyRewardRedemption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "rewardId" TEXT NOT NULL,
    "rewardName" TEXT NOT NULL,
    "guardianId" TEXT NOT NULL,
    "childId" TEXT,
    "pointsSpent" INTEGER NOT NULL,
    "resultKind" TEXT NOT NULL,
    "resultRef" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LoyaltyRewardRedemption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LoyaltyRewardRedemption_reward_fkey" FOREIGN KEY ("tenantId","rewardId") REFERENCES "LoyaltyReward" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LoyaltyRewardRedemption_guardian_fkey" FOREIGN KEY ("tenantId","guardianId") REFERENCES "Guardian" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LoyaltyRewardRedemption_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LoyaltyRewardRedemption_points_check" CHECK ("pointsSpent" > 0),
    CONSTRAINT "LoyaltyRewardRedemption_result_check" CHECK ("resultKind" IN ('MINUTES','COUPON'))
);

CREATE UNIQUE INDEX "LoyaltyRewardRedemption_tenantId_idempotencyKey_key" ON "LoyaltyRewardRedemption"("tenantId","idempotencyKey");
CREATE INDEX "LoyaltyRewardRedemption_tenantId_guardianId_idx" ON "LoyaltyRewardRedemption"("tenantId","guardianId");

-- Beneficio por frecuencia: con X visitas cerradas en los últimos N días, el niño recibe un descuento en su cobro de ludoteca
CREATE TABLE "FrequencyRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "visitsRequired" INTEGER NOT NULL,
    "windowDays" INTEGER NOT NULL,
    "discountPercent" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FrequencyRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FrequencyRule_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 60),
    CONSTRAINT "FrequencyRule_check" CHECK ("visitsRequired" BETWEEN 1 AND 1000 AND "windowDays" BETWEEN 1 AND 365 AND "discountPercent" BETWEEN 1 AND 100)
);

CREATE UNIQUE INDEX "FrequencyRule_tenantId_name_key" ON "FrequencyRule"("tenantId","name");

-- Inmutabilidad y reglas de integridad
CREATE TRIGGER "MembershipLedger_immutable" BEFORE UPDATE ON "MembershipLedger"
BEGIN SELECT RAISE(ABORT, 'El historial de una membresía no se edita'); END;

CREATE TRIGGER "LoyaltyRewardRedemption_immutable" BEFORE UPDATE ON "LoyaltyRewardRedemption"
BEGIN SELECT RAISE(ABORT, 'Un canje de recompensa no se edita'); END;

CREATE TRIGGER "Membership_identity_immutable" BEFORE UPDATE OF "tenantId","planId","planName","planKind","guardianId","startsOn","priceCents","createdById","createdAt" ON "Membership"
BEGIN SELECT RAISE(ABORT, 'Las condiciones de una membresía vendida no se editan: renueva o cancela'); END;

CREATE TRIGGER "Membership_cancel_final" BEFORE UPDATE ON "Membership" WHEN OLD."status" = 'CANCELLED'
BEGIN SELECT RAISE(ABORT, 'La membresía ya está cancelada'); END;

CREATE TRIGGER "MembershipChild_max_children" BEFORE INSERT ON "MembershipChild" WHEN (SELECT COUNT(*) FROM "MembershipChild" c WHERE c."tenantId" = NEW."tenantId" AND c."membershipId" = NEW."membershipId") >= (SELECT "maxChildren" FROM "Membership" m WHERE m."tenantId" = NEW."tenantId" AND m."id" = NEW."membershipId")
BEGIN SELECT RAISE(ABORT, 'La membresía no admite más niños'); END;
