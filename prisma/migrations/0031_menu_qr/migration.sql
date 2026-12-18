-- V2-6 Carta digital por QR y configuradores visuales (hamburguesas, pizzas, helados, waffles…): ajustes públicos de la carta, productos publicados con su plantilla,
-- grupos y opciones con precio, cantidades y consumo de insumos, incompatibilidades, y el detalle de lo elegido en cada pedido.
-- Migración ADITIVA: solo tablas nuevas; NO se añaden columnas a Product, PosOrderItem, AccountLine ni a ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

-- Ajustes de la carta pública de cada establecimiento. El «slug» es la dirección pública (/carta/<slug>): único en todo el sistema.
CREATE TABLE "MenuSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT,
    "tagline" TEXT,
    "primaryColor" TEXT NOT NULL DEFAULT '#0f766e',
    "accentColor" TEXT NOT NULL DEFAULT '#f59e0b',
    "orderingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "takeawayEnabled" BOOLEAN NOT NULL DEFAULT true,
    "contactPhone" TEXT,
    "note" TEXT,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MenuSettings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuSettings_slug_check" CHECK (length("slug") BETWEEN 3 AND 40 AND "slug" NOT GLOB '*[^a-z0-9-]*' AND "slug" NOT GLOB '-*' AND "slug" NOT GLOB '*-'),
    CONSTRAINT "MenuSettings_color_check" CHECK ("primaryColor" GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]' AND "accentColor" GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
    CONSTRAINT "MenuSettings_text_check" CHECK (("title" IS NULL OR length("title") <= 60) AND ("tagline" IS NULL OR length("tagline") <= 120) AND ("contactPhone" IS NULL OR length("contactPhone") <= 20) AND ("note" IS NULL OR length("note") <= 300))
);

CREATE UNIQUE INDEX "MenuSettings_tenantId_key" ON "MenuSettings"("tenantId");
CREATE UNIQUE INDEX "MenuSettings_slug_key" ON "MenuSettings"("slug");

-- Producto publicado en la carta, con su plantilla visual (GENERIC = solo lista de opciones, sin dibujo)
CREATE TABLE "MenuProduct" (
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

CREATE UNIQUE INDEX "MenuProduct_tenantId_productId_key" ON "MenuProduct"("tenantId","productId");

-- Grupo de opciones de un producto (Tamaño, Pan, Sabores, Salsas, Toppings, Quitar…). maxSelect = 1 es excluyente.
CREATE TABLE "MenuGroup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minSelect" INTEGER NOT NULL DEFAULT 0,
    "maxSelect" INTEGER NOT NULL DEFAULT 1,
    "allowHalves" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MenuGroup_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuGroup_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuGroup_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 40),
    CONSTRAINT "MenuGroup_select_check" CHECK ("minSelect" BETWEEN 0 AND 20 AND "maxSelect" BETWEEN 1 AND 20 AND "minSelect" <= "maxSelect")
);

CREATE UNIQUE INDEX "MenuGroup_tenantId_id_key" ON "MenuGroup"("tenantId","id");
CREATE UNIQUE INDEX "MenuGroup_tenantId_productId_name_key" ON "MenuGroup"("tenantId","productId","name");

-- Opción de un grupo: precio por unidad sobre las incluidas, cantidades, obligatoria, dibujo y qué insumo y cuánto descuenta del inventario
CREATE TABLE "MenuOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "includedQty" INTEGER NOT NULL DEFAULT 0,
    "maxQty" INTEGER NOT NULL DEFAULT 1,
    "isRequired" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "presetKey" TEXT,
    "consumeProductId" TEXT,
    "consumeQty" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MenuOption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuOption_group_fkey" FOREIGN KEY ("tenantId","groupId") REFERENCES "MenuGroup" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuOption_consume_fkey" FOREIGN KEY ("tenantId","consumeProductId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuOption_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 40),
    CONSTRAINT "MenuOption_price_check" CHECK ("priceCents" BETWEEN 0 AND 10000000),
    CONSTRAINT "MenuOption_qty_check" CHECK ("includedQty" BETWEEN 0 AND 20 AND "maxQty" BETWEEN 1 AND 20 AND "includedQty" <= "maxQty" AND "consumeQty" BETWEEN 1 AND 100000),
    CONSTRAINT "MenuOption_required_check" CHECK ("isRequired" = 0 OR "includedQty" >= 1),
    CONSTRAINT "MenuOption_preset_check" CHECK ("presetKey" IS NULL OR length("presetKey") <= 40)
);

CREATE UNIQUE INDEX "MenuOption_tenantId_id_key" ON "MenuOption"("tenantId","id");
CREATE UNIQUE INDEX "MenuOption_tenantId_groupId_name_key" ON "MenuOption"("tenantId","groupId","name");

-- Pares de opciones que no pueden ir juntas (se guardan ordenados: A < B)
CREATE TABLE "MenuConflict" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "optionAId" TEXT NOT NULL,
    "optionBId" TEXT NOT NULL,
    CONSTRAINT "MenuConflict_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuConflict_a_fkey" FOREIGN KEY ("tenantId","optionAId") REFERENCES "MenuOption" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuConflict_b_fkey" FOREIGN KEY ("tenantId","optionBId") REFERENCES "MenuOption" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MenuConflict_order_check" CHECK ("optionAId" < "optionBId")
);

CREATE UNIQUE INDEX "MenuConflict_tenantId_optionAId_optionBId_key" ON "MenuConflict"("tenantId","optionAId","optionBId");

-- Lo que el cliente eligió en un ítem de comanda (inmutable): precio de esa fila, si es algo que se quitó, la mitad y qué insumo se descuenta
CREATE TABLE "PosOrderItemOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "optionId" TEXT,
    "groupName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "isRemoval" BOOLEAN NOT NULL DEFAULT false,
    "placement" TEXT,
    "consumeProductId" TEXT,
    "consumeQty" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PosOrderItemOption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderItemOption_item_fkey" FOREIGN KEY ("itemId") REFERENCES "PosOrderItem" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderItemOption_qty_check" CHECK ("quantity" BETWEEN 1 AND 20 AND "priceCents" >= 0 AND "consumeQty" >= 0),
    CONSTRAINT "PosOrderItemOption_placement_check" CHECK ("placement" IS NULL OR "placement" IN ('LEFT','RIGHT'))
);

CREATE INDEX "PosOrderItemOption_tenantId_itemId_idx" ON "PosOrderItemOption"("tenantId","itemId");

-- Insumos que descontó un cargo configurado (para devolverlos exactamente si el cargo se anula)
CREATE TABLE "AccountLineOption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "AccountLineOption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AccountLineOption_line_fkey" FOREIGN KEY ("lineId") REFERENCES "AccountLine" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AccountLineOption_qty_check" CHECK ("quantity" > 0)
);

CREATE UNIQUE INDEX "AccountLineOption_tenantId_lineId_productId_key" ON "AccountLineOption"("tenantId","lineId","productId");

CREATE TRIGGER "PosOrderItemOption_immutable" BEFORE UPDATE ON "PosOrderItemOption"
BEGIN SELECT RAISE(ABORT, 'Lo elegido en un ítem no se edita'); END;

CREATE TRIGGER "AccountLineOption_immutable" BEFORE UPDATE ON "AccountLineOption"
BEGIN SELECT RAISE(ABORT, 'El consumo de un cargo no se edita'); END;
