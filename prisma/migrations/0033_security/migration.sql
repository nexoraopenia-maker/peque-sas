-- V2-8 Seguridad: permisos por usuario (concesiones y restricciones sobre el rol) y auditoría con valores anteriores y nuevos.
-- Migración ADITIVA: solo tablas nuevas; NO se modifica AuditLog ni User ni ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

-- Excepción de permiso de UN usuario sobre lo que ya le da su rol: GRANT añade un permiso (solo los concedibles, lo valida el código) y DENY lo quita.
-- Sin filas, el usuario tiene exactamente los permisos de su rol (comportamiento anterior).
CREATE TABLE "UserPermission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "permission" TEXT NOT NULL,
    "effect" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "UserPermission_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "UserPermission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "UserPermission_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "UserPermission_effect_check" CHECK ("effect" IN ('GRANT','DENY')),
    CONSTRAINT "UserPermission_permission_check" CHECK (length("permission") BETWEEN 3 AND 60 AND "permission" GLOB '[a-z]*:[a-z]*')
);
CREATE UNIQUE INDEX "UserPermission_tenantId_userId_permission_key" ON "UserPermission"("tenantId","userId","permission");
CREATE INDEX "UserPermission_tenantId_userId_idx" ON "UserPermission"("tenantId","userId");

-- Detalle de un cambio auditado: una fila por campo modificado, con el valor anterior y el nuevo (como texto). Los campos secretos se enmascaran en el código
-- antes de llegar aquí; nunca se guardan contraseñas, tokens ni datos médicos de menores.
CREATE TABLE "AuditDiff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "auditLogId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT,
    "field" TEXT NOT NULL,
    "beforeValue" TEXT,
    "afterValue" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditDiff_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AuditDiff_auditLogId_fkey" FOREIGN KEY ("auditLogId") REFERENCES "AuditLog" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AuditDiff_field_check" CHECK (length("field") BETWEEN 1 AND 80),
    CONSTRAINT "AuditDiff_len_check" CHECK (length(COALESCE("beforeValue", '')) <= 500 AND length(COALESCE("afterValue", '')) <= 500)
);
CREATE INDEX "AuditDiff_tenantId_createdAt_idx" ON "AuditDiff"("tenantId","createdAt");
CREATE INDEX "AuditDiff_tenantId_entity_entityId_idx" ON "AuditDiff"("tenantId","entity","entityId");
CREATE INDEX "AuditDiff_auditLogId_idx" ON "AuditDiff"("auditLogId");

-- La auditoría no se reescribe
CREATE TRIGGER "AuditDiff_immutable" BEFORE UPDATE ON "AuditDiff"
BEGIN SELECT RAISE(ABORT, 'El detalle de la auditoría no se edita'); END;

-- Una excepción de permiso solo puede referirse a un usuario del MISMO establecimiento (y nunca a un SUPERADMIN, que no tiene establecimiento)
CREATE TRIGGER "UserPermission_same_tenant" BEFORE INSERT ON "UserPermission" WHEN (SELECT COALESCE("tenantId", '') FROM "User" WHERE "id" = NEW."userId") <> NEW."tenantId"
BEGIN SELECT RAISE(ABORT, 'El usuario no pertenece al establecimiento'); END;
