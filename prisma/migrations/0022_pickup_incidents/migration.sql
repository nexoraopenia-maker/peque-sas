-- Fase 6a: control de retiro e incidentes. Migración ADITIVA: tablas nuevas; no se añaden columnas a tablas existentes (el código nuevo sigue
-- funcionando antes de aplicarla). La única tabla que se reconstruye es AutomationRule (creada en la 0021, sin dependientes): SQLite no permite
-- cambiar un CHECK, y hay que admitir las tres reglas nuevas. Se copian TODAS las filas existentes.

-- PickupEvent: bitácora inmutable de retiros (entregas e intentos denegados)
CREATE TABLE "PickupEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "personKind" TEXT NOT NULL,
    "personRefId" TEXT,
    "personName" TEXT,
    "verification" TEXT NOT NULL DEFAULT 'NONE',
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PickupEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PickupEvent_source_check" CHECK ("source" IN ('PLAYGROUND','DAYCARE')),
    CONSTRAINT "PickupEvent_outcome_check" CHECK ("outcome" IN ('RELEASED','DENIED')),
    CONSTRAINT "PickupEvent_personKind_check" CHECK ("personKind" IN ('GUARDIAN','AUTHORIZED','UNKNOWN')),
    CONSTRAINT "PickupEvent_verification_check" CHECK ("verification" IN ('NONE','DNI_PARTIAL','MANUAL'))
);

CREATE INDEX "PickupEvent_tenantId_childId_createdAt_idx" ON "PickupEvent"("tenantId", "childId", "createdAt");
CREATE INDEX "PickupEvent_tenantId_createdAt_idx" ON "PickupEvent"("tenantId", "createdAt");

-- Inmutable: no se permite UPDATE. El DELETE no se bloquea (como en PrepaidLedger): lo necesitan el borrado administrativo de un establecimiento y la
-- conversión de una demo (que elimina sus datos ficticios); la aplicación no tiene ninguna ruta que borre ni edite un retiro.
CREATE TRIGGER "PickupEvent_no_update" BEFORE UPDATE ON "PickupEvent"
BEGIN SELECT RAISE(ABORT, 'PickupEvent es inmutable'); END;

-- AuthorizedPickupValidity: vigencia opcional de una persona autorizada
CREATE TABLE "AuthorizedPickupValidity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "authorizedPickupId" TEXT NOT NULL,
    "validUntil" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AuthorizedPickupValidity_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AuthorizedPickupValidity_date_check" CHECK ("validUntil" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);

CREATE UNIQUE INDEX "AuthorizedPickupValidity_tenantId_authorizedPickupId_key" ON "AuthorizedPickupValidity"("tenantId", "authorizedPickupId");

-- IncidentDetail: gravedad y aviso al apoderado de una incidencia (ludoteca o guardería)
CREATE TABLE "IncidentDetail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'LOW',
    "parentNotifiedAt" DATETIME,
    "parentNotifiedById" TEXT,
    "parentNoticeMethod" TEXT,
    "followUp" TEXT,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "IncidentDetail_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "IncidentDetail_kind_check" CHECK ("kind" IN ('PLAYGROUND','DAYCARE')),
    CONSTRAINT "IncidentDetail_severity_check" CHECK ("severity" IN ('LOW','MEDIUM','HIGH')),
    CONSTRAINT "IncidentDetail_method_check" CHECK ("parentNoticeMethod" IS NULL OR "parentNoticeMethod" IN ('WHATSAPP','MANUAL')),
    CONSTRAINT "IncidentDetail_notified_check" CHECK (("parentNotifiedAt" IS NULL) = ("parentNoticeMethod" IS NULL))
);

CREATE UNIQUE INDEX "IncidentDetail_tenantId_kind_incidentId_key" ON "IncidentDetail"("tenantId", "kind", "incidentId");
CREATE INDEX "IncidentDetail_tenantId_severity_idx" ON "IncidentDetail"("tenantId", "severity");

-- IncidentRevision: historial inmutable de ediciones de la descripción
CREATE TABLE "IncidentRevision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "previousDescription" TEXT NOT NULL,
    "editedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "IncidentRevision_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "IncidentRevision_kind_check" CHECK ("kind" IN ('PLAYGROUND','DAYCARE'))
);

CREATE INDEX "IncidentRevision_tenantId_kind_incidentId_idx" ON "IncidentRevision"("tenantId", "kind", "incidentId");

CREATE TRIGGER "IncidentRevision_no_update" BEFORE UPDATE ON "IncidentRevision"
BEGIN SELECT RAISE(ABORT, 'IncidentRevision es inmutable'); END;

-- AutomationRule: se reconstruye para admitir las reglas PICKUP_DENIED_ALERT, INCIDENT_ALERT e INCIDENT_PARENT_NOTICE (copia todas las filas)
CREATE TABLE "AutomationRule_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "templateName" TEXT,
    "params" JSONB,
    "lastRunAt" DATETIME,
    "lastSummary" TEXT,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AutomationRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AutomationRule_ruleKey_check" CHECK ("ruleKey" IN ('ENTRY_EXIT_NOTICE','DAILY_PARENT_REPORT','TUITION_REMINDER','BIRTHDAY_GREETING','POST_EVENT_SURVEY','WEEKLY_OWNER_REPORT','TIME_ALERT','PICKUP_DENIED_ALERT','INCIDENT_ALERT','INCIDENT_PARENT_NOTICE'))
);

INSERT INTO "AutomationRule_new" ("id","tenantId","ruleKey","enabled","templateName","params","lastRunAt","lastSummary","updatedById","createdAt","updatedAt")
SELECT "id","tenantId","ruleKey","enabled","templateName","params","lastRunAt","lastSummary","updatedById","createdAt","updatedAt" FROM "AutomationRule";

DROP TABLE "AutomationRule";

ALTER TABLE "AutomationRule_new" RENAME TO "AutomationRule";

CREATE UNIQUE INDEX "AutomationRule_tenantId_ruleKey_key" ON "AutomationRule"("tenantId", "ruleKey");
