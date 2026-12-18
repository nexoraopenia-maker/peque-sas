-- V2-5 Talleres educativos y didácticos: talleres con horarios y cupos, sesiones del calendario, inscripciones con pago y lista de espera, asistencia,
-- actividades y observaciones por sesión, y seguimiento del progreso por niño.
-- Migración ADITIVA: solo tablas nuevas; NO se añaden columnas a Sale, Child ni a ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

CREATE TABLE "Workshop" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'OTRO',
    "minAgeMonths" INTEGER,
    "maxAgeMonths" INTEGER,
    "objectives" TEXT,
    "responsibleName" TEXT,
    "responsibleUserId" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 10,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "dropInPriceCents" INTEGER,
    "materials" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Workshop_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Workshop_responsible_fkey" FOREIGN KEY ("responsibleUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Workshop_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 80),
    CONSTRAINT "Workshop_category_check" CHECK ("category" IN ('ARTE','PINTURA','MUSICA','LECTURA','CIENCIA','ROBOTICA','MANUALIDADES','PSICOMOTRICIDAD','CREATIVIDAD','JUEGOS','OTRO')),
    CONSTRAINT "Workshop_age_check" CHECK (("minAgeMonths" IS NULL OR "minAgeMonths" BETWEEN 0 AND 216) AND ("maxAgeMonths" IS NULL OR "maxAgeMonths" BETWEEN 0 AND 216) AND ("minAgeMonths" IS NULL OR "maxAgeMonths" IS NULL OR "minAgeMonths" <= "maxAgeMonths")),
    CONSTRAINT "Workshop_capacity_check" CHECK ("capacity" BETWEEN 1 AND 500),
    CONSTRAINT "Workshop_duration_check" CHECK ("durationMinutes" BETWEEN 5 AND 600),
    CONSTRAINT "Workshop_price_check" CHECK ("priceCents" BETWEEN 0 AND 100000000 AND ("dropInPriceCents" IS NULL OR "dropInPriceCents" BETWEEN 0 AND 100000000)),
    CONSTRAINT "Workshop_status_check" CHECK ("status" IN ('ACTIVE','PAUSED','ARCHIVED')),
    CONSTRAINT "Workshop_text_check" CHECK (("description" IS NULL OR length("description") <= 1000) AND ("objectives" IS NULL OR length("objectives") <= 1000) AND ("materials" IS NULL OR length("materials") <= 500) AND ("responsibleName" IS NULL OR length("responsibleName") <= 80))
);

CREATE UNIQUE INDEX "Workshop_tenantId_id_key" ON "Workshop"("tenantId","id");
CREATE UNIQUE INDEX "Workshop_tenantId_name_key" ON "Workshop"("tenantId","name");

-- Horario semanal de un taller (de aquí se generan las sesiones del calendario)
CREATE TABLE "WorkshopSlot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "workshopId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkshopSlot_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopSlot_workshop_fkey" FOREIGN KEY ("tenantId","workshopId") REFERENCES "Workshop" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopSlot_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
    CONSTRAINT "WorkshopSlot_time_check" CHECK ("startTime" GLOB '[0-2][0-9]:[0-5][0-9]' AND "startTime" < '24:00')
);

CREATE UNIQUE INDEX "WorkshopSlot_tenantId_workshopId_weekday_startTime_key" ON "WorkshopSlot"("tenantId","workshopId","weekday","startTime");

-- Sesión del calendario. Guarda el cupo y la duración con que se programó. Actividades realizadas y observaciones se registran al terminar.
CREATE TABLE "WorkshopSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "workshopId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "responsibleName" TEXT,
    "activities" TEXT,
    "notes" TEXT,
    "cancelReason" TEXT,
    "completedAt" DATETIME,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkshopSession_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopSession_workshop_fkey" FOREIGN KEY ("tenantId","workshopId") REFERENCES "Workshop" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopSession_date_check" CHECK ("date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    CONSTRAINT "WorkshopSession_time_check" CHECK ("startTime" GLOB '[0-2][0-9]:[0-5][0-9]' AND "endTime" GLOB '[0-2][0-9]:[0-5][0-9]' AND "endTime" > "startTime"),
    CONSTRAINT "WorkshopSession_capacity_check" CHECK ("capacity" BETWEEN 1 AND 500),
    CONSTRAINT "WorkshopSession_status_check" CHECK ("status" IN ('SCHEDULED','COMPLETED','CANCELLED')),
    CONSTRAINT "WorkshopSession_text_check" CHECK (("activities" IS NULL OR length("activities") <= 2000) AND ("notes" IS NULL OR length("notes") <= 2000)),
    CONSTRAINT "WorkshopSession_cancel_check" CHECK ("status" <> 'CANCELLED' OR ("cancelReason" IS NOT NULL AND length(trim("cancelReason")) >= 3))
);

CREATE UNIQUE INDEX "WorkshopSession_tenantId_id_key" ON "WorkshopSession"("tenantId","id");
CREATE UNIQUE INDEX "WorkshopSession_tenantId_workshopId_date_startTime_key" ON "WorkshopSession"("tenantId","workshopId","date","startTime");
CREATE INDEX "WorkshopSession_tenantId_date_idx" ON "WorkshopSession"("tenantId","date");

