# Control de tiempo en recepción y cuentas de consumo (Fase 7)

Estado: **implementado y probado** (unitarias, integración, compatibilidad por etapas y navegador). La migración **0025 NO está aplicada en producción**:
hasta entonces todo funciona como antes y lo nuevo explica qué falta (ver «Compatibilidad»). Las cámaras quedan fuera de alcance.

## Qué había y qué se añadió

| Pedido | Ya existía | Se añadió |
|---|---|---|
| Sesiones por niño con pulsera, inicio, duración, restante y estados | Sesión con pulsera, `checkInAt` persistido, tiempo contratado, ampliaciones, semáforo de 3 colores | **Cuatro estados** (activo · por vencer · tiempo agotado · excedido) con símbolo y texto (no solo color); reloj con segundos que sale de los instantes guardados; lista ordenada por urgencia; **búsqueda** por pulsera/ticket, menor, apoderado o persona autorizada |
| Ventana de aviso configurable | Fija en 5 min | **Configurable de 1 a 60 min** por establecimiento (`/playground`, propietario y administrador) |
| Alertas visibles y sonoras | Solo el semáforo | **Banner de alertas** (quién, estado y cuánto falta o se pasó) y **sonido** al cambiar de estado, repetido cada 2 min mientras haya agotados o excedidos; se activa con un clic (los navegadores no suenan sin interacción) y se puede silenciar |
| Tiempo extra con margen de gracia | Cada minuto iniciado se cobraba | **Margen de gracia** configurable (0 a 60 min). Ver «Regla de la gracia» |
| Cuenta por niño con cargo de productos | Consumos de la sesión (stock al cargar, cobro en la salida) sin poder corregir | **Cuenta de la sesión**: se ve completa, **anular con motivo** (devuelve el stock), **cargos libres** (servicios que no son del inventario), clave de operación contra doble clic |
| Cuenta por tutor o grupo | No existía | **Cuentas de apoderado o grupo** (`/playground/accounts`): abrir, cargar, anular y **cobrar todo en una venta** |
| Modo cumpleaños/evento | Reserva con paquete, extras, adelanto, saldo y devoluciones | **Cuenta maestra de la reserva**: cargos **incluidos en el paquete** (descuentan inventario, no se cobran) y **consumos adicionales** al momento; **consolidado** (total + consumos − pagado) y **cierre con cobro del saldo en un solo pago** |

## Regla de la gracia (decisión de diseño — revisable)
Los minutos pasados del tiempo contratado se cobran **menos el margen de gracia**, sin saltos: con 5 min de gracia, 4 o 5 min pasados no cuestan nada y 6 min pasados cobran 1.
(La alternativa «si pasas la gracia se cobra todo el exceso» produce un salto de precio de un minuto al siguiente; se descartó por injusta. Cambiarla es tocar una línea en `extraMinutes`.)
Con gracia 0 el comportamiento es exactamente el de siempre. La gracia **vigente al cobrar** es la que se aplica (cambiarla afecta a las sesiones abiertas).

## Estados (puros, `lib/playground/time.ts`)
`ACTIVE` queda más que la ventana · `DUE_SOON` quedan ≤ ventana · `TIME_UP` se agotó pero aún no se cobra nada (dentro de la gracia) · `EXCEEDED` ya corren minutos cobrables.
«Cerrado / cobrado» es el estado de la sesión ya cobrada (historial). La pantalla dibuja el reloj con `stateAt`, y una prueba comprueba que da **exactamente** el mismo estado que `sessionState` del servidor
en miles de instantes. El tiempo real nunca depende de un cronómetro del navegador: recargar o abrir otra pantalla da el mismo resultado.

