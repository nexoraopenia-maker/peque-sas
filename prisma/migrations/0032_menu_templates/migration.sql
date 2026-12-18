-- V2-6b Food Experience 5D: nuevas plantillas visuales del configurador (malteadas, postres y bebidas/especiales).
-- SQLite no permite modificar un CHECK: se reconstruye MenuProduct copiando TODAS sus filas tal cual (ninguna tabla la referencia por clave foránea).
-- No se tocan MenuGroup, MenuOption ni los pedidos. Reversión manual: ver rollback.sql. Antes de aplicar: copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).

CREATE TABLE "MenuProduct_new" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "template" TEXT NOT NULL DEFAULT 'GENERIC',
    "allowHalves" BOOLEAN NOT NULL DEFAULT false,
    "promoLabel" TEXT,
    "promoPriceCents" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MenuProduct_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuProduct_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuProduct_template_check" CHECK ("template" IN ('GENERIC','BURGER','PIZZA','ICE_CREAM','WAFFLE','SHAKE','DESSERT','DRINK')),
    CONSTRAINT "MenuProduct_promo_check" CHECK (("promoLabel" IS NULL OR length("promoLabel") <= 40) AND ("promoPriceCents" IS NULL OR "promoPriceCents" BETWEEN 0 AND 100000000))
);

INSERT INTO "MenuProduct_new" ("id","tenantId","productId","visible","featured","template","allowHalves","promoLabel","promoPriceCents","sortOrder","updatedAt")
SELECT "id","tenantId","productId","visible","featured","template","allowHalves","promoLabel","promoPriceCents","sortOrder","updatedAt" FROM "MenuProduct";

DROP TABLE "MenuProduct";

ALTER TABLE "MenuProduct_new" RENAME TO "MenuProduct";

CREATE UNIQUE INDEX "MenuProduct_tenantId_productId_key" ON "MenuProduct"("tenantId","productId");
