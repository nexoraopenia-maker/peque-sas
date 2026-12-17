-- V2-2 Catálogo, recetas e inventario: categorías, ficha ampliada del producto (foto, costo, disponibilidad, tipo), historial de precios y costos,
-- recetas con descuento idempotente de ingredientes, tipo de movimiento de inventario, proveedores y compras.
-- Migración ADITIVA: solo tablas nuevas; NO se añaden columnas a Product, StockMovement ni a ninguna tabla existente (el código nuevo funciona antes de aplicarla).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

-- Categorías del catálogo (Cafés, Helados, Waffles, Bebidas, Snacks, Toppings…): las define cada establecimiento
CREATE TABLE "ProductCategory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProductCategory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductCategory_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 60)
);

CREATE UNIQUE INDEX "ProductCategory_tenantId_id_key" ON "ProductCategory"("tenantId","id");
CREATE UNIQUE INDEX "ProductCategory_tenantId_name_key" ON "ProductCategory"("tenantId","name");

-- Ficha ampliada del producto (lateral a Product): tipo, categoría, descripción, foto, costo por unidad, disponibilidad y modo de descuento de stock
CREATE TABLE "ProductDetail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'FINISHED',
    "sellable" BOOLEAN NOT NULL DEFAULT true,
    "categoryId" TEXT,
    "description" TEXT,
    "imageKey" TEXT,
    "unitCostMilli" INTEGER,
    "availability" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "availabilityUntil" DATETIME,
    "availabilityNote" TEXT,
    "stockMode" TEXT NOT NULL DEFAULT 'OWN',
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProductDetail_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductDetail_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductDetail_category_fkey" FOREIGN KEY ("tenantId","categoryId") REFERENCES "ProductCategory" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductDetail_kind_check" CHECK ("kind" IN ('FINISHED','INGREDIENT','SUPPLY','TOPPING','PACKAGING')),
    CONSTRAINT "ProductDetail_availability_check" CHECK ("availability" IN ('AVAILABLE','SOLD_OUT','HIDDEN','COMING_SOON')),
    CONSTRAINT "ProductDetail_stockMode_check" CHECK ("stockMode" IN ('OWN','RECIPE')),
    CONSTRAINT "ProductDetail_cost_check" CHECK ("unitCostMilli" IS NULL OR "unitCostMilli" BETWEEN 0 AND 1000000000),
    CONSTRAINT "ProductDetail_text_check" CHECK (("description" IS NULL OR length("description") <= 500) AND ("availabilityNote" IS NULL OR length("availabilityNote") <= 200) AND ("imageKey" IS NULL OR length("imageKey") <= 300))
);

CREATE UNIQUE INDEX "ProductDetail_tenantId_productId_key" ON "ProductDetail"("tenantId","productId");
CREATE INDEX "ProductDetail_tenantId_categoryId_idx" ON "ProductDetail"("tenantId","categoryId");

-- Historial de precios y costos (inmutable): quién cambió qué, de cuánto a cuánto y por qué
CREATE TABLE "ProductPriceChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "oldValue" INTEGER,
    "newValue" INTEGER NOT NULL,
    "reason" TEXT,
    "changedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductPriceChange_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductPriceChange_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductPriceChange_field_check" CHECK ("field" IN ('PRICE','COST')),
    CONSTRAINT "ProductPriceChange_value_check" CHECK (("oldValue" IS NULL OR "oldValue" >= 0) AND "newValue" >= 0)
);

CREATE INDEX "ProductPriceChange_tenantId_productId_createdAt_idx" ON "ProductPriceChange"("tenantId","productId","createdAt");

CREATE TRIGGER "ProductPriceChange_immutable" BEFORE UPDATE ON "ProductPriceChange"
BEGIN SELECT RAISE(ABORT, 'El historial de precios no se edita'); END;

-- Receta (ficha técnica) de un producto: qué ingredientes y cuánto de cada uno se consumen por unidad vendida
CREATE TABLE "Recipe" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Recipe_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Recipe_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Recipe_notes_check" CHECK ("notes" IS NULL OR length("notes") <= 1000)
);

CREATE UNIQUE INDEX "Recipe_tenantId_id_key" ON "Recipe"("tenantId","id");
CREATE UNIQUE INDEX "Recipe_tenantId_productId_key" ON "Recipe"("tenantId","productId");

