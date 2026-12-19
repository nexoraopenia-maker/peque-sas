# V2-17 — Carta, cafetería/mesas y cola de pedidos más ágiles

**Rama:** `v2-17-carta-cola-rapida` (desde `main` = `8e062eb`). **Sin migraciones** (no toca la 0036 ni ninguna otra) y **sin cambios de esquema**.
Nada publicado ni desplegado.

## Qué cambia para el personal

| Pedido del encargo | Cómo quedó | Estado |
|---|---|---|
| 1. Selector de 2 opciones al pedir | En el cajón de pedido, arriba: **«Carta digital»** (categorías en negrita como chips, 1 toque por producto) y **«Cupón 5D»** | Implementado y probado (unidad + navegador) |
| — «Cupón 5D» sobre el pedido | Valida el cupón (solo lectura, no consume usos) y lo **asocia a este pedido** sin rehacerlo: al enviar se abre la cuenta con el cupón ya escrito en el cobro | Implementado y probado |
| — «Cupón 5D» sobre una cuenta abierta | Botón «Aplicar a ‹cuenta›»: abre esa cuenta con el cupón listo en el cobro (`?cupon=`); vale también en Ludoteca/Cuentas porque el campo de cupón lo lee de la dirección | Implementado; navegador probado para el pedido, no para cada pantalla de ludoteca |
| — «Cupón 5D» sobre una reserva | **No implementado**: el cobro de reservas/eventos no admite cupones en el motor actual (y `actions/accounts.ts` lo está editando otra sesión). La interfaz lo dice; no se simula | Pendiente (decisión del propietario) |
| 2. Pedido en 1 cajón | Tocar una mesa, «Nuevo pedido para llevar» o «… en mostrador» abre **directo** los productos con la barra fija «Enviar pedido»; al enviar vuelve a la cola | Implementado y probado |
| 3. Cola de 2 listas | **Pedidos QR** (por confirmar / rechazar) y **Tomados / en cola** (con **Despachar**). Sin «en preparación» ni «listo para entregar» en Cafetería ni en Cocina | Implementado y probado |
| 4. Cobro directo | Cada pedido en cola: **«Cobrar ahora»** (venta directa en el turno, un medio de pago en 1 toque; pago mixto/comprobante en «Más opciones») o **«Cargar a cuenta»** (ludoteca, **mesa** o cumpleaños/evento) | Implementado y probado |
| 4b. Leyenda de `/pos` | De 6 estados a 3: **Libre · Ocupada · Pide la cuenta** | Implementado y probado |

## Acceso directo del mozo a «Cafetería y mesas»

| Requisito | Cómo quedó | Estado |
|---|---|---|
| Al iniciar sesión, el mozo cae en el mapa de mesas | El login, el cambio de contraseña, la activación y la app instalada (`start_url`) pasan por **`/inicio`**, que redirige a `homePath()` (`lib/nav.ts`): `/pos` para el mozo, `/dashboard` para los demás | Implementado; unidad y navegador (ver pruebas) |
| Menú y permisos | No se tocan permisos. El menú sigue filtrándose en servidor por permisos efectivos + módulos; el mozo conserva Dashboard, Cocina, Familias, etc. según su rol | Implementado y probado |
| Sin frenar la toma rápida | `/dashboard` **no** se redirige (el mozo lo abre desde su menú); solo cambia el punto de entrada. En la barra inferior de la tablet, «Cafetería y mesas» va primera | Implementado y probado |
| Barra flotante «Enviar pedido» | `components/pos/order-builder.tsx` **no se modificó** (sigue `sticky bottom-0`); la prueba de navegador desplaza la página en WebKit/iPad y comprueba que sigue a la vista | Probado en emulación de iPad, no en un iPad físico |

**Quién es «mozo».** El sistema no tiene un rol «mozo»: los roles son `OWNER`, `ADMIN`, `RECEPTION`, `TEACHER`. Se definió como **personal de atención (`RECEPTION`) que
toma pedidos (`pos:use` + módulo Cafetería) pero no cobra (sin `cash:use`)**: ahí es donde «envía a caja». Se configura con las excepciones por usuario ya existentes
(Trabajadores → permisos → quitar «Usar la caja y cobrar»), sin migración ni cambio de esquema. Consecuencias a decidir por el propietario:
- Una recepción **con** caja (el perfil por defecto) sigue entrando al Dashboard: así no se rompe la ludoteca/guardería. Si se prefiere mandar a **toda** la recepción a mesas, es cambiar la condición de `homePath`.
- Propietario, administrador y docente nunca se redirigen.
- La etiqueta «Enviar a caja» del encargo no existe en el código; el botón de la barra se llama «Enviar pedido» (y «Agregar comanda a la cuenta» en una cuenta abierta). No se renombró.

## Decisiones técnicas

1. **Los estados de la base no cambian.** `RECEIVED → CONFIRMED → PREPARING → READY → DELIVERED` sigue igual (CHECK de la 0028 intacto). La cola es una *vista*:
   `RECEIVED` = Pedidos QR; `CONFIRMED | PREPARING | READY` = en cola. Así las comandas antiguas en «preparación/listo» también se despachan.
