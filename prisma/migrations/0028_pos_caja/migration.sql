-- V2-3 POS, caja central por áreas, comandas, cocina y mapa de mesas.
-- Migración ADITIVA: solo tablas nuevas (ninguna columna nueva en Sale, CashRegisterSession, Account, Product ni en otra tabla existente: el código nuevo funciona antes de aplicarla).
-- Único objeto existente que se toca: el disparador "AccountLine_immutable" (0025), que deja de vigilar la columna "accountId" para permitir dividir y unir cuentas;
-- el cambio de cuenta de un cargo lo vigila el disparador nuevo "AccountLine_move_logged" (exige su registro en "AccountMove" y que ambas cuentas estén abiertas).
-- Reversión manual: ver rollback.sql (solo si no hay datos que conservar).

-- Métodos de pago configurables por establecimiento (Efectivo, Yape, Plin, Tarjeta, Transferencia y otros). "base" = en qué columna de caja suma (solo EFECTIVO toca el cajón)
CREATE TABLE "PaymentMethodConfig" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "base" TEXT NOT NULL,
    "requiresReference" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PaymentMethodConfig_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentMethodConfig_code_check" CHECK (length("code") BETWEEN 2 AND 24 AND "code" NOT GLOB '*[^A-Z0-9_]*'),
    CONSTRAINT "PaymentMethodConfig_label_check" CHECK (length(trim("label")) BETWEEN 1 AND 30),
    CONSTRAINT "PaymentMethodConfig_base_check" CHECK ("base" IN ('EFECTIVO','YAPE_PLIN','TARJETA','TRANSFERENCIA'))
);

CREATE UNIQUE INDEX "PaymentMethodConfig_tenantId_code_key" ON "PaymentMethodConfig"("tenantId","code");

-- Cómo se pagó cada venta (inmutable): una fila por método usado, con su etiqueta de ese momento. Las columnas de Sale siguen sumando por "base".
CREATE TABLE "SalePayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "methodCode" TEXT NOT NULL,
    "methodLabel" TEXT NOT NULL,
    "base" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reference" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalePayment_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalePayment_sale_fkey" FOREIGN KEY ("tenantId","saleId") REFERENCES "Sale" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalePayment_amount_check" CHECK ("amountCents" > 0),
    CONSTRAINT "SalePayment_base_check" CHECK ("base" IN ('EFECTIVO','YAPE_PLIN','TARJETA','TRANSFERENCIA')),
    CONSTRAINT "SalePayment_reference_check" CHECK ("reference" IS NULL OR length("reference") <= 60)
);

CREATE INDEX "SalePayment_tenantId_saleId_idx" ON "SalePayment"("tenantId","saleId");

-- A qué área de caja pertenece cada parte de una venta (inmutable). La suma de las áreas de una venta es su total.
CREATE TABLE "SaleArea" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "areaKey" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SaleArea_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleArea_sale_fkey" FOREIGN KEY ("tenantId","saleId") REFERENCES "Sale" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleArea_area_check" CHECK ("areaKey" IN ('LUDOTECA','CAFETERIA','TALLERES','CUMPLEANOS','MEMBRESIAS','ADICIONALES','GUARDERIA'))
);

CREATE UNIQUE INDEX "SaleArea_tenantId_saleId_areaKey_key" ON "SaleArea"("tenantId","saleId","areaKey");
CREATE INDEX "SaleArea_tenantId_areaKey_idx" ON "SaleArea"("tenantId","areaKey");

-- Área de caja de cada producto (sin fila: Cafetería)
CREATE TABLE "ProductArea" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "areaKey" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProductArea_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductArea_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ProductArea_area_check" CHECK ("areaKey" IN ('LUDOTECA','CAFETERIA','TALLERES','CUMPLEANOS','MEMBRESIAS','ADICIONALES','GUARDERIA'))
);

CREATE UNIQUE INDEX "ProductArea_tenantId_productId_key" ON "ProductArea"("tenantId","productId");

-- Ingresos y retiros de efectivo del cajón durante el turno (inmutable). El efectivo esperado los incluye.
CREATE TABLE "CashMovement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "cashRegisterSessionId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "authorizedById" TEXT,
    "idempotencyKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashMovement_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CashMovement_session_fkey" FOREIGN KEY ("tenantId","cashRegisterSessionId") REFERENCES "CashRegisterSession" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CashMovement_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CashMovement_type_check" CHECK ("type" IN ('DEPOSIT','WITHDRAWAL')),
    CONSTRAINT "CashMovement_amount_check" CHECK ("amountCents" > 0),
    CONSTRAINT "CashMovement_reason_check" CHECK (length(trim("reason")) BETWEEN 3 AND 120)
);

