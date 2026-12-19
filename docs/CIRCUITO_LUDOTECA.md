# V2-16 — Circuito unificado Ludoteca + Cuentas + Cafetería + Cocina + Caja (tablet)

Rama `v2-16-circuito-ludoteca` (desde `origin/main`). **Sin migración nueva** (la 0036 de SUNAT sigue bloqueada y no se tocó). No se hizo push ni despliegue.

## Qué existía ya (no se duplicó) y qué se añadió

| Pedido | Estado antes | Qué se hizo |
|---|---|---|
| Ticket de ingreso reimprimible/compartible con hora de entrada y de salida prevista | Existía (V2-1: PDF 58/80 mm, reimpresión contada, WhatsApp, QR) | Se añade la **tolerancia siempre visible** en el ticket (línea «Toler.») aunque se oculten las condiciones |
| Tolerancia de 5 min configurable por el administrador | Existía el ajuste (Ludoteca → Alertas y tolerancia), con valor por defecto 0 | **Valor por defecto 5 min** para los establecimientos que no la configuraron (el administrador la cambia o la pone en 0). Es un cambio de comportamiento a propósito: ver «Decisiones» |
| Qué pasa al exceder la tolerancia | Existía: estado rojo (agotado, dentro de la tolerancia) → **morado «Excedido»** (corre tiempo adicional) y regla de cobro por minuto o por bloque con redondeo, configurable | Sin cambios; queda documentado y visible en el ticket («Tiempo adicional: …») |
| Nota del ticket editable (defecto en configuración, ajustable por ticket) | Solo existía la nota por defecto (`footerMessage`) | **Nota por ticket** (hasta 240 caracteres) en `PlaygroundSession.notes`; vacía vuelve a la nota por defecto. Solo mientras el niño sigue dentro |
| Abrir la cuenta de consumo al registrar el ingreso, sin duplicados | La cuenta se creaba con el primer cargo | **Se abre sola al ingresar** (una por sesión, garantizado por un índice único; idempotente); los niños que ya estaban dentro aparecen igual y su cuenta se crea al primer cargo |
| Cafetería: «Cobrar ahora» / «Cargar a cuenta» en 1 toque | «Cargar a» existía pero dentro de la cuenta del pedido, después de crearla | Dos botones grandes en el pedido nuevo (para llevar y mostrador): **Cobrar ahora** y **Cargar a cuenta** (elige niño con sesión abierta o evento). La comanda va a cocina y se carga a la cuenta **en la misma transacción**; sin venta (no se cobra dos veces) y sin descontar el stock dos veces |
| Cocina: origen, estado y refresco confiable en Safari/iPad | Se refrescaba cada 5 s con un temporizador | Origen visible («Cuenta de Mateo»), y **actualización también al volver a ver la pantalla, al restaurar la página (caché atrás/adelante de Safari) y al volver la conexión**; muestra la hora de la última actualización y avisa en rojo si se quedó vieja, con «Actualizar ahora» |
| Caja: sesiones/cuentas activas, cobrar junto o por separado, sin duplicar, sin cerrar con pedidos pendientes | No había panel; el cobro de la salida estaba solo en Ludoteca en vivo | **Panel «Cuentas y estadías por cobrar»** en Caja con el desglose **estadía + consumos**, cobro de cuentas de apoderado/grupo, enlace al cobro de la salida y del evento; **no se cobra ni se cierra una cuenta con pedidos de cocina sin entregar** (ludoteca, apoderado, grupo, evento). Una cuenta cobrada no se cobra dos veces (cierre atómico + clave de operación) |
| Módulos opcionales | — | Sin Cocina/Cafetería no hay botón de «Cargar a cuenta», no se ofrece Cocina y `/pos` y `/kitchen` responden 403; sin Inventario el cajón solo ofrece cargo libre; sin Reservas no hay cuentas de evento. Probado con un establecimiento solo de ludoteca |
| /cuentas en tablet | Lista de formularios apretados | **Tarjetas compactas**: niño + apoderado + ingreso/salida prevista + insignia de origen + total + «Cargar consumo» (cajón táctil con productos como botones) + «Ir a cobrar en Caja». «Abrir cuenta» colapsado y «Cerrar sin cobro» detrás de «Más acciones» y su confirmación |
| Carta/POS: negrita y categorías | Nombres normales y categorías como títulos | Nombres de producto en **negrita** y **barra de categorías** («Todo», …) en el orden que el administrador define en Productos (categorías con `sortOrder`) |
| Descargas en Safari/iPad | Enlaces `next/link` hacia rutas de descarga | `<a download>` (navegación completa, sin prefetch) con botón táctil de 44 px y cabeceras seguras (`attachment` + `filename*`, sin caché) en reportes, caja por áreas, estadísticas, ticket y exportación del SuperAdmin |