2. **Despachar** (`dispatchOrder`, `lib/pos/orders.ts`): una transacción que recorre los pasos que faltan hasta `DELIVERED`, cada uno condicionado al estado
   anterior y con su evento (`PosOrderEvent`) y su hora. Dos personas a la vez: solo una gana (probado). El historial, cocina y reportes quedan completos.
3. **Sin doble cobro.** «Cobrar ahora» usa la misma acción que la cuenta (`settleTabAction` → `settleStandaloneAccount`): clave de operación (doble toque = misma venta),
   exige turno de caja abierto y **cierra la cuenta**; un segundo cobro o una carga posterior se rechaza. El cobro se ofrece **una vez por cuenta** (en su pedido más reciente),
   aunque la cuenta tenga varios pedidos. Un pedido cobrado sigue en la cola, marcado «Cobrado», hasta despacharlo.
4. **Cargar a mesa** (`chargeTabToTable`, `lib/pos/tabs.ts`): si la mesa tiene UNA cuenta abierta, se **une** (los cargos pasan con su registro en `AccountMove`,
   el inventario no se vuelve a descontar, los pedidos pasan a esa cuenta); si no tiene o tiene varias, la cuenta se **transfiere** a la mesa. `chargeTargets` solo
   incluye mesas cuando se pide (`{ tables: true }`), así las llamadas existentes no cambian.
5. **Cupón 5D** (`lib/pos/coupon-pure.ts`, `checkCouponAction`): vista previa de solo lectura con la misma regla `evaluateCoupon`; bloquea solo lo que no cambiará al cobrar
   (inexistente, desactivado, vencido, sin usos) y deja como aviso la compra mínima y el apoderado. El descuento real lo aplica `preparePromos` al cobrar
   (uso atómico). Requiere el módulo MARKETING (igual que el cobro con cupón). **No se guarda el cupón en la cuenta** (no hay columna y no se quiso migrar):
   viaja en la dirección hasta el cobro.
6. **Cancelar en cola:** la regla de autorización sigue siendo la de siempre (solo exige administrador si la comanda está «en preparación» o «lista»). Como la cola ya
   no pasa por esos estados, **una comanda en cola la puede cancelar quien tenga `pos:use`** con motivo, y el inventario vuelve. Si el propietario quiere exigir
   autorización a toda comanda en cola, es un cambio de una línea (`cancelNeedsAuthorization`) — **pendiente de su decisión**.

## Pantalla de inicio del mozo (`/inicio`)

| Qué | Cómo quedó | Estado |
|---|---|---|
| Entrada tras iniciar sesión | `loginAction`, `activateAccountAction`, `changePasswordAction` y el `start_url` del manifiesto (app instalada) ahora apuntan a **`/inicio`** en lugar de `/dashboard`. `/inicio` solo **redirige** (`app/inicio/page.tsx`); cada destino sigue autorizando en servidor | Implementado; unidad probada (`homePath`) |
| Quién cae en «Cafetería y mesas» (`/pos`) | Solo **RECEPTION** que puede tomar pedidos (`pos:use` + módulo POS) y **no** cobra (sin `cash:use`): el «mozo» que envía a caja. Se decide con permisos **efectivos** (rol + excepciones por usuario + módulos), nunca con datos del navegador | Implementado; unidad probada |
| Todos los demás | Propietario, administrador, docente y recepción con caja (perfil por defecto) siguen entrando al Dashboard. SuperAdmin y sin establecimiento → `/superadmin/dashboard`; con clave temporal → `/change-password` | Implementado |
| Menú y barra inferior | No se quita ni se da ningún permiso: el mozo conserva Dashboard en su menú. En la barra inferior del móvil «Cafetería y mesas» va primero (`bottomLinks(..., home)`) | Implementado; unidad probada |
| `proxy.ts` | `/inicio` añadido a las rutas protegidas (sin sesión → `/login`) | Implementado |

## Archivos

- Nuevos: `app/inicio/page.tsx`, `components/pos/order-queue.tsx`, `components/pos/quick-pay.tsx`, `components/dashboard/coupon-input.tsx`, `lib/pos/coupon-pure.ts`,
  `tests/queue-coupon-pure.test.ts`, `tests/remote.cola-rapida.test.ts`, `e2e/v2-17-cola-rapida.spec.ts`, este documento.
- Modificados: `app/(dashboard)/pos/page.tsx`, `app/(dashboard)/pos/tab/[accountId]/page.tsx`, `app/(dashboard)/kitchen/page.tsx`, `components/pos/order-builder.tsx`,
  `components/pos/state-style.ts`, `components/dashboard/promo-fields.tsx`, `actions/pos.ts`, `lib/pos/orders.ts`, `lib/pos/orders-pure.ts`, `lib/pos/tabs.ts`,
  y las pruebas de navegador `e2e/pos.spec.ts`, `e2e/menu.spec.ts`, `e2e/v2-6-food-experience.spec.ts`, `e2e/v2-12.spec.ts` (nuevo flujo).

