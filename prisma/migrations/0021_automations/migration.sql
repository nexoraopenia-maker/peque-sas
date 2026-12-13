-- Fase 5: automatizaciones (avisos de ingreso/salida, reporte diario, mensualidades, cumpleaños, encuesta, reporte semanal y alerta de tiempo).
-- Migración ADITIVA: solo crea dos tablas nuevas; no modifica ni borra nada existente. Sin filas = todas las reglas apagadas (valor por defecto).
-- AutomationRule: interruptor, plantilla de Meta y parámetros por regla y establecimiento (una fila por regla).
CREATE TABLE "AutomationRule" (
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
    CONSTRAINT "AutomationRule_ruleKey_check" CHECK ("ruleKey" IN ('ENTRY_EXIT_NOTICE','DAILY_PARENT_REPORT','TUITION_REMINDER','BIRTHDAY_GREETING','POST_EVENT_SURVEY','WEEKLY_OWNER_REPORT','TIME_ALERT'))
);

CREATE UNIQUE INDEX "AutomationRule_tenantId_ruleKey_key" ON "AutomationRule"("tenantId", "ruleKey");

-- AutomationRun: reclamo idempotente de cada aviso (la clave única impide enviarlo dos veces).
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "ruleKey" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CLAIMED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AutomationRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AutomationRun_status_check" CHECK ("status" IN ('CLAIMED','SENT'))
);

CREATE UNIQUE INDEX "AutomationRun_tenantId_ruleKey_targetKey_key" ON "AutomationRun"("tenantId", "ruleKey", "targetKey");
CREATE INDEX "AutomationRun_createdAt_idx" ON "AutomationRun"("createdAt");
