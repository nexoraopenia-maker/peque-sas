# Eventos y shows (Fase 6b)

Estado: **implementado y probado** (unitarias, integración, compatibilidad por etapas y navegador). La migración **0023 NO está aplicada en producción**: hasta
entonces las reservas funcionan como antes (total manual) y lo nuevo explica qué falta (ver «Compatibilidad»).

## Qué incluye

**Catálogo** (`/reservations/catalog`, propietario y administrador): *paquetes* (servicio, precio base, duración, invitados incluidos, adelanto sugerido en % del total y
checklist de preparación) y *extras / kits de show* (precio por unidad, por invitado o por hora; opcionalmente con insumos del inventario). Se activan y desactivan; lo
inactivo deja de ofrecerse en reservas nuevas.

**Reserva con total calculado por el servidor.** Al reservar se elige paquete y extras; el servidor calcula el total con los precios de **hoy** (el navegador nunca fija precios),
sugiere el adelanto y copia el checklist del paquete. Cada línea guarda su nombre y precio: **cambiar el catálogo no altera reservas existentes**. Líneas, checklist y reserva se
guardan en la misma transacción (si el espacio está ocupado no queda nada a medias).

**Detalle económico** en la ficha: líneas, añadir extras, cargos o descuentos libres y quitar líneas (recalcula total y adelanto sugerido). El total **nunca puede quedar por debajo
de lo ya cobrado**: primero se devuelve la diferencia. Una reserva anterior con total manual pasa a una línea «Total acordado» al añadirle un extra.

**Editar y reprogramar** (reservas pendientes o confirmadas): fecha, horario, asistentes, espacio y contacto, con la **misma regla de disponibilidad que el alta** (aforo compartido o espacio
exclusivo + bloqueos), descontándose a sí misma, en **una sola sentencia SQL** (dos reprogramaciones simultáneas no superan el espacio). Si cambian invitados u horario, los extras por invitado o
por hora se recalculan. Si cambia la fecha o la hora, el recordatorio vuelve a quedar pendiente.

**Adelantos, saldos y pagos**: historial de pagos y devoluciones en la ficha. El saldo siempre es total − cobrado.

**Devoluciones** (solo propietario y administrador, permiso `refunds:manage`; exige turno de caja abierto y un motivo de 5 a 200 caracteres):
- Solo de lo cobrado **sin comprobante electrónico** (con comprobante aceptado o en cola corresponde una **nota de crédito**; un comprobante rechazado por SUNAT no lo impide).
- Atómica e **idempotente** por clave (un doble clic no devuelve dos veces); a prueba de devoluciones simultáneas: nunca se devuelve más de lo cobrado.
- En **efectivo** sale del cajón del turno abierto (`cashRefundsCents`, ya considerado en el arqueo) y solo si hay efectivo suficiente; los demás métodos no tocan el cajón.
- **Restan de los ingresos** en reportes (total, método de pago y día), en el panel del día y en las exportaciones, y se informan aparte.
- **Los puntos de fidelización ganados con ese pago se revierten en proporción a lo devuelto**, en la misma transacción: tras devolver R de un total cobrado T, quedan revertidos redondear(R × puntos ganados / T) (nunca más de lo ganado; cada devolución revierte solo su parte nueva). Nunca deja el saldo bajo cero: si el apoderado ya canjeó parte, se revierte lo que haya. Queda un asiento `ADJUST` en el libro (inmutable) con el id de la devolución y «se preveían X puntos y se revirtieron Y».
- Inmutables. No aplica a reservas completadas.

**Kits de show**: un extra puede llevar insumos del inventario. La ficha avisa del faltante antes del evento. Al **completar** la reserva se descuentan, en la misma transacción, una sola vez por línea e
insumo; si el stock no alcanza se descuenta lo disponible (nunca negativo), queda el faltante registrado y se avisa, sin impedir completar el evento.

**Personal y hoja de producción**: se asignan trabajadores activos del establecimiento y se imprime `/reservations/<id>/sheet` (qué se contrató, asistentes, personal, insumos, lista de preparación y
saldo). Los importes solo los ve quien puede cobrar.

## Base de datos (migración 0023, aditiva)
Tablas nuevas: `EventPackage`, `EventExtra`, `ReservationLine` (con `CHECK totalCents = quantity × unitPriceCents`), `ReservationStaff`, `ReservationKitUse` (único por línea e insumo) y `Refund`
(`CHECK amountCents > 0`, único por clave de idempotencia, `UPDATE` bloqueado). **No se añaden columnas a `Reservation`** ni a ninguna tabla existente. El `DELETE` no se bloquea en `Refund` (como en
`PrepaidLedger`), porque lo necesitan el borrado de un establecimiento y la conversión de demos, que ahora limpia estas tablas.

## Compatibilidad sin la migración 0023
| Función | Sin la 0023 |
|---|---|
| Crear, confirmar, cobrar, **editar/reprogramar**, completar y cancelar reservas | **Funciona** con el total manual de siempre (el choque de horarios se detecta igual). |
| Catálogo, líneas, personal, devoluciones, kits | Explican «Falta aplicar la migración 0023» y no cambian nada. La pantalla de catálogo y la ficha muestran un aviso. |
| Reportes, exportaciones y panel | Sin devoluciones que restar; funcionan igual. |
| Panel del SuperAdmin y `/api/health` | Listan la 0023 como pendiente. |

## Pruebas
Unitarias (precios, adelantos, saldos, devoluciones devolvibles, kits, permisos y cableado de seguridad), integración con base real (catálogo y aislamiento entre establecimientos, atomicidad del alta,
instantánea de precios, recálculo al reprogramar, choques y bloqueos, carreras de reprogramación, devoluciones concurrentes e idempotentes, regla del comprobante, efectivo del cajón, reportes netos,
kits y faltantes, personal, límites de la base), compatibilidad por etapas (sin 0023 y con 0023 sobre reservas anteriores) y navegador (catálogo, alta, cobro, edición, descuento, choque, devolución,
personal, hoja, completar con descuento de inventario y aislamiento).

## Límites conocidos
- La reversión de puntos es proporcional al total cobrado de la reserva (incluidos los pagos con comprobante); el canje de puntos ya hecho por el apoderado no se recupera.
- Una devolución no genera comprobante: lo cobrado con comprobante se corrige con una nota de crédito (flujo de SUNAT existente).
- Las devoluciones por Yape/Plin, tarjeta o transferencia se registran pero no pasan por la pasarela: el dinero se devuelve fuera del sistema.
- No se avisa si un mismo trabajador queda asignado a dos eventos a la vez.
- El total del formulario de reserva no se previsualiza antes de guardar (se ve al guardar).
- Un paquete no limita los invitados incluidos (es informativo); los invitados adicionales se cobran con un extra por invitado.
- Las reservas desde el portal de padres, recurrentes o con lista de espera siguen fuera de alcance.
