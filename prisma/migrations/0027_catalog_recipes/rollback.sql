-- Reversión MANUAL de 0027_catalog_recipes. No la aplica ningún script automáticamente.
-- Solo si no hay datos que conservar en estas tablas y el código anterior a la V2-2 está desplegado (las migraciones son aditivas: para volver al código anterior NO hace falta revertir).
-- Antes: hacer una copia de la base (ver docs/ENSAYO_0026.md, «Recuperación»).
DROP TABLE "PurchaseItem";
DROP TABLE "Purchase";
DROP TABLE "Supplier";
DROP TABLE "StockConsumption";
DROP TABLE "StockMovementDetail";
DROP TABLE "RecipeItem";
DROP TABLE "Recipe";
DROP TABLE "ProductPriceChange";
DROP TABLE "ProductDetail";
DROP TABLE "ProductCategory";
DELETE FROM "_app_migrations" WHERE "name" = '0027_catalog_recipes';
