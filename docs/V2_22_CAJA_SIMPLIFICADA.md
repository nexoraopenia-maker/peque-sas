# V2-22 — Caja simplificada: cobrar rápido, mesas en Caja y resumen aparte

**Rama:** `v2-22-caja-simplificada` (desde `main` = `8e062eb`, worktree `../peque-sas-caja`). **Sin migraciones, sin cambios de esquema** (no toca la 0036). Nada desplegado, nada publicado (sin `push`).

## Qué cambia
Caja pasa de una sola pantalla larga a **dos vistas** (pestañas en la cabecera):

1. **Cobrar** (por defecto) — solo lo necesario para cobrar:
   - **Sesiones y tiempo de uso** (módulo Ludoteca): menores con sesión abierta, semáforo (Activo / Por vencer / Tiempo agotado / Excedido), minutos restantes y **importe estimado** (tarifa + excedente + consumos cargados a la sesión). «Cobrar y dar salida» lleva a *Control en vivo* filtrado por pulsera: la salida exige verificar quién retira al menor y Caja **no** se salta ese paso.
   - **Mesas y cuentas abiertas** (módulo Cafetería): **selector de mesas** (una tarjeta por mesa: «Mesa 1», estado y lo que debe) con los mismos colores que el mapa de Cafetería, y fichas aparte para *para llevar* y *mostrador*. Al elegir una mesa se abren sus cuentas con los cargos, el total y el **cobro en el mismo lugar** (medios de pago configurables, división, cupón/puntos, comprobante).
   - **Cargar a una sesión o evento:** desde la cuenta de la mesa se puede «cargar toda la cuenta» a un menor con sesión abierta o a un evento (es la asociación mesa ↔ horas de uso del niño: se cobra con su salida y la estimación de la sesión ya lo incluye).
   - **Venta directa** (módulo Inventario): el formulario de siempre, sin abrir cuenta.
   - **Últimas ventas** (5) para reimprimir.
2. **Resumen y cierre** — lo que antes saturaba la pantalla, **sin cambios de contenido ni de cálculo**: indicadores del turno, ventas por área, ingresos/retiros del cajón (solo `cash:authorize`), gasto del turno, `CloseCashForm` (arqueo en dos pasos), aviso de descuadre y turnos cerrados.

## «Disponible» y colores de mesa — sin columna nueva
El estado de una mesa **no se guarda**: se deriva de sus cuentas abiertas (`tableState`). Cuando un cobro cierra la cuenta (`settleTab` → `closeAccountTx`, en la misma transacción que la venta), la mesa pasa sola a **Disponible**, y el cambio de color se ve a la vez en el selector de Caja y en el mapa de Cafetería (`TABLE_STATE_LABEL.FREE` pasó de «Libre» a «Disponible»). Si la mesa tiene **otra cuenta abierta** (cuentas separadas), cobrar una **no** la libera y el aviso lo dice («sigue ocupada: tiene N cuentas abiertas»). Lo mismo al cargar la cuenta a una sesión o evento (la cuenta de mesa se cierra sin cobro).

## Sin doble cobro
El cobro de Caja es **el mismo** `settleTab` de Cafetería (una venta por cuenta; cuenta y venta se cierran juntas en una transacción; clave de operación; el cierre comprueba el importe esperado). Un segundo envío —otra pestaña, otro cajero, doble toque— recibe «Cuenta no encontrada o ya cerrada» y no crea venta. La mesa se lee **de la cuenta en el servidor**, nunca del formulario. El botón se bloquea mientras se envía y se deshabilita sin turno abierto.

## Compatibilidad con «Enviar a caja» (V2-21)
`main` no tiene esa barra (vive en `v2-21-barra-cobro`). Esta rama **no toca** `createOrderAction` ni el cobro de `/pos/tab/[id]`: «Enviar a caja» sigue abriendo la cuenta en `/pos/tab/<id>#cobrar`, y esa cuenta aparece también en el selector de Caja (se puede cobrar en cualquiera de los dos sitios; el que llega segundo recibe el aviso de «ya cerrada»). Probado: cobrar en Cafetería deja la mesa Disponible en Caja.

## Permisos
- Ver Caja y cobrar mesas: `cash:use` **y** `pos:use` + módulo POS (recepción sí). Sesiones: módulo Ludoteca + `playground:use`. Venta directa: módulo Inventario.
- **«Resumen y cierre» queda con `cash:use`, igual que el cierre actual.** No se creó un permiso nuevo de cierre/arqueo: restringirlo a `cash:authorize` dejaría a recepción sin poder cerrar su propio turno (hoy puede). Si se quiere un permiso `cash:close` aparte, es un cambio de matriz RBAC (`lib/rbac/permissions.ts`, etiquetas, `PERMISSION_MODULE`, pruebas) — queda propuesto, no hecho.
- Ingresos/retiros siguen siendo solo `cash:authorize`.

