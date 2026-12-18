# Ensayo de la migración 0027 (`0027_catalog_recipes`) sobre una copia anonimizada de producción

**Resultado: la migración es segura de aplicar.** Se ensayó el 17/12/2026 con el mismo procedimiento que la 0026 ([ENSAYO_0026.md](ENSAYO_0026.md)), sobre una copia local y anonimizada del estado real de producción. **No se modificó la base de producción**: el único acceso fue la lectura del clonado. Las copias de la base ya fueron borradas (quedan este informe y [evidencia/ensayo-0027.json](evidencia/ensayo-0027.json), solo con recuentos y nombres de tablas).

```
node scripts/rehearse-migration.mjs 0027_catalog_recipes <directorio_de_trabajo> .env.prod.local
```

Nota de alcance: el script parte de «todas las migraciones anteriores a la ensayada», es decir, **con la 0026 ya aplicada** (85 tablas). En producción hoy faltan la 0026 y la 0027 (y la 0028 cuando se autorice): la 0026 se ensayó sola sobre el estado real (25 migraciones) y esta, sobre el estado posterior. El camino acumulado (25 → todas las pendientes en orden) se ensaya al cerrar cada fase con `scripts/rehearse-migration.mjs` y se documenta en el informe de la fase.

## Resultados

| Comprobación pedida | Resultado |
|---|---|
| Aplicación | **Un solo lote transaccional** (37 sentencias); 27 aplicadas, 0 pendientes |
| Integridad de las tablas existentes | **85 tablas idénticas** antes y después (filas, contenido y columnas); `integrity_check = ok`; claves foráneas rotas: 0 (antes 0). 10 tablas nuevas, vacías: ProductCategory, ProductDetail, ProductPriceChange, Purchase, PurchaseItem, Recipe, RecipeItem, StockConsumption, StockMovementDetail, Supplier |
| Reversibilidad | `rollback.sql` deja tablas, columnas, índices y disparadores **idénticos a los originales**; se puede volver a aplicar |
| Fallo a mitad de la migración | Inyectada una sentencia inválida al 75 %: la migración falló, **0 tablas nuevas quedaron y 0 existentes cambiaron**; la migración correcta se aplicó después sin problemas |
| Restauración desde el respaldo | La copia previa restaura la base original sin diferencias |
| Compatibilidad con las funcionalidades anteriores | Toda la suite de integración (**25 archivos, 312 pruebas**) y toda la de navegador (**97 pruebas**) pasan con la aplicación apuntando a la copia migrada |
| Los 95 modelos (85 + 10) | Se consultan sin error contra la base migrada |
| Catálogo, recetas e inventario sobre el establecimiento real anonimizado | `tests/remote.rehearsal-0027.test.ts` (3 pruebas): los productos reales aparecen en el catálogo con valores por defecto compatibles y siguen vendiéndose; categoría, receta con descuento de ingredientes **una sola vez por venta**, anulación que devuelve exactamente lo descontado, historial de precios, producto agotado que no se puede vender, compra idempotente con costo promedio y alerta de stock bajo |

Errores encontrados: ninguno en la migración ni en el código.

## Recuperación en producción (cuando se autorice aplicarla)

Igual que la 0026: respaldo previo (punto de restauración de Turso), `node --env-file=.env.prod.local scripts/db-migrate.mjs` (todo o nada) y verificación de `/api/health`. La reversión manual está en `prisma/migrations/0027_catalog_recipes/rollback.sql`; al ser aditiva, volver al código anterior **no** exige revertir.

## Límites

La copia es de un establecimiento DEMO con 245 filas: valida estructura, integridad y compatibilidad, no rendimiento con volúmenes reales. SQLite local no reproduce la latencia de Turso remoto.
