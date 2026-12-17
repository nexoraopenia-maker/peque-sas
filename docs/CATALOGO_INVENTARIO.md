# V2-2 · Catálogo, recetas e inventario

Segunda fase de la actualización integral V2 (`docs/AUDITORIA_V2.md`, §6). Rama `v2-2-catalogo` (basada en `v2-1-ludoteca`); migración **0027** (`0027_catalog_recipes`), aditiva, **solo aplicada en la base local**. Nada de esto está en producción.

## 1. Qué había y qué se añadió

| Requisito | Antes | Ahora |
|---|---|---|
| Productos con nombre, SKU, unidad, precio, stock y mínimo | `Product` (crear y listar; **no se podía editar** ni cambiar el precio) | Igual, más **edición completa** desde la pantalla, sin intervención del programador |
| Categorías | No existían | Categorías por establecimiento (Cafés, Helados, Waffles…), con activar/desactivar |
| Fotografías | No existían ni había almacenamiento | **Arquitectura S3 compatible** (firma SigV4 propia, validación por bytes, llaves por establecimiento) y subida/quitado de fotos; sin proveedor configurado queda desactivado con un aviso |
| Costos y margen | No existían | Costo por unidad en **milésimas de céntimo** (ej. S/ 0,0200 por gramo), margen sobre el precio, costo de un producto por receta calculado de sus ingredientes |
| Disponibilidad | Solo activo/inactivo | Disponible · **Agotado** · **Oculto temporalmente** · **Próximamente**, con fecha «hasta»; el agotado también es **automático** (sin stock o sin insumos para la receta) |
| Productos agotados / disponibilidad temporal | — | No se ofrecen en caja, cuentas ni reservas y el servidor **rechaza** venderlos; nunca se borran ni pierden su historial |
| Ingredientes e insumos | No existían | Tipo de producto: terminado, ingrediente, insumo, topping, material de empaque; los insumos no se venden |
| Inventario y movimientos auditados | `StockMovement` entrada/salida/ajuste | Cada movimiento lleva **tipo** (compra, entrada, venta, consumo, merma, ajuste, devolución), **origen**, responsable y motivo (obligatorio en mermas y ajustes); pantalla con filtros |
| Recetas y fichas técnicas | No existían | Receta por producto: ingredientes y cantidades en la unidad del insumo, notas, costo, margen y «cuántas se pueden preparar» |
| Descuento automático al vender | Descuento del propio producto | Un producto con receta descuenta **sus ingredientes**, en cada venta de caja, cargo de cuenta o consumo |
| Control transaccional / sin duplicados | Descuento condicionado atómico | Libro `StockConsumption` con **índice único por origen**: la misma venta descuenta una sola vez; todo o nada; se devuelve exactamente lo descontado |
| Alertas de stock mínimo | Contador en el panel | Lista con nombres en el **dashboard** y en el inventario (incluye insumos) |
| Precios sin programador | — | Edición con **historial inmutable** (quién, cuánto, por qué); el precio nuevo rige desde ya |
| Compras y proveedores | No existían | Proveedores y compras con costo promedio ponderado, idempotentes e inmutables |

## 2. Decisiones de diseño

- **Un solo motor de stock.** Ingredientes, insumos y empaques son filas de `Product` (no hay una tabla de «ingredientes» duplicada): el mismo `stock`, el mismo `StockMovement` y las mismas reglas atómicas. La ficha ampliada (`ProductDetail`) y todo lo demás vive en **tablas laterales** (la regla del proyecto: no se añaden columnas a tablas existentes, para que el código funcione antes de migrar).
- **Dinero.** Precios en céntimos enteros (como siempre). El **costo por unidad** se guarda en milésimas de céntimo (`unitCostMilli`, S/ 1 = 100 000) y se redondea **una sola vez** al céntimo al calcular un total.
- **Cantidades de receta** enteras en la unidad base del insumo (g, ml, unidad…); sin fracciones ni conversiones de unidad (límite documentado).
- **Receta ≠ stock propio.** Con «Al vender, descontar los ingredientes», el producto no usa su propio stock (un waffle se hace al momento). Sin esa opción el producto funciona como siempre.
- **Sin recetas anidadas.** Un ingrediente no puede tener a su vez receta ni ser el propio producto (también lo impide un disparador de la base); evita ciclos y descuentos ambiguos.
- **Devolución exacta.** Al anular un cargo se devuelve lo registrado en el libro, **aunque la receta haya cambiado después**.
- **Disponibilidad.** Se evalúa en el servidor al vender; la fecha «hasta» hace que un estado temporal venza solo (sin tareas programadas). Un producto «agotado» automático vuelve a estar disponible al reponer.
- **Precios con historial.** Alta y cambios de precio/costo escriben `ProductPriceChange` (inmutable). Una compra actualiza el costo con promedio ponderado `(stock·costo + cantidad·costo nuevo)/(stock+cantidad)` y también queda en el historial.
- **Compras inmutables.** Un error se corrige con un ajuste; una compra repetida (doble clic, reintento, simultánea) no entra dos veces (clave de idempotencia).

## 3. Almacenamiento de fotos (arquitectura S3, **nada contratado**)

