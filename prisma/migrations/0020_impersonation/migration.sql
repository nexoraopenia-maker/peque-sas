-- Fase 4: impersonación de clientes por el SuperAdmin («modo soporte»), con límite de tiempo y registro completo.
-- Una sesión de soporte es una fila: quién (superAdminId), a quién ve (targetUserId), por qué (reason), cuánto dura (expiresAt), en qué modo
-- (READONLY = solo mirar; WRITE = también operar, sin tocar credenciales ni comunicaciones) y cómo terminó. Cada petición hecha durante la sesión
-- queda en ImpersonationEvent (vista o acción, con su ruta). Las operaciones que dejan rastro en AuditLog llevan además el id de la sesión.
CREATE TABLE "Impersonation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "superAdminId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'READONLY',
    "reason" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "endedAt" DATETIME,
    "endedReason" TEXT,
    CONSTRAINT "Impersonation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Impersonation_superAdminId_fkey" FOREIGN KEY ("superAdminId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Impersonation_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Impersonation_mode_check" CHECK ("mode" IN ('READONLY','WRITE')),
    CONSTRAINT "Impersonation_reason_check" CHECK (length(trim("reason")) >= 10),
    CONSTRAINT "Impersonation_expires_check" CHECK ("expiresAt" > "startedAt"),
    CONSTRAINT "Impersonation_ended_check" CHECK (("endedAt" IS NULL) = ("endedReason" IS NULL)),
    CONSTRAINT "Impersonation_endedReason_check" CHECK ("endedReason" IS NULL OR "endedReason" IN ('MANUAL','EXPIRED','SUPERSEDED','SESSION_ENDED'))
);

CREATE INDEX "Impersonation_tenantId_startedAt_idx" ON "Impersonation"("tenantId", "startedAt");
CREATE INDEX "Impersonation_superAdminId_endedAt_idx" ON "Impersonation"("superAdminId", "endedAt");

CREATE TABLE "ImpersonationEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "impersonationId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    CONSTRAINT "ImpersonationEvent_impersonationId_fkey" FOREIGN KEY ("impersonationId") REFERENCES "Impersonation" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ImpersonationEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ImpersonationEvent_kind_check" CHECK ("kind" IN ('VIEW','ACTION','BLOCKED'))
);

CREATE INDEX "ImpersonationEvent_impersonationId_at_idx" ON "ImpersonationEvent"("impersonationId", "at");