CREATE TABLE "RecipeItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "recipeId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "RecipeItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RecipeItem_recipe_fkey" FOREIGN KEY ("tenantId","recipeId") REFERENCES "Recipe" ("tenantId","id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecipeItem_ingredient_fkey" FOREIGN KEY ("tenantId","ingredientId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "RecipeItem_quantity_check" CHECK ("quantity" BETWEEN 1 AND 1000000)
);

CREATE UNIQUE INDEX "RecipeItem_recipeId_ingredientId_key" ON "RecipeItem"("recipeId","ingredientId");
CREATE INDEX "RecipeItem_tenantId_ingredientId_idx" ON "RecipeItem"("tenantId","ingredientId");

CREATE TRIGGER "RecipeItem_not_self" BEFORE INSERT ON "RecipeItem" WHEN NEW."ingredientId" = (SELECT "productId" FROM "Recipe" WHERE "id" = NEW."recipeId")
BEGIN SELECT RAISE(ABORT, 'Un producto no puede ser ingrediente de sí mismo'); END;

-- Tipo y origen de cada movimiento de inventario (lateral a StockMovement, inmutable)
CREATE TABLE "StockMovementDetail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "movementId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "purchaseId" TEXT,
    "unitCostMilli" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockMovementDetail_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockMovementDetail_movement_fkey" FOREIGN KEY ("movementId") REFERENCES "StockMovement" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockMovementDetail_kind_check" CHECK ("kind" IN ('PURCHASE','ENTRY','SALE','CONSUMPTION','WASTE','ADJUSTMENT','RETURN')),
    CONSTRAINT "StockMovementDetail_cost_check" CHECK ("unitCostMilli" IS NULL OR "unitCostMilli" >= 0)
);

CREATE UNIQUE INDEX "StockMovementDetail_movementId_key" ON "StockMovementDetail"("movementId");
CREATE INDEX "StockMovementDetail_tenantId_kind_idx" ON "StockMovementDetail"("tenantId","kind");

CREATE TRIGGER "StockMovementDetail_immutable" BEFORE UPDATE ON "StockMovementDetail"
BEGIN SELECT RAISE(ABORT, 'El tipo de un movimiento de inventario no se edita'); END;

-- Libro de consumos por receta: garantiza que una misma venta descuente sus ingredientes UNA sola vez y permite devolver exactamente lo descontado
CREATE TABLE "StockConsumption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "ingredientId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "movementId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" DATETIME,
    "reversedMovementId" TEXT,
    CONSTRAINT "StockConsumption_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockConsumption_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockConsumption_ingredient_fkey" FOREIGN KEY ("tenantId","ingredientId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "StockConsumption_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "StockConsumption_reversal_check" CHECK (("reversedAt" IS NULL) = ("reversedMovementId" IS NULL))
);

CREATE UNIQUE INDEX "StockConsumption_source_key" ON "StockConsumption"("tenantId","sourceType","sourceId","productId","ingredientId");
CREATE INDEX "StockConsumption_tenantId_ingredientId_idx" ON "StockConsumption"("tenantId","ingredientId");

CREATE TRIGGER "StockConsumption_immutable" BEFORE UPDATE OF "tenantId","sourceType","sourceId","productId","ingredientId","quantity","movementId","createdAt" ON "StockConsumption"
BEGIN SELECT RAISE(ABORT, 'Un consumo por receta no se edita: se revierte'); END;

CREATE TRIGGER "StockConsumption_reverse_once" BEFORE UPDATE OF "reversedAt","reversedMovementId" ON "StockConsumption" WHEN OLD."reversedAt" IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'El consumo ya estaba revertido'); END;

-- Proveedores y compras (las compras son inmutables: un error se corrige con un movimiento de ajuste)
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Supplier_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Supplier_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 80)
);

CREATE UNIQUE INDEX "Supplier_tenantId_id_key" ON "Supplier"("tenantId","id");
CREATE UNIQUE INDEX "Supplier_tenantId_name_key" ON "Supplier"("tenantId","name");

CREATE TABLE "Purchase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "supplierId" TEXT,
    "reference" TEXT,
    "purchasedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totalCents" INTEGER NOT NULL,
    "notes" TEXT,
    "idempotencyKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Purchase_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Purchase_supplier_fkey" FOREIGN KEY ("tenantId","supplierId") REFERENCES "Supplier" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Purchase_total_check" CHECK ("totalCents" >= 0)
);

CREATE UNIQUE INDEX "Purchase_tenantId_id_key" ON "Purchase"("tenantId","id");
CREATE UNIQUE INDEX "Purchase_tenantId_idempotencyKey_key" ON "Purchase"("tenantId","idempotencyKey");
CREATE INDEX "Purchase_tenantId_purchasedAt_idx" ON "Purchase"("tenantId","purchasedAt");

CREATE TRIGGER "Purchase_immutable" BEFORE UPDATE ON "Purchase"
BEGIN SELECT RAISE(ABORT, 'Una compra registrada no se edita: corrige con un ajuste de inventario'); END;

CREATE TABLE "PurchaseItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitCostMilli" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    CONSTRAINT "PurchaseItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseItem_purchase_fkey" FOREIGN KEY ("tenantId","purchaseId") REFERENCES "Purchase" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseItem_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PurchaseItem_check" CHECK ("quantity" > 0 AND "unitCostMilli" >= 0 AND "totalCents" >= 0)
);

CREATE INDEX "PurchaseItem_tenantId_purchaseId_idx" ON "PurchaseItem"("tenantId","purchaseId");
CREATE INDEX "PurchaseItem_tenantId_productId_idx" ON "PurchaseItem"("tenantId","productId");

CREATE TRIGGER "PurchaseItem_immutable" BEFORE UPDATE ON "PurchaseItem"
BEGIN SELECT RAISE(ABORT, 'Una compra registrada no se edita: corrige con un ajuste de inventario'); END;