## Archivos
Nuevos: `lib/pos/caja-pure.ts`, `lib/pos/caja.ts`, `components/cash/{table-picker,tab-checkout,sessions-board,shift-summary}.tsx`, `components/cash/format.ts`, `tests/caja-pure.test.ts`, `tests/remote.caja.test.ts`, `e2e/v2-22-caja.spec.ts`, este documento.
Modificados: `app/(dashboard)/cash-register/page.tsx` (reescrita), `actions/cash.ts` (+`settleFromCashAction`, +`chargeFromCashAction`; el cierre vuelve a «Resumen y cierre»), `actions/pos.ts` (ingresos/retiros vuelven a «Resumen y cierre»: 3 líneas + 1 constante), `actions/expenses.ts` y `components/dashboard/expense-form.tsx` (el gasto vuelve a «Resumen y cierre»), `lib/pos/orders-pure.ts` (etiqueta `FREE` → «Disponible»), `e2e/support/db.ts` (+`seedCajaSession`) y 4 pruebas e2e existentes que miraban el cierre en `/cash-register` (ahora `?vista=resumen`: `events`, `ludoteca`, `smoke`, `pos`).

## Decisiones y límites
- **No hay vínculo directo sesión ↔ mesa en la base** (no existe `tableId` en la sesión ni la cuenta de sesión). Añadirlo exige migración, bloqueada hasta cerrar la 0036; por eso la asociación se resuelve con «Cargar a esa cuenta», que ya existía en Cafetería.
- El importe estimado se calcula solo para las **10 sesiones más urgentes** (cada cálculo es una consulta transaccional); el resto muestra tiempo y estado, y el importe al abrir su cobro.
- `AutoRefresh` (30 s) solo en la vista sin mesa elegida, para no interrumpir un cobro a medias.
- Parámetros de URL: `vista=resumen`, `mesa=<id>`, `pedido=<id>` (para llevar/mostrador), `venta=<id>` (enlace al comprobante tras cobrar). Se usa `pedido` y no `cuenta` a propósito: la rama `v2-16-circuito-ludoteca` ya usa `?cuenta=` en Caja para resaltar una cuenta por cobrar.

## Choques conocidos al integrar (leídos, no modificados)
- `app/(dashboard)/cash-register/page.tsx`: `v2-16-circuito-ludoteca` (y `integracion/v2-staging`) añaden la sección **«Cuentas y estadías por cobrar»** (`cashAccountBoard`, `ChargeDrawer`, `settleAccountAction`, `?cuenta=`) a la pantalla vieja. Conflicto seguro: conciliar **llevando esa sección a la vista «Cobrar»** (es de cobro; encaja entre «Sesiones» y «Mesas»), y conservando su prop `cuenta` para el resaltado. Ojo con duplicar con «Sesiones y tiempo de uso»: ambas listan menores en sesión; si se quiere una sola, quedarse con la de v2-16 (trae el cobro de estadía + consumos) y dejar la mía solo para mesas.
- `lib/pos/orders-pure.ts`: `v2-17-carta-cola-rapida` añade `SIMPLE_TABLE_LABEL` con `FREE: "Libre"` para su mapa simplificado. Unificarlo a **«Disponible»** al integrar (la etiqueta de esta rama ya lo es en `TABLE_STATE_LABEL`).
- `actions/pos.ts`: v2-16, v2-17, v2-21 y la integración lo tocan; aquí solo cambian 4 líneas de `cashMovementAction` (constante `CASH_SUMMARY`) — conflicto trivial.
- `e2e/pos.spec.ts`: v2-16, v2-17 y la integración lo modifican; aquí solo dos `goto` pasan a `/cash-register?vista=resumen`.

## Pruebas (todas locales; SQLite de archivo, nunca Turso ni producción)
Ver el informe de la entrega: `tsc`, `eslint`, `vitest` (unitarias + `remote.caja` contra SQLite local) y Playwright (`v2-22-caja.spec.ts` + suite completa).

## Pendiente
- **Probar en dispositivo físico** (iPad/celular): tamaño táctil del selector de mesas y del cobro con el teclado abierto. Las pruebas automáticas cubren 390/820/1280 px sin desbordes, no el dispositivo.
- Decidir si «Resumen y cierre» necesita un permiso propio (`cash:close`) — ver *Permisos*.
- Conciliar con `v2-16`/`v2-17`/`v2-21` (arriba) antes de integrar; esta rama **no** está integrada en `integracion/v2-staging`.