CREATE UNIQUE INDEX "CashMovement_tenantId_idempotencyKey_key" ON "CashMovement"("tenantId","idempotencyKey");
CREATE INDEX "CashMovement_tenantId_cashRegisterSessionId_idx" ON "CashMovement"("tenantId","cashRegisterSessionId");

-- Devoluciones de ventas (inmutable): la venta cerrada NO se modifica; la devolución es un registro aparte con su responsable y su autorización
CREATE TABLE "SaleRefund" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "cashRegisterSessionId" TEXT NOT NULL,
    "areaKey" TEXT,
    "base" TEXT NOT NULL,
    "methodCode" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "authorizedById" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SaleRefund_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleRefund_sale_fkey" FOREIGN KEY ("tenantId","saleId") REFERENCES "Sale" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleRefund_session_fkey" FOREIGN KEY ("tenantId","cashRegisterSessionId") REFERENCES "CashRegisterSession" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleRefund_createdBy_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SaleRefund_base_check" CHECK ("base" IN ('EFECTIVO','YAPE_PLIN','TARJETA','TRANSFERENCIA')),
    CONSTRAINT "SaleRefund_area_check" CHECK ("areaKey" IS NULL OR "areaKey" IN ('LUDOTECA','CAFETERIA','TALLERES','CUMPLEANOS','MEMBRESIAS','ADICIONALES','GUARDERIA')),
    CONSTRAINT "SaleRefund_amount_check" CHECK ("amountCents" > 0),
    CONSTRAINT "SaleRefund_reason_check" CHECK (length(trim("reason")) BETWEEN 3 AND 120)
);

CREATE UNIQUE INDEX "SaleRefund_tenantId_idempotencyKey_key" ON "SaleRefund"("tenantId","idempotencyKey");
CREATE INDEX "SaleRefund_tenantId_saleId_idx" ON "SaleRefund"("tenantId","saleId");
CREATE INDEX "SaleRefund_tenantId_createdAt_idx" ON "SaleRefund"("tenantId","createdAt");

-- Mesas del local y su posición en el mapa (en porcentaje del plano: 0 a 100)
CREATE TABLE "DiningTable" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "zone" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 4,
    "posX" INTEGER NOT NULL DEFAULT 10,
    "posY" INTEGER NOT NULL DEFAULT 10,
    "shape" TEXT NOT NULL DEFAULT 'SQUARE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DiningTable_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DiningTable_name_check" CHECK (length(trim("name")) BETWEEN 1 AND 30),
    CONSTRAINT "DiningTable_zone_check" CHECK ("zone" IS NULL OR length("zone") <= 30),
    CONSTRAINT "DiningTable_capacity_check" CHECK ("capacity" BETWEEN 1 AND 50),
    CONSTRAINT "DiningTable_pos_check" CHECK ("posX" BETWEEN 0 AND 100 AND "posY" BETWEEN 0 AND 100),
    CONSTRAINT "DiningTable_shape_check" CHECK ("shape" IN ('SQUARE','ROUND','RECT'))
);

CREATE UNIQUE INDEX "DiningTable_tenantId_id_key" ON "DiningTable"("tenantId","id");
CREATE UNIQUE INDEX "DiningTable_tenantId_name_key" ON "DiningTable"("tenantId","name");

-- Datos de servicio de una cuenta de mesa/pedido (Account de tipo TAB): mesa, para llevar o mostrador, y si se pidió la cuenta
CREATE TABLE "TabInfo" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "serviceKind" TEXT NOT NULL,
    "tableId" TEXT,
    "customerName" TEXT,
    "guests" INTEGER,
    "billRequestedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TabInfo_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TabInfo_account_fkey" FOREIGN KEY ("tenantId","accountId") REFERENCES "Account" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TabInfo_table_fkey" FOREIGN KEY ("tenantId","tableId") REFERENCES "DiningTable" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "TabInfo_kind_check" CHECK ("serviceKind" IN ('TABLE','TAKEAWAY','COUNTER','QR')),
    CONSTRAINT "TabInfo_table_required_check" CHECK ("serviceKind" <> 'TABLE' OR "tableId" IS NOT NULL),
    CONSTRAINT "TabInfo_customer_check" CHECK ("customerName" IS NULL OR length("customerName") <= 60),
    CONSTRAINT "TabInfo_guests_check" CHECK ("guests" IS NULL OR "guests" BETWEEN 1 AND 99)
);

