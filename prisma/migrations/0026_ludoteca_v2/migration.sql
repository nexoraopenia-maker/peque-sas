-- V2-1 Ludoteca inteligente: reglas de tiempo adicional (minuto o bloque, redondeo), tickets con QR, zonas y reglas de capacidad, excepciones auditadas.
-- Migración ADITIVA: solo tablas nuevas; no se añaden columnas a ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual (solo si NO hay datos que conservar): DROP de las 8 tablas en orden inverso al de creación; ver docs/LUDOTECA_V2.md.

-- Reglas de tiempo adicional: una fila por establecimiento. Sin fila rige lo de siempre (por minuto iniciado, tarifa de cada plan).
CREATE TABLE "PlaygroundOverageRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'PER_MINUTE',
    "blockMinutes" INTEGER NOT NULL DEFAULT 15,
    "blockPriceCents" INTEGER,
    "rounding" TEXT NOT NULL DEFAULT 'UP',
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlaygroundOverageRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundOverageRule_mode_check" CHECK ("mode" IN ('PER_MINUTE','PER_BLOCK')),
    CONSTRAINT "PlaygroundOverageRule_rounding_check" CHECK ("rounding" IN ('UP','NEAREST','DOWN')),
    CONSTRAINT "PlaygroundOverageRule_block_check" CHECK ("blockMinutes" BETWEEN 1 AND 240),
    CONSTRAINT "PlaygroundOverageRule_price_check" CHECK ("blockPriceCents" IS NULL OR "blockPriceCents" BETWEEN 0 AND 10000000)
);

CREATE UNIQUE INDEX "PlaygroundOverageRule_tenantId_key" ON "PlaygroundOverageRule"("tenantId");

-- Ajustes del ticket impreso: ancho de papel, mensaje y qué incluir
CREATE TABLE "PlaygroundTicketSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "paperMm" INTEGER NOT NULL DEFAULT 80,
    "autoOpen" BOOLEAN NOT NULL DEFAULT false,
    "showTerms" BOOLEAN NOT NULL DEFAULT true,
    "showQr" BOOLEAN NOT NULL DEFAULT true,
    "footerMessage" TEXT,
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlaygroundTicketSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundTicketSettings_paper_check" CHECK ("paperMm" IN (58, 80)),
    CONSTRAINT "PlaygroundTicketSettings_footer_check" CHECK ("footerMessage" IS NULL OR length("footerMessage") <= 240)
);

CREATE UNIQUE INDEX "PlaygroundTicketSettings_tenantId_key" ON "PlaygroundTicketSettings"("tenantId");

-- Ticket de ingreso: uno por sesión, con el número correlativo del establecimiento y las condiciones vigentes AL EMITIRLO (copia inmutable)
CREATE TABLE "PlaygroundTicket" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "terms" TEXT NOT NULL,
    "printCount" INTEGER NOT NULL DEFAULT 0,
    "lastPrintedAt" DATETIME,
    "lastPrintedById" TEXT,
    "sentAt" DATETIME,
    "sentById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlaygroundTicket_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundTicket_session_fkey" FOREIGN KEY ("tenantId","sessionId") REFERENCES "PlaygroundSession" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundTicket_number_check" CHECK ("number" > 0),
    CONSTRAINT "PlaygroundTicket_print_check" CHECK ("printCount" >= 0)
);

CREATE UNIQUE INDEX "PlaygroundTicket_tenantId_sessionId_key" ON "PlaygroundTicket"("tenantId","sessionId");
CREATE UNIQUE INDEX "PlaygroundTicket_tenantId_number_key" ON "PlaygroundTicket"("tenantId","number");

CREATE TRIGGER "PlaygroundTicket_immutable" BEFORE UPDATE OF "tenantId","sessionId","number","terms","createdById","createdAt" ON "PlaygroundTicket"
BEGIN SELECT RAISE(ABORT, 'Un ticket emitido no se edita: solo se reimprime'); END;

