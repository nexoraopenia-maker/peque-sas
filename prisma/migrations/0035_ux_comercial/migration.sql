-- V2-12 Experiencia comercial: plano editable del salón (medidas, cuadrícula, rotación y tamaño de cada mesa) y marca blanca del establecimiento (logo y colores).
-- Migración ADITIVA: solo tablas nuevas; NO se modifica DiningTable, Tenant ni ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

-- Medidas del salón (en centímetros) y paso de la cuadrícula a la que se ajustan las mesas. Una fila por establecimiento; sin fila rigen los valores por defecto del código.
CREATE TABLE "FloorPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "widthCm" INTEGER NOT NULL DEFAULT 1200,
    "depthCm" INTEGER NOT NULL DEFAULT 800,
    "gridCm" INTEGER NOT NULL DEFAULT 50,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FloorPlan_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "FloorPlan_size_check" CHECK ("widthCm" BETWEEN 200 AND 10000 AND "depthCm" BETWEEN 200 AND 10000),
    CONSTRAINT "FloorPlan_grid_check" CHECK ("gridCm" IN (10, 25, 50, 100))
);
CREATE UNIQUE INDEX "FloorPlan_tenantId_key" ON "FloorPlan"("tenantId");

-- Geometría de cada mesa en el plano: centro, medidas y rotación (en cm y grados). DiningTable.posX/posY (0–100 %) se siguen guardando, sincronizados,
-- para todo lo que ya los usa. Sin fila, la mesa se dibuja con las medidas por defecto de su forma en su posX/posY.
CREATE TABLE "DiningTableLayout" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "xCm" INTEGER NOT NULL,
    "yCm" INTEGER NOT NULL,
    "widthCm" INTEGER NOT NULL,
    "depthCm" INTEGER NOT NULL,
    "rotation" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DiningTableLayout_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DiningTableLayout_table_fkey" FOREIGN KEY ("tenantId", "tableId") REFERENCES "DiningTable" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DiningTableLayout_pos_check" CHECK ("xCm" BETWEEN 0 AND 10000 AND "yCm" BETWEEN 0 AND 10000),
    CONSTRAINT "DiningTableLayout_size_check" CHECK ("widthCm" BETWEEN 30 AND 600 AND "depthCm" BETWEEN 30 AND 600),
    CONSTRAINT "DiningTableLayout_rotation_check" CHECK ("rotation" BETWEEN 0 AND 359)
);
CREATE UNIQUE INDEX "DiningTableLayout_tenantId_tableId_key" ON "DiningTableLayout"("tenantId","tableId");

-- Marca blanca: logo ligero guardado en la base (PNG, WebP o JPEG; hasta 150 KB) o una dirección https; la llave de almacenamiento queda lista para S3/R2.
-- Colores del sistema en formato #RRGGBB (el contraste lo valida el código). Una fila por establecimiento; sin fila se usa la apariencia de PequesSaaS.
CREATE TABLE "TenantBranding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "logoBytes" BLOB,
    "logoMime" TEXT,
    "logoUrl" TEXT,
    "logoStorageKey" TEXT,
    "primaryColor" TEXT,
    "accentColor" TEXT,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TenantBranding_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TenantBranding_logo_check" CHECK ("logoBytes" IS NULL OR (length("logoBytes") BETWEEN 16 AND 153600 AND "logoMime" IN ('image/png','image/webp','image/jpeg'))),
    CONSTRAINT "TenantBranding_url_check" CHECK ("logoUrl" IS NULL OR (length("logoUrl") <= 500 AND "logoUrl" LIKE 'https://%')),
    CONSTRAINT "TenantBranding_key_check" CHECK ("logoStorageKey" IS NULL OR ("logoStorageKey" LIKE 'tenants/%' AND length("logoStorageKey") <= 300)),
    CONSTRAINT "TenantBranding_colors_check" CHECK (("primaryColor" IS NULL OR "primaryColor" GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]') AND ("accentColor" IS NULL OR "accentColor" GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'))
);
CREATE UNIQUE INDEX "TenantBranding_tenantId_key" ON "TenantBranding"("tenantId");
