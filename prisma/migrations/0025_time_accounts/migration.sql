-- Fase 7: control de tiempo en recepción (ventana de aviso, margen de gracia, sonido) y cuentas de consumo (por sesión, apoderado/grupo y evento).
-- Migración ADITIVA: solo tablas nuevas; no se añaden columnas a ninguna tabla existente (el código nuevo funciona antes de aplicarla).

-- PlaygroundSettings: una fila por establecimiento
CREATE TABLE "PlaygroundSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "warningMinutes" INTEGER NOT NULL DEFAULT 5,
    "graceMinutes" INTEGER NOT NULL DEFAULT 0,
    "soundEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlaygroundSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundSettings_warning_check" CHECK ("warningMinutes" BETWEEN 1 AND 60),
    CONSTRAINT "PlaygroundSettings_grace_check" CHECK ("graceMinutes" BETWEEN 0 AND 60)
);

CREATE UNIQUE INDEX "PlaygroundSettings_tenantId_key" ON "PlaygroundSettings"("tenantId");

-- Account: cuenta de consumo (SESSION, GUARDIAN, GROUP o EVENT)
CREATE TABLE "Account" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sessionId" TEXT,
    "reservationId" TEXT,
    "childId" TEXT,
    "guardianId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "saleId" TEXT,
    "openedById" TEXT NOT NULL,
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME,
    "closedById" TEXT,
    CONSTRAINT "Account_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Account_kind_check" CHECK ("kind" IN ('SESSION','GUARDIAN','GROUP','EVENT')),
    CONSTRAINT "Account_status_check" CHECK ("status" IN ('OPEN','CLOSED')),
    CONSTRAINT "Account_closed_check" CHECK (("status" = 'OPEN') = ("closedAt" IS NULL)),
    CONSTRAINT "Account_session_check" CHECK (("kind" = 'SESSION') = ("sessionId" IS NOT NULL)),
    CONSTRAINT "Account_event_check" CHECK (("kind" = 'EVENT') = ("reservationId" IS NOT NULL)),
    CONSTRAINT "Account_label_check" CHECK (length(trim("label")) BETWEEN 1 AND 120)
);

CREATE UNIQUE INDEX "Account_tenantId_id_key" ON "Account"("tenantId", "id");
CREATE INDEX "Account_tenantId_status_idx" ON "Account"("tenantId", "status");
-- una sola cuenta por sesión y una sola cuenta maestra por reserva (también cerradas: una sesión cobrada no se reabre)
CREATE UNIQUE INDEX "Account_session_unique" ON "Account"("tenantId", "sessionId") WHERE "sessionId" IS NOT NULL;
CREATE UNIQUE INDEX "Account_reservation_unique" ON "Account"("tenantId", "reservationId") WHERE "reservationId" IS NOT NULL;

-- AccountLine: cargo de una cuenta (inmutable salvo anularlo)
CREATE TABLE "AccountLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "productId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "included" BOOLEAN NOT NULL DEFAULT false,
    "idempotencyKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" DATETIME,
    "voidedById" TEXT,
    "voidReason" TEXT,
    CONSTRAINT "AccountLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AccountLine_account_fkey" FOREIGN KEY ("tenantId", "accountId") REFERENCES "Account" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AccountLine_kind_check" CHECK ("kind" IN ('PRODUCT','EXTRA')),
    CONSTRAINT "AccountLine_product_check" CHECK (("kind" = 'PRODUCT') = ("productId" IS NOT NULL)),
    CONSTRAINT "AccountLine_qty_check" CHECK ("quantity" BETWEEN 1 AND 1000),
    CONSTRAINT "AccountLine_price_check" CHECK ("unitPriceCents" >= 0),
    CONSTRAINT "AccountLine_total_check" CHECK ("totalCents" = "quantity" * "unitPriceCents"),
    CONSTRAINT "AccountLine_desc_check" CHECK (length(trim("description")) BETWEEN 1 AND 160),
    CONSTRAINT "AccountLine_void_check" CHECK (("voidedAt" IS NULL) = ("voidedById" IS NULL))
);

CREATE UNIQUE INDEX "AccountLine_tenantId_idempotencyKey_key" ON "AccountLine"("tenantId", "idempotencyKey");
CREATE INDEX "AccountLine_tenantId_accountId_idx" ON "AccountLine"("tenantId", "accountId");

-- Un cargo no se edita (solo se anula, una vez); y no se agrega ni se anula en una cuenta ya cerrada (así un cobro en curso no se "cuela" un cargo nuevo).
CREATE TRIGGER "AccountLine_immutable" BEFORE UPDATE OF "tenantId","accountId","kind","productId","description","quantity","unitPriceCents","totalCents","included","idempotencyKey","createdById","createdAt" ON "AccountLine"
BEGIN SELECT RAISE(ABORT, 'Un cargo de cuenta no se edita: anúlalo y vuelve a cargarlo'); END;

CREATE TRIGGER "AccountLine_void_once" BEFORE UPDATE OF "voidedAt","voidedById","voidReason" ON "AccountLine" WHEN OLD."voidedAt" IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'El cargo ya estaba anulado'); END;

CREATE TRIGGER "AccountLine_open_insert" BEFORE INSERT ON "AccountLine" WHEN (SELECT "status" FROM "Account" WHERE "id" = NEW."accountId" AND "tenantId" = NEW."tenantId") <> 'OPEN'
BEGIN SELECT RAISE(ABORT, 'La cuenta está cerrada'); END;

CREATE TRIGGER "AccountLine_open_void" BEFORE UPDATE OF "voidedAt" ON "AccountLine" WHEN (SELECT "status" FROM "Account" WHERE "id" = NEW."accountId" AND "tenantId" = NEW."tenantId") <> 'OPEN'
BEGIN SELECT RAISE(ABORT, 'La cuenta está cerrada'); END;

-- Account: una cuenta cerrada no se reabre ni cambia de dueño
CREATE TRIGGER "Account_closed_final" BEFORE UPDATE ON "Account" WHEN OLD."status" = 'CLOSED'
BEGIN SELECT RAISE(ABORT, 'La cuenta ya está cerrada'); END;
