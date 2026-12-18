# V2-4 · Membresías, paquetes y fidelización

Cuarta fase de la actualización integral V2. Rama `v2-4-membresias` (basada en `v2-3-pos-cocina`); migración **0029** (`0029_memberships`), aditiva (7 tablas nuevas, ninguna columna nueva en tablas existentes), **solo aplicada en la base local**. Nada de esto está en producción.

## 1. Qué había y qué se añadió

| Requisito | Antes | Ahora |
|---|---|---|
| Planes de membresía (semanal, mensual, familiar, premium, por horas, personalizada) con precio, duración, beneficios, horas, visitas, restricciones, descuentos, niños incluidos, renovación y estado | No existían | **Planes configurables** (`/memberships/plans`): precio, duración en días (o sin vencimiento), visitas incluidas, bolsa de horas, tope de minutos por visita, crédito para productos, descuento, niños incluidos, compartible entre hermanos, días de la semana permitidos, beneficios y restricciones en texto, renovable y activo |
| Paquetes prepago (5 horas, 10 visitas, familiar, combinados con cafetería) | Solo cuponeras en minutos (se conservan) | Un paquete es un plan con saldo y sin vencimiento obligatorio; el combinado ludoteca + cafetería lleva **crédito para productos** |
| Descuento automático de horas y visitas, sin descontar dos veces | — | Al cobrar la salida de ludoteca la membresía cubre el bloque contratado (todo, hasta el tope por visita o hasta lo que quede en la bolsa), consume **una visita** y/o los **minutos**, aplica el descuento y el crédito; el historial tiene un índice único por membresía y sesión |
| Control: activas, por vencer, vencidas, horas disponibles, visitas restantes, historial, renovaciones, pagos pendientes | — | `/memberships` con KPIs y filtros; ficha con saldos, niños, **historial de utilización inmutable**, renovación, cancelación con motivo y **ajuste de saldos** con motivo; tarjeta en el dashboard y chip «Membresía» en la pantalla en vivo |
| Compartir entre hermanos o familiares | — | Planes con varios niños incluidos o «compartible»: se agregan o quitan niños dentro del tope (lo vigila la base de datos) |
| Pagos pendientes | — | Se puede vender con pago pendiente; no se usa hasta cobrarla |
| Puntos, recompensas, cupones, descuentos, promociones | Puntos por compras, canje por descuento en caja, cupones y campañas (Fase 13) | Se conservan y se amplían: **catálogo de recompensas** canjeables con puntos (minutos de ludoteca para un menor o cupón de un solo uso), con idempotencia y sin saldos negativos |
| Beneficios por frecuencia | — | **Reglas por frecuencia** (X visitas cerradas en N días → descuento) aplicadas solas en el cobro de ludoteca |
| Historial de clientes frecuentes | — | Tabla de clientes frecuentes (visitas, cobrado y puntos de los últimos 90 días) |

## 2. Decisiones de diseño

- **Copia de condiciones.** Cada membresía guarda una copia de las condiciones del plan al venderla; editar o desactivar el plan después no cambia lo ya vendido (un disparador lo impide).
- **Saldos con NULL = sin límite.** Un pase mensual ilimitado no consume nada pero deja su uso en el historial. Los saldos se descuentan con sentencias condicionadas (nunca negativos, ni con salidas simultáneas) y siempre en la **misma transacción del cobro**: si algo falla, no se vende ni se descuenta nada.
- **Orden de beneficios en el cobro.** 1) la membresía cubre parte o todo el bloque contratado (crédito en la venta, área Ludoteca); 2) el saldo prepago (cuponera) cubre lo que reste; 3) descuento en porcentaje sobre lo que aún se debe de tiempo y productos (el mayor entre el de la membresía y el beneficio por frecuencia; **no se suman**); 4) crédito para productos solo contra productos y sin pasar de su saldo. El total nunca es negativo.
- **Qué membresía se usa.** Entre varias vigentes del niño, la que vence antes, luego la de menor saldo.
- **Venta en caja.** La compra es una venta `PREPAID_PACKAGE` con área **Membresías**, medios de pago configurables y comprobante electrónico opcional.
- **Renovación manual.** Renovar crea una membresía nueva (precio y condiciones de hoy) que empieza al día siguiente del vencimiento y cubre a los mismos niños; la anterior queda en el historial y no se puede renovar dos veces.
- **Módulo nuevo «Membresías y paquetes»** (requiere Ludoteca); permisos `memberships:sell` (propietario, administrador y recepción) y `memberships:manage` (propietario y administrador: planes, cancelar, ajustar, quitar niños). Las recompensas y reglas de frecuencia pertenecen al módulo Marketing (`marketing:manage` configura; `coupons:view` canjea en caja).
- **Compatibilidad antes de migrar.** Sin la 0029 el cobro de ludoteca, la lista de ludoteca y el dashboard funcionan como siempre; lo nuevo explica qué falta y se activa solo al migrar (prueba por etapas).

## 3. Base de datos (0029, solo local)

`MembershipPlan`, `Membership`, `MembershipChild`, `MembershipLedger` (inmutable), `LoyaltyReward`, `LoyaltyRewardRedemption` (inmutable) y `FrequencyRule`, con restricciones `CHECK` (importes, porcentajes, fechas, días, saldos ≥ 0, cancelación con motivo), clave única de uso por sesión, claves foráneas compuestas por establecimiento y disparadores (historial inmutable, condiciones no editables, membresía cancelada final, tope de niños). `rollback.sql` incluido.

## 4. Verificación

Ver el informe de la fase. Resumen: TypeScript, ESLint (0 avisos), `prisma validate` y `next build` pasan; pruebas unitarias (planes, fechas, estados, cobertura, descuentos, prioridad, recompensas), de integración (`tests/remote.memberships.test.ts`: venta idempotente, pago pendiente, pase ilimitado, paquete de visitas con salidas simultáneas, bolsa de horas, descuento + crédito + frecuencia, restricción por día, vencida, cancelada, renovación, ajustes, niños, recompensas con canjes simultáneos, clientes frecuentes y aislamiento entre establecimientos), compatibilidad por etapas (0028 sin 0029 → con 0029) y de navegador (`e2e/memberships.spec.ts`).

## 5. Qué no está hecho / límites

- **Renovación automática con cobro:** hoy es manual (se marca «renovar» y se avisa en la lista de por vencer); cobrar sin el cliente presente requiere un medio de pago guardado (pasarela), que no está contratada.
- **Avisos por WhatsApp de vencimiento:** no se envían (el motor de automatizaciones existe, pero requiere plantillas de Meta aprobadas y no se verificó con una cuenta real).
- **Paquetes de talleres:** la estructura (visitas/crédito) está lista; el uso en talleres llega con la V2-5.
- **Membresías en el portal de padres:** V2-7.
- **Descuento de la membresía en el POS de cafetería** (fuera de la salida de ludoteca): solo se aplica en el cobro de la sesión; las ventas de mesa no consultan membresías.
- **Rendimiento con volúmenes reales:** no medido.
