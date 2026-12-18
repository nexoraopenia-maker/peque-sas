# V2-6 — Carta digital por QR y configuradores de platos (migración 0031)

**Estado:** implementada y probada localmente; la migración 0031 **no está aplicada en producción**.
**Rama:** `v2-6-carta-qr` (basada en `v2-5-talleres`). Módulo requerido: POS (`requireModule("POS")`).

## Qué había y qué se agrega
- Existían: POS, comandas, cocina, mesas, recetas/inventario (V2-2/V2-3).
- Se agrega: carta pública por QR (`/carta/[slug]`), pedidos desde el celular del cliente, y configuradores de platos
  armables (hamburguesa, pizza, helado, waffle) con reglas, precios y descuento de inventario por opción.

## Decisiones de diseño
- **El precio lo calcula siempre el servidor** (`priceSelection`); el navegador solo muestra una vista previa.
- **Los pedidos QR quedan en estado RECEIVED** hasta que el personal los confirme en `/pos` («Pedidos por QR por confirmar»);
  recién ahí se crea la línea de cuenta y se **descuenta el inventario**, incluidos los ingredientes de cada opción
  (`AccountLineOption`, inmutable; la anulación devuelve exactamente lo descontado).
- **Protecciones del endpoint público:** campo trampa (honeypot), máximo 20 ítems por pedido, 30 pedidos/10 min por
  establecimiento, 40 pendientes, 3 por teléfono/10 min; carta deshabilitada o establecimiento suspendido => 404.
- **Slug** único global con palabras reservadas bloqueadas; colores `#RRGGBB` con contraste calculado.
- Disponibilidad de cada opción según el stock de su ingrediente (las opciones agotadas se bloquean).
- Reglas del motor (`lib/menu/engine.ts`): grupos con mínimo/máximo, obligatorios, cantidades incluidas y máximas,
  conflictos entre opciones (par ordenado), mitades en pizza.
- Visual: capas 2.5D (hamburguesa/pizza, imágenes de referencia adaptadas) y SVG propios (helado/waffle).
  **No se usa `three` ni se promociona como «5D»**: solo interactividad visual; las imágenes se rotulan «ilustración de referencia».

## Base de datos (0031, solo tablas nuevas)
MenuSettings, MenuProduct, MenuGroup, MenuOption, MenuConflict, PosOrderItemOption, AccountLineOption. Con `rollback.sql`.
Lecturas protegidas con `tableExists` para funcionar antes de migrar.

## Pruebas
Unitarias `tests/menu-pure.test.ts` (13), integración `tests/remote.menu.test.ts` (9), compatibilidad por etapas en
`tests/schema-compat.test.ts`, navegador `e2e/menu.spec.ts` (5). Resultado de la corrida completa en `PROGRESO.md`.

## Límites conocidos
- Fotos reales requieren proveedor S3/R2 (sin contratar, sin verificar).
- Sin pasarela de pago: el cliente paga en el local.
- Sin notificación por WhatsApp de pedidos nuevos.
- El configurador no está integrado a la pantalla del POS del personal (el personal confirma pedidos QR).
- Los platos necesitan receta base/empaque para controlar stock.
- Sin vista 3D (pendiente de aprobación para añadir `three`).

## Actualización (Food Experience 5D, migración 0032)
Ver [FOOD_EXPERIENCE_5D.md](FOOD_EXPERIENCE_5D.md). Quedan superados dos límites de arriba: el configurador **ya está integrado al POS del personal**, y existe una vista 3D
(hamburguesa y pizza) con `three`, cargada solo bajo demanda. Se añaden las plantillas malteada, postre y bebida, tamaños, estadísticas (`/menu/stats`) y la migración 0032.