CREATE UNIQUE INDEX "TabInfo_tenantId_accountId_key" ON "TabInfo"("tenantId","accountId");
CREATE INDEX "TabInfo_tenantId_tableId_idx" ON "TabInfo"("tenantId","tableId");

-- Comanda (una ronda de pedido). Flujo: RECEIVED → CONFIRMED → PREPARING → READY → DELIVERED, o CANCELLED con motivo (con autorización si ya estaba en preparación)
CREATE TABLE "PosOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'POS',
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "notes" TEXT,
    "idempotencyKey" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "confirmedAt" DATETIME,
    "preparingAt" DATETIME,
    "readyAt" DATETIME,
    "deliveredAt" DATETIME,
    "cancelledAt" DATETIME,
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "authorizedById" TEXT,
    CONSTRAINT "PosOrder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrder_account_fkey" FOREIGN KEY ("tenantId","accountId") REFERENCES "Account" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrder_source_check" CHECK ("source" IN ('POS','QR')),
    CONSTRAINT "PosOrder_status_check" CHECK ("status" IN ('RECEIVED','CONFIRMED','PREPARING','READY','DELIVERED','CANCELLED')),
    CONSTRAINT "PosOrder_notes_check" CHECK ("notes" IS NULL OR length("notes") <= 200),
    CONSTRAINT "PosOrder_cancel_check" CHECK ("status" <> 'CANCELLED' OR ("cancelReason" IS NOT NULL AND length(trim("cancelReason")) >= 3))
);

CREATE UNIQUE INDEX "PosOrder_tenantId_id_key" ON "PosOrder"("tenantId","id");
CREATE UNIQUE INDEX "PosOrder_tenantId_number_key" ON "PosOrder"("tenantId","number");
CREATE UNIQUE INDEX "PosOrder_tenantId_idempotencyKey_key" ON "PosOrder"("tenantId","idempotencyKey");
CREATE INDEX "PosOrder_tenantId_status_idx" ON "PosOrder"("tenantId","status");
CREATE INDEX "PosOrder_tenantId_accountId_idx" ON "PosOrder"("tenantId","accountId");

-- Ítems de la comanda. "accountLineId" = el cargo en la cuenta (se asigna al confirmar, que es cuando se descuenta el inventario)
CREATE TABLE "PosOrderItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "notes" TEXT,
    "accountLineId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PosOrderItem_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderItem_order_fkey" FOREIGN KEY ("tenantId","orderId") REFERENCES "PosOrder" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderItem_product_fkey" FOREIGN KEY ("tenantId","productId") REFERENCES "Product" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderItem_quantity_check" CHECK ("quantity" BETWEEN 1 AND 1000),
    CONSTRAINT "PosOrderItem_notes_check" CHECK ("notes" IS NULL OR length("notes") <= 120)
);

CREATE UNIQUE INDEX "PosOrderItem_tenantId_accountLineId_key" ON "PosOrderItem"("tenantId","accountLineId");
CREATE INDEX "PosOrderItem_tenantId_orderId_idx" ON "PosOrderItem"("tenantId","orderId");

-- Bitácora de cada cambio de estado de una comanda (inmutable)
CREATE TABLE "PosOrderEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "userId" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PosOrderEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderEvent_order_fkey" FOREIGN KEY ("tenantId","orderId") REFERENCES "PosOrder" ("tenantId","id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PosOrderEvent_note_check" CHECK ("note" IS NULL OR length("note") <= 200)
);

CREATE INDEX "PosOrderEvent_tenantId_orderId_idx" ON "PosOrderEvent"("tenantId","orderId");

-- Registro de cada cargo que cambia de cuenta (dividir o unir cuentas): inmutable
CREATE TABLE "AccountMove" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "fromAccountId" TEXT NOT NULL,
    "toAccountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountMove_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AccountMove_kind_check" CHECK ("kind" IN ('SPLIT','MERGE')),
    CONSTRAINT "AccountMove_diff_check" CHECK ("fromAccountId" <> "toAccountId")
);

CREATE INDEX "AccountMove_tenantId_lineId_idx" ON "AccountMove"("tenantId","lineId");

-- Inmutabilidad (solo se agregan filas; borrar queda para la depuración de datos de demostración)
CREATE TRIGGER "SalePayment_immutable" BEFORE UPDATE ON "SalePayment"
BEGIN SELECT RAISE(ABORT, 'El detalle de pago de una venta no se edita'); END;

