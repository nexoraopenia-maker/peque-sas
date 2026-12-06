-- P0.2: alta de clientes reales (datos del negocio) e invitaciones de activación de cuenta.
ALTER TABLE "Tenant" ADD COLUMN "legalName" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "ruc" TEXT CHECK ("ruc" IS NULL OR (length("ruc") = 11 AND "ruc" NOT GLOB '*[^0-9]*'));
ALTER TABLE "Tenant" ADD COLUMN "address" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "phone" TEXT;
CREATE UNIQUE INDEX "Tenant_ruc_key" ON "Tenant"("ruc");

-- Invitación de un solo uso. Solo se guarda el hash SHA-256 del token (el enlace se muestra una vez).
CREATE TABLE "UserInvite" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserInvite_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "UserInvite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "UserInvite_tokenHash_check" CHECK (length("tokenHash") = 64)
);

CREATE UNIQUE INDEX "UserInvite_tokenHash_key" ON "UserInvite"("tokenHash");
CREATE INDEX "UserInvite_userId_idx" ON "UserInvite"("userId");
CREATE INDEX "UserInvite_tenantId_idx" ON "UserInvite"("tenantId");
