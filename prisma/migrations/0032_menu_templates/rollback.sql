-- Reversión MANUAL de 0032_menu_templates. No la aplica ningún script automáticamente.
-- Los productos con plantilla SHAKE, DESSERT o DRINK vuelven a GENERIC (se pierde solo el dibujo; precios, grupos y opciones se conservan).
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
UPDATE "MenuProduct" SET "template" = 'GENERIC' WHERE "template" IN ('SHAKE','DESSERT','DRINK');

CREATE TABLE "MenuProduct_old" (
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
    CONSTRAINT "MenuProduct_template_check" CHECK ("template" IN ('GENERIC','BURGER','PIZZA','ICE_CREAM','WAFFLE')),
    CONSTRAINT "MenuProduct_promo_check" CHECK (("promoLabel" IS NULL OR length("promoLabel") <= 40) AND ("promoPriceCents" IS NULL OR "promoPriceCents" BETWEEN 0 AND 100000000))
);
INSERT INTO "MenuProduct_old" SELECT "id","tenantId","productId","visible","featured","template","allowHalves","promoLabel","promoPriceCents","sortOrder","updatedAt" FROM "MenuProduct";
DROP TABLE "MenuProduct";
ALTER TABLE "MenuProduct_old" RENAME TO "MenuProduct";
CREATE UNIQUE INDEX "MenuProduct_tenantId_productId_key" ON "MenuProduct"("tenantId","productId");
DELETE FROM "_app_migrations" WHERE "name" = '0032_menu_templates';
