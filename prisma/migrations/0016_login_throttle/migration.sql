-- P0.1: límite de intentos de inicio de sesión (por IP, por cuenta y por cuenta+IP).
-- `key` es un hash HMAC: no guarda correos ni IP en claro. Tabla global (sin tenantId), como ParentAuthEvent.
CREATE TABLE "LoginAttempt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "LoginAttempt_key_createdAt_idx" ON "LoginAttempt"("key", "createdAt");
CREATE INDEX "LoginAttempt_createdAt_idx" ON "LoginAttempt"("createdAt");