## Cuentas de consumo
Tipos: **SESSION** (de una sesión; se cobra con la salida), **GUARDIAN / GROUP** (se cobra sola, venta POS) y **EVENT** (cuenta maestra de una reserva).
- Un producto **descuenta inventario al cargarlo** (no al cobrar) y **lo devuelve al anular**; cobrar no vuelve a descontar. Un cargo libre no toca inventario.
- **Atomicidad:** el cobro y el cierre de la cuenta van en la misma transacción. La cuenta se cierra *antes* de volver a sumar lo cargado; si no coincide con lo cobrado (alguien cargó o anuló mientras tanto), se aborta TODO el cobro.
- **Concurrencia:** cargos simultáneos sobre poco stock nunca lo dejan negativo; dos cobros simultáneos de la misma cuenta dan una sola venta; una clave de operación evita duplicar por doble clic.
- **Evento:** al cerrar la cuenta, los consumos pasan a la reserva como líneas «Consumo: …» (agrupadas por concepto y precio; si no caben en el máximo de líneas, el resto se junta en una sola), el total sube y la reserva muestra el saldo consolidado.
  Con «cobrar saldo» se cobra todo lo pendiente en un solo pago. Una reserva **no se completa ni se cancela con la cuenta abierta** (con cargos vigentes).
- **Permisos:** cargar a la cuenta de una sesión o de un apoderado/grupo: `playground:use`; a la de un evento: `reservations:write`; **anular, cobrar y cerrar: `cash:use`** (manejan dinero). Productos exigen el módulo Inventario; las cuentas de evento, Reservas; el resto, Ludoteca.
- Cada alta, anulación, cobro y cierre queda en la auditoría (sin datos personales).

## Base de datos (migración 0025, aditiva)
Tablas nuevas: `PlaygroundSettings` (aviso, gracia, sonido; con `CHECK` de rangos), `Account` y `AccountLine`. **No se añaden columnas** a `Tenant`, `PlaygroundSession`, `Reservation` ni a ninguna tabla existente.
Restricciones: una cuenta por sesión y una por reserva (índices parciales únicos); coherencia de tipo/estado (`CHECK`); `totalCents = quantity × unitPriceCents`; un cargo **no se edita** (solo se anula, una vez) y
**no se agrega ni se anula en una cuenta cerrada**; una cuenta cerrada no se reabre (disparadores). El `DELETE` no se bloquea (lo necesitan el borrado de un establecimiento y la conversión de demos, que ahora limpia estas tablas).

## Compatibilidad sin la migración 0025
| Función | Sin la 0025 |
|---|---|
| Cobro de salida, pantalla en vivo, consumos de siempre, ampliaciones | **Funcionan igual** (aviso 5 min, sin gracia, consumos como antes) |
| Ajustes de tiempo, cuentas de apoderado/grupo, cargos libres, cuenta del evento | Explican «Falta aplicar la migración 0025» y no cambian nada |
| Alertas, estados, búsqueda y orden por urgencia | **Funcionan** (con los valores de siempre) |
| Panel del SuperAdmin y `/api/health` | Listan la 0025 como pendiente |
Al aplicarla todo se activa solo, sin redeploy (verificado en una base real por etapas).

## Pruebas
Unitarias (gracia, ventana, estados, equivalencia pantalla/servidor, validaciones, consolidación, forma de la migración), integración con base real (cuenta de sesión, anulación y stock, idempotencia, concurrencia
sobre poco stock, doble salida, cobro abortado si la cuenta cambia, gracia por establecimiento, liquidación de apoderado/grupo, aislamiento entre establecimientos, evento: incluido/adicional, consolidación y cobro del saldo,
bloqueos al completar o cancelar), compatibilidad por etapas (sin y con 0025, protecciones de la base) y navegador (estados, ajustes, sonido, búsqueda, cuenta de la sesión, cuenta de apoderado/grupo, cumpleaños completo, aislamiento).

## Límites conocidos
- La **alerta de tiempo por WhatsApp** (regla `TIME_ALERT`) sigue sin correr en Vercel Hobby (cron diario); en pantalla las alertas son inmediatas. Su ventana sigue siendo el parámetro de la regla, no el ajuste de recepción.
- El **sonido** necesita un clic tras abrir o recargar la pantalla (política de los navegadores) y solo suena con la pantalla en vivo abierta.
- Lo «incluido en el paquete» se **registra al momento** (no hay una lista precargada por paquete): precargarla requeriría ampliar el catálogo de paquetes.
- Los cargos libres de una sesión o grupo salen en el comprobante como producto (sin código de servicio); la emisión SUNAT sigue sin verificarse con cuenta real.
- Una cuenta de apoderado/grupo no se enlaza a varias sesiones a la vez: cada menor con sesión abierta cobra con su salida.
- La gracia vigente al cobrar es la que se aplica (no se congela por sesión).