CREATE TRIGGER "SaleArea_immutable" BEFORE UPDATE ON "SaleArea"
BEGIN SELECT RAISE(ABORT, 'El área de una venta no se edita'); END;

CREATE TRIGGER "CashMovement_immutable" BEFORE UPDATE ON "CashMovement"
BEGIN SELECT RAISE(ABORT, 'Un movimiento de caja no se edita'); END;

CREATE TRIGGER "SaleRefund_immutable" BEFORE UPDATE ON "SaleRefund"
BEGIN SELECT RAISE(ABORT, 'Una devolución no se edita'); END;

CREATE TRIGGER "PosOrderEvent_immutable" BEFORE UPDATE ON "PosOrderEvent"
BEGIN SELECT RAISE(ABORT, 'La bitácora de la comanda no se edita'); END;

CREATE TRIGGER "AccountMove_immutable" BEFORE UPDATE ON "AccountMove"
BEGIN SELECT RAISE(ABORT, 'El registro de un cambio de cuenta no se edita'); END;

CREATE TRIGGER "PosOrderItem_immutable" BEFORE UPDATE OF "tenantId","orderId","productId","description","quantity","unitPriceCents","notes","createdAt" ON "PosOrderItem"
BEGIN SELECT RAISE(ABORT, 'Un ítem de comanda no se edita'); END;

-- Un retiro/ingreso o una devolución solo entra en un turno ABIERTO
CREATE TRIGGER "CashMovement_open_insert" BEFORE INSERT ON "CashMovement" WHEN (SELECT "status" FROM "CashRegisterSession" WHERE "id" = NEW."cashRegisterSessionId" AND "tenantId" = NEW."tenantId") <> 'OPEN'
BEGIN SELECT RAISE(ABORT, 'El turno de caja está cerrado'); END;

CREATE TRIGGER "SaleRefund_open_insert" BEFORE INSERT ON "SaleRefund" WHEN (SELECT "status" FROM "CashRegisterSession" WHERE "id" = NEW."cashRegisterSessionId" AND "tenantId" = NEW."tenantId") <> 'OPEN'
BEGIN SELECT RAISE(ABORT, 'El turno de caja está cerrado'); END;

-- Lo devuelto con un medio de pago nunca supera lo cobrado con ese medio (vale también con devoluciones simultáneas)
CREATE TRIGGER "SaleRefund_limit" BEFORE INSERT ON "SaleRefund" WHEN (SELECT COALESCE(SUM(r."amountCents"), 0) FROM "SaleRefund" r WHERE r."tenantId" = NEW."tenantId" AND r."saleId" = NEW."saleId" AND r."base" = NEW."base") + NEW."amountCents" > COALESCE((SELECT CASE NEW."base" WHEN 'EFECTIVO' THEN s."cashCents" WHEN 'YAPE_PLIN' THEN s."yapePlinCents" WHEN 'TARJETA' THEN s."cardCents" ELSE s."transferCents" END FROM "Sale" s WHERE s."tenantId" = NEW."tenantId" AND s."id" = NEW."saleId"), 0)
BEGIN SELECT RAISE(ABORT, 'La devolución supera lo cobrado con ese medio de pago'); END;

-- Dividir y unir cuentas: un cargo puede cambiar de cuenta (solo entre cuentas abiertas, sin estar anulado y dejando su registro en AccountMove). Nada más del cargo se puede editar.
DROP TRIGGER "AccountLine_immutable";

CREATE TRIGGER "AccountLine_immutable" BEFORE UPDATE OF "tenantId","kind","productId","description","quantity","unitPriceCents","totalCents","included","idempotencyKey","createdById","createdAt" ON "AccountLine"
BEGIN SELECT RAISE(ABORT, 'Un cargo de cuenta no se edita: anúlalo y vuelve a cargarlo'); END;

CREATE TRIGGER "AccountLine_move_logged" BEFORE UPDATE OF "accountId" ON "AccountLine" WHEN NEW."accountId" <> OLD."accountId" AND (OLD."voidedAt" IS NOT NULL OR (SELECT "status" FROM "Account" WHERE "id" = OLD."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN' OR (SELECT "status" FROM "Account" WHERE "id" = NEW."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN' OR NOT EXISTS (SELECT 1 FROM "AccountMove" m WHERE m."tenantId" = OLD."tenantId" AND m."lineId" = OLD."id" AND m."fromAccountId" = OLD."accountId" AND m."toAccountId" = NEW."accountId"))
BEGIN SELECT RAISE(ABORT, 'Un cargo solo cambia de cuenta entre cuentas abiertas, sin estar anulado y con su registro de movimiento'); END;
