# V2-21 — Barra fija de pedido y «Enviar a caja» (Cafetería y mesas)

**Rama:** `v2-21-barra-cobro` (desde `main` = `8e062eb`, worktree `../peque-sas-v2-21`). **Sin migraciones, sin cambios de esquema.** Nada desplegado ni publicado.

## Qué cambia
- **Barra fija** (`components/pos/order-bar.tsx`) al pie del armador de comandas: «N ítems · S/ X» + dos acciones. Es `sticky` dentro del panel (mesa, para llevar, mostrador y «Agregar comanda» de la cuenta), con `env(safe-area-inset-bottom)` para Safari/iPad. Fondo opaco (con transparencia se leía el texto de los productos detrás). En pantalla angosta (<768 px) se apoya sobre la navegación inferior.
- **«Enviar a caja»** (principal): crea la comanda (va a cocina como siempre) y abre la cuenta directo en el cobro (`/pos/tab/<id>?ok=…#cobrar`). **No cobra**: el cobro sigue siendo `settleTabAction`.
- **Acción compacta de siempre** (secundaria, mismo texto de antes): crea la comanda y deja la cuenta abierta para cobrar después.
- **Sin doble cobro / doble comanda:** ambos botones se bloquean mientras el formulario se envía (`useFormStatus`); la clave de operación del formulario ya hacía idempotente `createOrder`; el cobro cierra la cuenta (un segundo cobro se rechaza). Sin turno de caja abierto, «Enviar a caja» se desactiva con aviso (la comanda se puede tomar igual).
- **Relleno inferior:** la última categoría de la carta lleva `pb-16` y cada producto `scroll-mb-32`, para que ni la barra ni el teclado de iPad tapen la última fila o el campo enfocado.

## Archivos
Nuevos: `components/pos/order-bar.tsx`, `e2e/v2-21-barra-cobro.spec.ts`, este documento.
Modificados: `components/pos/order-builder.tsx` (usa `OrderBar`, prop `cashOpen`, relleno), `actions/pos.ts` (`createOrderAction`: campo `to=caja`), `app/(dashboard)/pos/page.tsx` y `app/(dashboard)/pos/tab/[accountId]/page.tsx` (pasan `cashOpen`; la cuenta lleva `id="cobrar"`).

## Detalle técnico a conservar al integrar
`doneOk()` agrega `?ok=` al final de la cadena: con un fragmento (`#cobrar`) el mensaje quedaba dentro del fragmento. Por eso «Enviar a caja» usa `redirect()` con el mensaje **antes** del `#`.

## Pruebas
`e2e/v2-21-barra-cobro.spec.ts` (WebKit con emulación de iPad gen 7, vertical 810×1080 y horizontal 1080×810, más 600 px): barra a la vista arriba/medio/final, última fila libre, total, doble toque = 1 comanda, aterrizaje en el cobro, un solo cobro, acción compacta sin ir al cobro, mesa, sin turno, navegación inferior. No sustituye una prueba en un iPad físico con Safari.

## Choque conocido con `v2-17-carta-cola-rapida` (conciliar en el merge)
La rama V2-17 (cambios sin confirmar al escribir esto) ya trae su propia barra fija «Enviar pedido» y toca los mismos archivos. Conflicto esperado en:
- `components/pos/order-builder.tsx`: V2-17 tiene un `<div className="sticky bottom-0 …">` con total y botón. **Resolver** conservando su selector «Carta digital | Cupón 5D», sus props `back`/`couponEnabled`/`couponAccounts` y el campo oculto `coupon`, y reemplazando ese `<div>` por `<OrderBar count total secondaryLabel cashOpen />`. Conservar la prop `cashOpen` y el relleno inferior (`pb-16` en la última categoría, `scroll-mb-32` en cada producto).
- `actions/pos.ts` → `createOrderAction`: V2-17 termina con `?cupon=` / `back`; aquí con `to=caja`. Orden sugerido: cupón → `to=caja` (con `redirect()` y `?ok=` antes de `#cobrar`, no `doneOk`) → `back` → cuenta. Si hay cupón y `to=caja`, mandar `?cupon=…&ok=…#cobrar`.
- `app/(dashboard)/pos/page.tsx` y `app/(dashboard)/pos/tab/[accountId]/page.tsx`: ambas ramas modifican las llamadas a `<OrderBuilder>`; sumar `cashOpen={!!cash}` a las suyas. `id="cobrar"` en el formulario de cobro es idéntico en las dos ramas.
- Pruebas: los botones `send-order` (V2-17 lo pone en su botón único) y `send-to-cashier` coexisten; ajustar `e2e/pos.spec.ts` si V2-17 renombró «Enviar comanda a cocina» a «Enviar pedido».

## Pendiente
- **Prueba en iPad / Safari físico** (vertical y horizontal, con teclado en pantalla abierto en un campo de nota): las pruebas automáticas usan el motor WebKit emulado, no el dispositivo. Verificar sobre todo `sticky` + `env(safe-area-inset-bottom)` y que el teclado no tape el campo enfocado.
- Comprobar que, tras integrar con V2-17, «Cobrar ahora» de la cola y «Enviar a caja» no ofrezcan dos cobros sobre la misma cuenta (ambos usan `settleTabAction` y la cuenta se cierra, pero conviene verlo junto).