-- Zonas de juego (o actividades) con su propia capacidad y, si se quiere, rango de edad
CREATE TABLE "PlayZone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'AREA',
    "capacity" INTEGER NOT NULL,
    "minAgeMonths" INTEGER,
    "maxAgeMonths" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlayZone_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayZone_kind_check" CHECK ("kind" IN ('AREA','ACTIVITY')),
    CONSTRAINT "PlayZone_capacity_check" CHECK ("capacity" BETWEEN 0 AND 1000),
    CONSTRAINT "PlayZone_age_check" CHECK (("minAgeMonths" IS NULL OR "minAgeMonths" BETWEEN 0 AND 240) AND ("maxAgeMonths" IS NULL OR "maxAgeMonths" BETWEEN 0 AND 240) AND ("minAgeMonths" IS NULL OR "maxAgeMonths" IS NULL OR "minAgeMonths" <= "maxAgeMonths")),
    CONSTRAINT "PlayZone_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 60)
);

CREATE UNIQUE INDEX "PlayZone_tenantId_id_key" ON "PlayZone"("tenantId","id");
CREATE UNIQUE INDEX "PlayZone_tenantId_name_key" ON "PlayZone"("tenantId","name");

-- En qué zona está cada sesión (una sola por sesión)
CREATE TABLE "PlaySessionZone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "zoneId" TEXT NOT NULL,
    "assignedById" TEXT NOT NULL,
    "assignedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlaySessionZone_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaySessionZone_session_fkey" FOREIGN KEY ("tenantId","sessionId") REFERENCES "PlaygroundSession" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaySessionZone_zone_fkey" FOREIGN KEY ("tenantId","zoneId") REFERENCES "PlayZone" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PlaySessionZone_tenantId_sessionId_key" ON "PlaySessionZone"("tenantId","sessionId");
CREATE INDEX "PlaySessionZone_tenantId_zoneId_idx" ON "PlaySessionZone"("tenantId","zoneId");

-- Ajustes generales de capacidad: modo (estricto o solo advertir), edad, umbral de alerta y horario de atención (JSON)
CREATE TABLE "PlayCapacitySettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'STRICT',
    "ageMode" TEXT NOT NULL DEFAULT 'WARN',
    "alertPercent" INTEGER NOT NULL DEFAULT 90,
    "hours" TEXT,
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlayCapacitySettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayCapacitySettings_mode_check" CHECK ("mode" IN ('STRICT','WARN')),
    CONSTRAINT "PlayCapacitySettings_age_check" CHECK ("ageMode" IN ('STRICT','WARN','OFF')),
    CONSTRAINT "PlayCapacitySettings_alert_check" CHECK ("alertPercent" BETWEEN 1 AND 100)
);

CREATE UNIQUE INDEX "PlayCapacitySettings_tenantId_key" ON "PlayCapacitySettings"("tenantId");

-- Capacidad por horario: limita el aforo general (zoneId vacío) o el de una zona en ciertos días y horas
CREATE TABLE "PlayCapacityRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "zoneId" TEXT,
    "label" TEXT NOT NULL,
    "weekdayMask" INTEGER NOT NULL DEFAULT 127,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlayCapacityRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayCapacityRule_zone_fkey" FOREIGN KEY ("tenantId","zoneId") REFERENCES "PlayZone" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayCapacityRule_mask_check" CHECK ("weekdayMask" BETWEEN 1 AND 127),
    CONSTRAINT "PlayCapacityRule_window_check" CHECK ("startMinute" BETWEEN 0 AND 1439 AND "endMinute" BETWEEN 1 AND 1440 AND "startMinute" < "endMinute"),
    CONSTRAINT "PlayCapacityRule_capacity_check" CHECK ("capacity" BETWEEN 0 AND 1000)
);

CREATE INDEX "PlayCapacityRule_tenantId_idx" ON "PlayCapacityRule"("tenantId");

-- Excepciones de capacidad autorizadas: quién, por qué y cuánta ocupación había (inmutable)
CREATE TABLE "PlayCapacityException" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "sessionId" TEXT,
    "zoneId" TEXT,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "occupancy" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "authorizedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlayCapacityException_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayCapacityException_kind_check" CHECK ("kind" IN ('GENERAL_FULL','ZONE_FULL','AGE','OUTSIDE_HOURS')),
    CONSTRAINT "PlayCapacityException_reason_check" CHECK (length(trim("reason")) BETWEEN 5 AND 300)
);

CREATE INDEX "PlayCapacityException_tenantId_createdAt_idx" ON "PlayCapacityException"("tenantId","createdAt");

CREATE TRIGGER "PlayCapacityException_immutable" BEFORE UPDATE ON "PlayCapacityException"
BEGIN SELECT RAISE(ABORT, 'Una excepción de capacidad no se edita'); END;
