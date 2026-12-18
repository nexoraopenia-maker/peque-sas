# Food Experience 5D (V2-6b) — configuradores de platos, POS del personal y estadísticas

**Rama:** `v2-6-carta-qr` · **Migración nueva:** `0032_menu_templates` (**no aplicada en producción**; tampoco la 0031).
**Auditoría previa (Nexara ↔ PequesSaaS):** [FOOD_EXPERIENCE_5D_AUDITORIA.md](FOOD_EXPERIENCE_5D_AUDITORIA.md). Base: [CARTA_QR.md](CARTA_QR.md) (V2-6).

> **Qué significa «5D».** Es el nombre comercial del módulo. Técnicamente: dibujo por capas 2.5D + vista 3D girable (hamburguesa y pizza) +
> precio y reglas en vivo + validación de insumos + envío a cocina. **Nada de lo que dibuja el sistema son fotografías** y se rotula
> «Ilustración de referencia» / «Modelo 3D de referencia». Las fotos reales requieren almacenamiento S3/R2 (sin contratar).

## Estado por funcionalidad

Etiquetas: **V** implementada y verificada (prueba que pasó) · **P** parcial · **NI** no implementada. «Verificada» = hay una prueba automática que la ejercita y pasó
en la base local de pruebas; **nada se verificó en producción ni con equipos reales** (iPhone, Android, tablets).

| Requisito del encargo | Estado | Dónde / cómo se verificó |
|---|---|---|
| Categorías: pizzas, hamburguesas, helados, waffles | **V** | Ya existían (V2-6); ahora con **tamaños** que escalan el dibujo |
| **Malteadas** (plantilla `SHAKE`) | **V** | Vaso/copa, hasta 3 sabores en capas, crema, salsas, toppings, frutas. `menu-pure` + `remote.menu` + e2e |
| **Postres** (plantilla `DESSERT`) | **V** | Base (brownie/cheesecake/torta/flan), helado, salsas, frutas, crema, toppings, porción |
| **Bebidas y especiales** (plantilla `DRINK`) | **V** | Vaso frío/alto/taza caliente, base (limonada, chicha…), hielo, espuma/crema, jarabes, adornos |
| Tamaños, masas, quesos, salsas, toppings, frutas, complementos | **V** | Son grupos de opciones del producto (mín./máx., incluidas, extras, obligatorias) |
| Visualización dinámica | **V** (2.5D para las 8) · **V** (3D: hamburguesa y pizza) | `components/menu/stage.tsx`, `stage-3d.tsx` |
| Precio final automático | **V** | `evaluate()` en el navegador (vista previa) y **siempre recalculado en el servidor** |
| Disponibilidad de ingredientes | **V** | Una opción se bloquea si su insumo no alcanza; `Sin stock: …` |
| Pedido personalizado a cocina | **V** | Por QR (cliente) **y por el POS del personal** |
| Carta QR · Catálogo · Recetas · Inventario · Caja | **V** | Pedido → cuenta → descuento exacto de insumos → cobro; anular devuelve lo descontado |
| POS del personal con el configurador | **V** (nuevo) | `components/pos/order-builder.tsx` + `priceStaffItems` |
| Comandas / cocina | **V** | Cocina muestra opciones, quitados y la nota del mozo; **la comanda impresa ya lleva las opciones** (antes las descartaba) |
| Reportes | **V** (nuevo) | `/menu/stats` y CSV: canal, tipo, opciones, quitados, insumos y costo estimado |
| Biblioteca de capas/GLB propios, cupones, zonas de delivery, pago en línea, fotos reales | **NI** | Requieren S3/R2, pasarela y reglas comerciales (ver «Límites») |

## Relación con Nexara (solo referencia; los sistemas son independientes)

Nexara se **leyó** (solo lectura) para la auditoría; **no se copió código de Nexara a PequesSaaS ni se modificó nada en Nexara**.

| Concepto tomado como referencia | Cómo se hizo en PequesSaaS |
|---|---|
| Motor de reglas y composición 2.5D | Ya adaptados en V2-6 (anterior a este trabajo); ampliados aquí |
| Vista 3D con `three`, cargada solo bajo demanda y con vuelta a 2.5D sin WebGL | **Escrita desde cero**: `stage-3d.tsx`, `stage-view.tsx`, `three/scene.ts`, `three/models.ts` (geometría propia, más esquemática) |
| Panel (biblioteca, cupones, zonas), Socket.io, Blob, RLS/Postgres | **No se usan**: arquitectura distinta (SQLite/Turso) |