- `lib/storage/`: interfaz `ObjectStorage`, cliente `S3Storage` (AWS S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO), firma **SigV4 propia sin dependencias** (verificada con los dos ejemplos oficiales de AWS: GET con `Range` y PUT con `$` en la llave), `MemoryStorage` para pruebas.
- Configuración opcional por variables `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (+ `S3_REGION`, `S3_PATH_STYLE`), validadas en `lib/env.ts` (juntas o ninguna; https en producción). Sin ellas: aviso en la pantalla y en `/api/health`; **todo lo demás funciona**.
- Seguridad: las imágenes se validan **por sus bytes** (JPG, PNG, WebP; hasta 2 MB; un SVG o un archivo renombrado se rechaza); la llave es `tenants/<establecimiento>/products/<producto>/<aleatorio>.<ext>` (jamás el nombre del archivo subido) y solo se sirve o borra si pertenece a la carpeta del establecimiento; la ruta de imagen exige sesión y permiso y responde con `nosniff`.
- **No verificado contra un proveedor real.** Probado contra un servidor S3 falso local que exige la firma y el hash del cuerpo. El primer paso real será probar con el bucket que elija el propietario (R2, B2 y S3 tienen capa gratuita, pero **no se activa nada sin su autorización**).

## 4. Base de datos (migración `0027_catalog_recipes`: 10 tablas nuevas, 0 columnas nuevas)

`ProductCategory`, `ProductDetail`, `ProductPriceChange`, `Recipe`, `RecipeItem`, `StockMovementDetail`, `StockConsumption`, `Supplier`, `Purchase`, `PurchaseItem`.
En la base: claves foráneas compuestas `(tenantId, …)` (un ingrediente, categoría o proveedor de otro establecimiento es **imposible**), `CHECK` de estados, costos y cantidades, índice único del libro de consumos, y disparadores: historial de precios, tipos de movimiento, compras y consumos **inmutables** (el consumo solo admite su reversión, una vez) y «un producto no es ingrediente de sí mismo». Borrado al convertir una demo: cubierto.
**Reversión manual:** `prisma/migrations/0027_catalog_recipes/rollback.sql` (solo si no hay datos que conservar).
**Ensayo sobre una copia anonimizada de producción:** pendiente de pedir (`node scripts/rehearse-migration.mjs 0027_catalog_recipes …`).

## 5. Compatibilidad antes de migrar

Con el código nuevo y **sin** la 0027: el catálogo muestra los productos de siempre (valores por defecto), las ventas de caja, cuentas y reservas descuentan stock como antes, los movimientos manuales se listan sin tipo, y las funciones nuevas (categorías, costos, recetas, compras) explican «Falta aplicar la migración 0027». Al aplicarla se activa todo sin redeploy (≤ 30 s). Prueba por etapas: `tests/schema-compat.test.ts` («V2-2»).

## 6. Rutas y permisos

| Ruta | Permiso | Módulo |
|---|---|---|
| `/products` (catálogo, edición, categorías, fotos), `/products/recipes`, `/products/movements`, `/products/purchases` | `inventory:manage` (propietario y administrador) | Inventario |
| `/products/[id]/image` | `inventory:manage` o `cash:use` | Inventario |
| Ofrecer productos en caja, cuentas y reservas | los de siempre; ahora solo productos **vendibles y disponibles** | — |

Recepción y docentes no administran el inventario (probado: 403/404).

## 7. Pruebas (ejecutadas)

- **Unitarias:** costos, márgenes, promedio ponderado, disponibilidad, recetas, movimientos (`inventory-pure`); SigV4 con ejemplos oficiales, validación de imágenes, llaves, `S3Storage` con doble (`storage-pure`).
- **Integración (`remote.inventory-v2`, 14):** descuento por receta con origen y movimientos de consumo; **no se duplica** (reintento y 3 envíos simultáneos); todo o nada con el ingrediente faltante nombrado; 10 ventas simultáneas con insumos para 5 → 5; anulación que devuelve exactamente lo descontado aunque la receta cambie y solo una vez; agotado/oculto/próximamente/vencido/insumo; agotado automático y reposición; precios y costos con historial inmutable; costo por receta en milésimas; compras (promedio ponderado, idempotencia simultánea, todo o nada, inmutables); movimientos manuales con tipo y sin saldos negativos; stock mínimo; categorías y aislamiento entre establecimientos; recetas sin anidar y desactivación sin perder historial.
- **Compatibilidad por etapas:** código nuevo sin la 0027 y activación al aplicarla.
- **Navegador (7):** categorías e ingredientes; compra y movimientos; receta → costo/margen → venta en caja → ingredientes descontados; agotado y oculto con fecha vencida; precio con historial y alerta de stock bajo (inventario y dashboard); **foto contra un S3 falso** (rechazo por bytes, firma y hash verificados, servida solo con sesión, borrada al quitarla); permisos y 4 pantallas sin desbordes a 390 px.

## 8. Límites y pendientes (honestos)

- **Fotos:** no verificadas con un proveedor S3 real; aún no se muestran en caja/cuentas (se usarán en la carta QR de la V2-6).
- **Kits de eventos** (`lib/reservations/events.ts`) siguen descontando stock directamente (no usan receta ni disponibilidad ni llevan tipo de movimiento): se unificarán con el motor en la V2-3.
- **Recetas:** cantidades enteras en la unidad del insumo, sin merma porcentual ni rendimiento por lote, sin equivalencias de unidades ni sustitutos.
- **Compras:** sin anulación (se corrigen con un ajuste) ni pagos a proveedores.
- **Alertas de stock mínimo por WhatsApp** (regla de automatización): pendiente; hoy se ven en pantalla.
- **Comandas, cocina, mesas y áreas de caja** son la V2-3; la **carta QR y los configuradores** (Food Experience), la V2-6.
