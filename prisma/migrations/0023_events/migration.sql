-- Fase 6b: eventos y shows (catálogo de paquetes y extras, líneas de reserva, personal, kits y devoluciones).
-- Migración ADITIVA: solo tablas nuevas; no se añaden columnas a Reservation ni a ninguna tabla existente (el código nuevo funciona antes de aplicarla y
-- las reservas anteriores conservan su total guardado). Importes en céntimos enteros.

-- EventPackage: paquetes del catálogo (adelanto sugerido en puntos básicos del total: 5000 = 50 %)
CREATE TABLE "EventPackage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "serviceType" TEXT NOT NULL,
    "basePriceCents" INTEGER NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 120,
    "includedGuests" INTEGER NOT NULL DEFAULT 0,
    "advanceBp" INTEGER NOT NULL DEFAULT 0,
    "checklist" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EventPackage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EventPackage_service_check" CHECK ("serviceType" IN ('LUDOTECA','CUMPLEANOS','GUARDERIA','EVENTO')),
    CONSTRAINT "EventPackage_price_check" CHECK ("basePriceCents" >= 0),
    CONSTRAINT "EventPackage_duration_check" CHECK ("durationMinutes" BETWEEN 15 AND 1440),
    CONSTRAINT "EventPackage_guests_check" CHECK ("includedGuests" >= 0),
    CONSTRAINT "EventPackage_advance_check" CHECK ("advanceBp" BETWEEN 0 AND 10000)
);

CREATE UNIQUE INDEX "EventPackage_tenantId_name_key" ON "EventPackage"("tenantId", "name");
CREATE INDEX "EventPackage_tenantId_isActive_idx" ON "EventPackage"("tenantId", "isActive");

-- EventExtra: extras y kits de show (unit: FIXED, PER_GUEST o PER_HOUR; kit = insumos del inventario por unidad)
CREATE TABLE "EventExtra" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'FIXED',
    "kit" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EventExtra_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "EventExtra_price_check" CHECK ("priceCents" >= 0),
    CONSTRAINT "EventExtra_unit_check" CHECK ("unit" IN ('FIXED','PER_GUEST','PER_HOUR'))
);

CREATE UNIQUE INDEX "EventExtra_tenantId_name_key" ON "EventExtra"("tenantId", "name");
CREATE INDEX "EventExtra_tenantId_isActive_idx" ON "EventExtra"("tenantId", "isActive");

-- ReservationLine: detalle cobrado de una reserva, con nombre y precio de ese momento (totalCents = quantity x unitPriceCents)
CREATE TABLE "ReservationLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'FIXED',
    "baseQuantity" INTEGER NOT NULL DEFAULT 1,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPriceCents" INTEGER NOT NULL,
    "totalCents" INTEGER NOT NULL,
    "kit" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReservationLine_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReservationLine_reservation_fkey" FOREIGN KEY ("tenantId", "reservationId") REFERENCES "Reservation" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReservationLine_kind_check" CHECK ("kind" IN ('PACKAGE','EXTRA','CUSTOM')),
    CONSTRAINT "ReservationLine_unit_check" CHECK ("unit" IN ('FIXED','PER_GUEST','PER_HOUR')),
    CONSTRAINT "ReservationLine_qty_check" CHECK ("baseQuantity" >= 1 AND "quantity" >= 1),
    CONSTRAINT "ReservationLine_total_check" CHECK ("totalCents" = "quantity" * "unitPriceCents")
);

CREATE INDEX "ReservationLine_tenantId_reservationId_idx" ON "ReservationLine"("tenantId", "reservationId");

-- ReservationStaff: personal asignado al evento
CREATE TABLE "ReservationStaff" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "label" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReservationStaff_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReservationStaff_reservation_fkey" FOREIGN KEY ("tenantId", "reservationId") REFERENCES "Reservation" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ReservationStaff_tenantId_reservationId_userId_key" ON "ReservationStaff"("tenantId", "reservationId", "userId");

-- ReservationKitUse: consumo de insumos de un kit al completar (único por línea e insumo: no se descuenta dos veces)
CREATE TABLE "ReservationKitUse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "shortage" INTEGER NOT NULL DEFAULT 0,
    "stockMovementId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReservationKitUse_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReservationKitUse_reservation_fkey" FOREIGN KEY ("tenantId", "reservationId") REFERENCES "Reservation" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReservationKitUse_qty_check" CHECK ("quantity" >= 0 AND "shortage" >= 0)
);

CREATE UNIQUE INDEX "ReservationKitUse_tenantId_lineId_productId_key" ON "ReservationKitUse"("tenantId", "lineId", "productId");
CREATE INDEX "ReservationKitUse_tenantId_reservationId_idx" ON "ReservationKitUse"("tenantId", "reservationId");

-- Refund: devolución de un adelanto o abono (inmutable; con motivo; ligada al turno de caja)
CREATE TABLE "Refund" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "cashRegisterSessionId" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Refund_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Refund_amount_check" CHECK ("amountCents" > 0),
    CONSTRAINT "Refund_method_check" CHECK ("method" IN ('EFECTIVO','YAPE_PLIN','TARJETA','TRANSFERENCIA')),
    CONSTRAINT "Refund_reason_check" CHECK (length(trim("reason")) >= 5)
);

CREATE UNIQUE INDEX "Refund_tenantId_idempotencyKey_key" ON "Refund"("tenantId", "idempotencyKey");
CREATE INDEX "Refund_tenantId_reservationId_idx" ON "Refund"("tenantId", "reservationId");
CREATE INDEX "Refund_tenantId_createdAt_idx" ON "Refund"("tenantId", "createdAt");

-- Inmutable: no se permite UPDATE (el DELETE no se bloquea, como en PrepaidLedger y PickupEvent: lo necesita el borrado administrativo de un establecimiento)
CREATE TRIGGER "Refund_no_update" BEFORE UPDATE ON "Refund"
BEGIN SELECT RAISE(ABORT, 'Refund es inmutable'); END;
