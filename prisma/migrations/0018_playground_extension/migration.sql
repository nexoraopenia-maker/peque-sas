-- Fase 2b: ampliaciones de tiempo en la ludoteca («extender tiempo»). Cada ampliación queda registrada (historial) y suma sus minutos y su precio
-- a la sesión abierta (contractedMinutes / basePriceCents), de modo que el cobro de salida se recalcula con las reglas de siempre.
CREATE TABLE "PlaygroundExtension" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "rateId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlaygroundExtension_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundExtension_session_fkey" FOREIGN KEY ("tenantId", "sessionId") REFERENCES "PlaygroundSession" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundExtension_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlaygroundExtension_minutes_check" CHECK ("minutes" >= 1 AND "minutes" <= 720),
    CONSTRAINT "PlaygroundExtension_price_check" CHECK ("priceCents" >= 0 AND "priceCents" <= 100000000)
);

CREATE UNIQUE INDEX "PlaygroundExtension_tenantId_idempotencyKey_key" ON "PlaygroundExtension"("tenantId", "idempotencyKey");
CREATE INDEX "PlaygroundExtension_tenantId_sessionId_idx" ON "PlaygroundExtension"("tenantId", "sessionId");