Dependencia nueva: **`three` ^0.180.0** (+ `@types/three`, solo desarrollo). Se descarga únicamente cuando el cliente toca «3D».

## Decisiones

1. **El precio lo calcula siempre el servidor**; el navegador envía ids y cantidades. El POS del personal usa la misma función que el QR (`priceSelection`).
2. **Migración 0032** (aditiva): reconstruye `MenuProduct` copiando todas sus filas para ampliar el `CHECK` de plantillas (SQLite no permite alterarlo). Con la 0031
   sola, todo sigue funcionando con las 5 plantillas anteriores y la interfaz avisa qué falta; al aplicarla se activan solas (sin redeploy). Reversión: `rollback.sql`.
3. **Tamaños sin cambio de esquema**: una opción con un «dibujo de tamaño» (`*-size-s|m|l`, escala 0.8 · 0.9 · 1). El precio y el consumo los pone la opción.
4. **Nota de cocina**: `PosOrderItem.notes` (≤120, inmutable) guarda el resumen de lo elegido y, si el mozo escribe algo, `· Nota: …` al final (el resumen se recorta antes).
5. **Reporte honesto**: «valor pedido» ≠ cobrado (descuentos, medios y devoluciones están en «Caja por áreas»); costo de insumos = estimación solo con costos registrados.

## Archivos nuevos o modificados

- `prisma/migrations/0032_menu_templates/` (migración + reversión) · `lib/db/expected-migrations.ts`
- `lib/menu/presets.ts` (8 plantillas, tamaños, ~100 ingredientes) · `composition.ts` (pilas de malteada/postre/bebida, escala) · `order-rows.ts` (**nuevo**, puro) ·
  `service.ts` (`templatesReady`, `priceStaffItems`, `staffDishes`) · `report.ts` (**nuevo**) · `demo.ts` (3 platos + tamaños)
- `components/menu/stage.tsx` (3 dibujos SVG) · `stage-view.tsx`, `stage-3d.tsx`, `three/*` (**nuevos**) · `configurator.tsx`
- `components/pos/order-builder.tsx` · `lib/pos/orders.ts` · `actions/pos.ts` · páginas `/pos`, `/pos/tab/[id]`, `/kitchen`, `/kitchen/print/[id]`
- `app/(dashboard)/menu/stats/` (**nuevo**: página + `export/route.ts`) · `app/(dashboard)/menu/page.tsx`
- Pruebas: `tests/menu-pure.test.ts`, `tests/remote.menu.test.ts`, `tests/schema-compat.test.ts`, `e2e/v2-6-food-experience.spec.ts`, `e2e/menu.spec.ts`

## Seguridad y multi-tenant

- `priceStaffItems`/`createOrder`: el producto debe pertenecer al `tenantId` de la sesión; un producto ajeno falla con «Producto no válido» (probado).
- `/menu/stats` y su CSV exigen módulo POS + permiso `menu:manage` en servidor; recepción y sin sesión reciben 403 (probado en navegador).
- El navegador nunca envía precios; campos extra se ignoran (probado con un precio inyectado).
- Lo elegido en cada ítem es inmutable (trigger de base de datos) y la cocina lee lo guardado, no lo que el cliente vuelva a enviar.

## Límites conocidos

- **3D solo en hamburguesa y pizza**. Helado, waffle, malteada, postre y bebida se ven en 2.5D (SVG propio).
- Los modelos 3D son geometría generada por código: muestran la composición, **no son fotos ni escaneos**. Sin carga de GLB propios.
- Sin fotos reales de platos (requiere S3/R2 contratado), sin cupones ni zonas de delivery, sin pasarela de pago: el cliente paga en el local.
- Sin notificación por WhatsApp de pedidos nuevos; el bot no usa aún los configuradores.
- Pendiente de verificar: teléfonos/tablets reales (iPhone, Android), rendimiento (Lighthouse), accesibilidad con lector de pantalla, producción.
- El costo de insumos del reporte depende de que cada insumo tenga costo registrado.
