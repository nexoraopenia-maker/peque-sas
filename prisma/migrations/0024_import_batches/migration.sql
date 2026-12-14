-- Fase 6c: importación de familias desde CSV con vista previa y «deshacer» por lote.
-- Migración ADITIVA: solo dos tablas nuevas; no se añaden columnas a Guardian, Child ni a ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- ImportBatch: un lote (vista previa → aplicado → deshecho). «payload» guarda las filas validadas SOLO durante la vista previa (datos personales: se borra al aplicar).
-- ImportBatchItem: registro exacto de lo creado por el lote (apoderados, menores y vínculos), para deshacer sin tocar nada más.
CREATE TABLE "ImportBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'FAMILIES',
    "status" TEXT NOT NULL DEFAULT 'PREVIEW',
    "fileName" TEXT NOT NULL,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "validRows" INTEGER NOT NULL DEFAULT 0,
    "errorRows" INTEGER NOT NULL DEFAULT 0,
    "newGuardians" INTEGER NOT NULL DEFAULT 0,
    "newChildren" INTEGER NOT NULL DEFAULT 0,
    "linkedGuardians" INTEGER NOT NULL DEFAULT 0,
    "skippedRows" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB,
    "errors" JSONB,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" DATETIME,
    "undoneAt" DATETIME,
    "undoneById" TEXT,
    CONSTRAINT "ImportBatch_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ImportBatch_kind_check" CHECK ("kind" IN ('FAMILIES')),
    CONSTRAINT "ImportBatch_status_check" CHECK ("status" IN ('PREVIEW','APPLIED','UNDONE')),
    CONSTRAINT "ImportBatch_counts_check" CHECK ("totalRows" >= 0 AND "validRows" >= 0 AND "errorRows" >= 0 AND "newGuardians" >= 0 AND "newChildren" >= 0 AND "linkedGuardians" >= 0 AND "skippedRows" >= 0),
    CONSTRAINT "ImportBatch_applied_check" CHECK (("status" = 'PREVIEW') = ("appliedAt" IS NULL)),
    CONSTRAINT "ImportBatch_undone_check" CHECK (("status" = 'UNDONE') = ("undoneAt" IS NOT NULL))
);

CREATE INDEX "ImportBatch_tenantId_createdAt_idx" ON "ImportBatch"("tenantId", "createdAt");

CREATE TABLE "ImportBatchItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "refId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportBatchItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ImportBatchItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ImportBatch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ImportBatchItem_entity_check" CHECK ("entity" IN ('GUARDIAN','CHILD','LINK'))
);

CREATE INDEX "ImportBatchItem_tenantId_batchId_idx" ON "ImportBatchItem"("tenantId", "batchId");