-- Inscripción de un niño a un taller. El cupo lo garantiza el alta (una sola sentencia) y un índice único evita inscribir dos veces al mismo niño.
CREATE TABLE "WorkshopEnrollment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "workshopId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "guardianId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "saleId" TEXT,
    "payStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "enrolledAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" DATETIME,
    "cancelReason" TEXT,
    "createdById" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkshopEnrollment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopEnrollment_workshop_fkey" FOREIGN KEY ("tenantId","workshopId") REFERENCES "Workshop" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopEnrollment_child_fkey" FOREIGN KEY ("tenantId","childId") REFERENCES "Child" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopEnrollment_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopEnrollment_status_check" CHECK ("status" IN ('ACTIVE','WAITLIST','CANCELLED','COMPLETED')),
    CONSTRAINT "WorkshopEnrollment_pay_check" CHECK ("payStatus" IN ('PENDING','PAID','WAIVED') AND "priceCents" >= 0 AND ("payStatus" <> 'PAID' OR "priceCents" = 0 OR "saleId" IS NOT NULL)),
    CONSTRAINT "WorkshopEnrollment_cancel_check" CHECK ("status" <> 'CANCELLED' OR ("cancelledAt" IS NOT NULL AND "cancelReason" IS NOT NULL AND length(trim("cancelReason")) >= 3))
);

CREATE UNIQUE INDEX "WorkshopEnrollment_tenantId_id_key" ON "WorkshopEnrollment"("tenantId","id");
CREATE UNIQUE INDEX "WorkshopEnrollment_one_open_key" ON "WorkshopEnrollment"("tenantId","workshopId","childId") WHERE "status" IN ('ACTIVE','WAITLIST');
CREATE INDEX "WorkshopEnrollment_tenantId_childId_idx" ON "WorkshopEnrollment"("tenantId","childId");
CREATE INDEX "WorkshopEnrollment_tenantId_workshopId_status_idx" ON "WorkshopEnrollment"("tenantId","workshopId","status");

-- Asistencia por sesión (una fila por niño). Sin inscripción = visita suelta (drop-in), que puede pagarse aparte.
CREATE TABLE "WorkshopAttendance" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "enrollmentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PRESENT',
    "saleId" TEXT,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "recordedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WorkshopAttendance_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopAttendance_session_fkey" FOREIGN KEY ("tenantId","sessionId") REFERENCES "WorkshopSession" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopAttendance_child_fkey" FOREIGN KEY ("tenantId","childId") REFERENCES "Child" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopAttendance_enrollment_fkey" FOREIGN KEY ("tenantId","enrollmentId") REFERENCES "WorkshopEnrollment" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopAttendance_recordedBy_fkey" FOREIGN KEY ("recordedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopAttendance_status_check" CHECK ("status" IN ('PRESENT','ABSENT','EXCUSED')),
    CONSTRAINT "WorkshopAttendance_note_check" CHECK ("note" IS NULL OR length("note") <= 300)
);

CREATE UNIQUE INDEX "WorkshopAttendance_tenantId_sessionId_childId_key" ON "WorkshopAttendance"("tenantId","sessionId","childId");
CREATE INDEX "WorkshopAttendance_tenantId_childId_idx" ON "WorkshopAttendance"("tenantId","childId");

-- Seguimiento del progreso: notas del docente por niño (con calificación opcional de 1 a 5). Inmutable; lo visible para los padres lo decide el docente.
CREATE TABLE "WorkshopProgress" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "workshopId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "sessionId" TEXT,
    "rating" INTEGER,
    "note" TEXT NOT NULL,
    "visibleToParents" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkshopProgress_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopProgress_workshop_fkey" FOREIGN KEY ("tenantId","workshopId") REFERENCES "Workshop" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopProgress_child_fkey" FOREIGN KEY ("tenantId","childId") REFERENCES "Child" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopProgress_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "WorkshopProgress_rating_check" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5),
    CONSTRAINT "WorkshopProgress_note_check" CHECK (length(trim("note")) BETWEEN 3 AND 1000)
);

CREATE INDEX "WorkshopProgress_tenantId_childId_createdAt_idx" ON "WorkshopProgress"("tenantId","childId","createdAt");

-- Reglas de integridad
CREATE TRIGGER "WorkshopProgress_immutable" BEFORE UPDATE ON "WorkshopProgress"
BEGIN SELECT RAISE(ABORT, 'Una nota de progreso no se edita'); END;

CREATE TRIGGER "WorkshopEnrollment_identity_immutable" BEFORE UPDATE OF "tenantId","workshopId","childId","enrolledAt","createdById" ON "WorkshopEnrollment"
BEGIN SELECT RAISE(ABORT, 'La inscripción no cambia de taller ni de niño: cancélala e inscribe de nuevo'); END;

CREATE TRIGGER "WorkshopEnrollment_cancel_final" BEFORE UPDATE ON "WorkshopEnrollment" WHEN OLD."status" = 'CANCELLED'
BEGIN SELECT RAISE(ABORT, 'La inscripción ya está cancelada'); END;

CREATE TRIGGER "WorkshopSession_closed_final" BEFORE UPDATE OF "date","startTime","endTime","capacity","workshopId","status" ON "WorkshopSession" WHEN OLD."status" <> 'SCHEDULED'
BEGIN SELECT RAISE(ABORT, 'La sesión ya terminó o fue cancelada'); END;

CREATE TRIGGER "WorkshopAttendance_session_open" BEFORE INSERT ON "WorkshopAttendance" WHEN (SELECT "status" FROM "WorkshopSession" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."sessionId") = 'CANCELLED'
BEGIN SELECT RAISE(ABORT, 'La sesión fue cancelada'); END;