## Decisiones (para tu revisión)
1. **Tolerancia por defecto = 5 min.** Antes era 0 y quien no la había configurado pagaba desde el primer minuto. Ahora 5 min no se cobran. Quien ya la configuró no cambia. Las pruebas que asumían 0 se ajustaron.
2. **Nota del ticket en `PlaygroundSession.notes`.** El ticket y sus condiciones son inmutables por un disparador de la 0026 (a propósito: lo impreso no cambia). La nota va aparte, sin migración.
3. **«Cargar a cuenta» no genera venta.** El consumo se cobra una sola vez, con la salida del niño o el cierre del evento.
4. **«Cuenta aparte» en eventos/cumpleaños:** por defecto los extras van a la cuenta maestra de la reserva; si se quiere una cuenta aparte, se abre una cuenta de grupo en Cuentas → «Abrir cuenta».

## Lo que NO está hecho (honesto)
- **Cobrar «solo los consumos» de un niño por separado de la estadía**: la salida cobra estadía + consumos en una sola venta (el desglose se ve en Caja). Separarlos exige poder cerrar y reabrir la cuenta de la sesión sin romper el cobro de la salida; es un cambio de facturación que no se improvisó. Las cuentas de apoderado/grupo sí se cobran por separado.
- **Ticket de ingreso para cumpleaños/reservas** (58/80 mm con QR) no existe: la reserva tiene su hoja (`/reservations/[id]/sheet`) y su cuenta maestra, pero no un ticket propio.
- **El cajón «Cargar consumo» no envía a cocina.** Sirve para lo que no se prepara (gaseosa, golosina) y para cargos libres; lo que se prepara se pide en Cafetería → «Cargar a cuenta» (así llega a Cocina).
- **Categorías «administrables desde la carta»**: el orden y la visibilidad se administran en Productos (categorías); la barra del POS los respeta. No se añadió un editor de categorías dentro de la carta digital.
- **Prueba en un iPad real**: se verificó con **WebKit (el motor de Safari) emulando un iPad** en Playwright (`npx playwright test --project=ipad`); no es un dispositivo físico. Pendiente: probar en el iPad real (cocina con la pantalla bloqueada y desbloqueada, descargas, impresión del ticket).
- Al integrar con la rama de SUNAT directa (`v2-15-sunat-directa`), aplicar `downloadHeaders` también a `reports/invoices/[id]/file` (XML/CDR).

## Archivos principales
`lib/playground/{admission,tickets,ticket-pure,settings}.ts` · `lib/accounts/{board,tx,service}.ts` · `lib/pos/{orders,tabs}.ts` · `lib/billing/service.ts` · `lib/inventory/catalog.ts` · `lib/utils/download.ts` · `actions/{playground,playground-v2,accounts,pos}.ts` · `app/(dashboard)/{playground/accounts,playground/tickets/[sessionId],cash-register,pos,kitchen,reports,expenses}/…` · `components/{accounts/charge-drawer,pos/order-builder,dashboard/auto-refresh}.tsx` · `playwright.config.ts`.

## Pruebas
`tests/remote.circuito.test.ts` (13: cuenta al ingresar, simultaneidad, tolerancia y nota del ticket, «Cargar a cuenta» atómico, cancelación, destinos inválidos, categorías, tablero, Caja y bloqueos, cuentas de apoderado/grupo, sesión sin cuenta), `tests/ticket-pure.test.ts`, `tests/download.test.ts`, `e2e/circuito.tablet.spec.ts` (5 en WebKit/iPad: layout sin cortes y botones ≥ 44 px, cajón, Cafetería→Cocina→Caja con bloqueo, descargas, establecimiento solo ludoteca) y los e2e existentes ajustados.