## Choque con otra sesión (Ventana 2)

El worktree `../peque-sas-v2-7` (rama `v2-16-altas-reales`, cambios **sin commit**) separa los módulos `MENU`, `KITCHEN` y `ACCOUNTS`. Único archivo en común:
`app/(dashboard)/kitchen/page.tsx`, donde esa sesión cambia **una línea** (`requireModule("POS")` → `requireModule("KITCHEN")`). Al integrar, conservar esta versión
de la página y aplicar ese cambio. Además, si `KITCHEN` pasa a ser opcional, `/pos` sigue enlazando «Pantalla de cocina»: habría que ocultarlo sin el módulo.
`dispatchOrderAction` exige el módulo `POS` como el resto de acciones de comandas.

## Pendientes y avisos para integrar (Ventana 7, 19/12/2026)

1. **Choque de `app/(dashboard)/kitchen/page.tsx` con `v2-16-altas-reales`** (worktree `../peque-sas-v2-7`, cambios sin commit). Esa rama cambia una sola línea,
   `requireModule("POS")` → `requireModule("KITCHEN")`; esta rama reescribe la página (cola de 2 listas, sin «en preparación» ni «listo»). Al fusionar habrá conflicto en ese archivo:
   **conservar la versión de esta rama y volver a aplicar esa línea**. Si `KITCHEN` pasa a ser opcional, ocultar el enlace «Pantalla de cocina» de `/pos` cuando falte el módulo.
   `dispatchOrderAction` sigue exigiendo el módulo `POS`. No se ha fusionado ni probado la integración de ambas ramas.
2. **«Cupón 5D» sobre una reserva/evento: no implementado.** El cobro de reservas no admite cupones en el motor actual y `actions/accounts.ts` lo edita otra sesión.
   La interfaz lo indica; no se simula. Requiere decisión del propietario y coordinar con esa sesión antes de tocar el motor de cobro de reservas.
3. **Cancelación de comandas en cola.** Hoy una comanda en cola la cancela quien tenga `pos:use`, con motivo, y el inventario vuelve (la regla solo exige administrador si la comanda
   está «en preparación» o «lista», estados por los que la cola ya no pasa). Si el propietario quiere exigir autorización a **toda** comanda en cola: cambio de una línea en
   `cancelNeedsAuthorization` (`lib/pos/orders-pure.ts`). **Pendiente de su decisión.**
4. Verificación en iPad físico con Safari y barra inferior del móvil en navegador: ver «Cierre» al final.

## Pruebas (estado real al cierre)

- **Unidad:** 819 pasan (incluye `tests/queue-coupon-pure.test.ts`). Tipos (`tsc`) y lint de lo mío, limpios.
- **Integración (base local de pruebas):** `tests/remote.cola-rapida.test.ts` 4/4 (despachar con todos sus pasos y sin doble despacho, cola de 2 listas, «Cobrar ahora» sin doble cobro, cargar a mesa
  sin volver a descontar inventario, aislamiento entre establecimientos). Suite remota completa: 394 pasan y 1 de rendimiento (`remote.perf`) falló bajo carga de la máquina y pasó al repetirla sola.
- **Navegador:** `e2e/pos.spec.ts` 9/9 y `e2e/v2-17-cola-rapida.spec.ts` 2/2 — este último en **WebKit con emulación de iPad (gen 7)**, vertical y horizontal, con la comprobación
  de que el motor es WebKit. `e2e/v2-12.spec.ts` (cocina) pasa.
- **NO verificado con el código final:** en `e2e/menu.spec.ts` y `e2e/v2-6-food-experience.spec.ts` se editaron pasos (rechazar un QR ahora está dentro de «Rechazar»; el POS del personal usa
  «Enviar pedido»). Esas pruebas van en serie y se cortaron antes de llegar a esos pasos por tiempos de espera con la máquina saturada y por choques con otra sesión que usa el mismo
  directorio y borra `test-results`; la última repetición no arrancó (ya había un `next dev` en la carpeta). Repetirlas con la máquina libre antes de integrar. Además `v2-12` «SuperAdmin…» y
  `v2-6` «vista 3D» fallaron en zonas que no toqué (no se comprobó si ya fallaban en `main`).
- No es una prueba en un iPad físico con Safari.

## Cierre (acceso del mozo)

- El botón de la barra fija **sigue llamándose «Enviar pedido»** (y «Agregar comanda a la cuenta» en una cuenta abierta); el «Enviar a caja» del encargo no existe en el código y no se renombró.
- **Falta verificar en un iPad físico con Safari** (barra fija al deslizar, entrada directa del mozo, app instalada con `start_url` `/inicio`). Lo probado es WebKit con la emulación de iPad de Playwright, no el dispositivo.
- La barra inferior del móvil (solo < 768 px) quedó cubierta por prueba unitaria, no de navegador. No se corrió la suite de navegador completa tras el cambio.
