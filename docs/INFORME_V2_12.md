# V2-12 Experiencia comercial: informe de la rama `v2-12-ux-comercial` (19/12/2026)

Incluye `v2-11-carta-rediseno`. **Nada de esto está en producción**: producción sigue en `95d15d8` con 34 migraciones.

## Qué cambia
| # | Módulo | Cambio | Migración |
|---|---|---|---|
| 1 | Carta digital | Rediseño de `/menu` (pestañas, buscador, filtros, interruptor Publicado, panel de edición) e imágenes sin cajas grises: foto → plato dibujado con composición de muestra → 22 ilustraciones propias (incluido «combo») | No |
| 2 | Mesas | Plano a escala con cuadrícula (10/25/50/100 cm) y regla de 1 m. Arrastrar y soltar con ajuste; teclado (flechas = 1 cuadro, Mayús = 1 cm, R = 15°). Medidas y rotación por mesa; zonas por color; mesas ocupadas en rojo; mesa nueva en el primer hueco libre. Guardado serializado por mesa (nunca gana un valor antiguo). Bloqueo intacto: no se desactiva con cuenta abierta | **0035** (`FloorPlan`, `DiningTableLayout`); sin ella sigue funcionando con posX/posY |
| 3 | Cocina | Resumen (comandas, ítems, espera más larga, atrasadas), columnas con color y contadores, tarjetas grandes con borde por urgencia (las atrasadas primero y latiendo), estados vacíos con guía y accesos | No |
| 4 | Ludoteca | «Nuevo cliente» en el ingreso: menor + apoderado (+ autorizado para recoger). Reutiliza al apoderado por DNI o teléfono (avisa «ya registrado»), no duplica al menor, «+ Hermano/a», consentimiento Ley 29733. Ajustes plegados | No |
| 5 | SuperAdmin | Ficha del cliente por bloques con índice y zona crítica separada; aviso «convertir en cuenta real» en demos; «+ Nuevo cliente (cuenta real)» destacado; usuarios de demo elegidos explícitamente (por defecto ninguno) | No |
| 6 | Marca blanca | `/settings/branding`: logo optimizado en el navegador (≤ 512 px, ≤ 150 KB) guardado en la base o como URL https pública (columna lista para S3/R2); colores con contraste AA garantizado en tema claro y oscuro (probado sobre todo el espacio RGB); logo en el menú y en la carta QR | **0035** (`TenantBranding`) |

## Migración 0035 (aditiva)
- Solo crea 3 tablas; no toca ninguna tabla, columna, disparador ni fila existente. La reversión consiste en borrar esas 3 tablas.
- Manifiesto vigente (`docs/evidencia/migraciones-esperadas.json`): base = producción actual (34 migraciones, 130 tablas, huella `baf7cec6…`, código `95d15d8`); lote = 0035; resultado = 35, 133 tablas, huella `615e95ad…`.
- El lote 0026–0034, ya aplicado, queda como evidencia en `migraciones-aplicadas-0026-0034.json`.
- Herramientas generalizadas (sin valores fijos): `prod-preflight`, `db-apply-guarded` (frase `APLICAR 0035-0035 <commit>`), `db-rollback-check` y `db-rollback-guarded`. Probadas en `tests/ops-tools.test.ts`.
- **Respaldo** de producción: `produccion/20261219T045122Z` (130 tablas, 34 migraciones). Verificado y restaurable, cifrado con clave nueva en el Llavero; copia en claro eliminada.
- **Ensayo** sobre una copia anonimizada del estado actual de producción, sin errores:
  - las 129 tablas existentes quedan idénticas y las 3 nuevas nacen vacías;
  - integridad correcta y 0 claves foráneas rotas;
  - un fallo a mitad de la migración se revierte entero;
  - `rollback.sql` deja la base exacta y se puede volver a aplicar;
  - el respaldo restaura la base original.

## Pruebas (base local nueva con 35 migraciones)
TypeScript, ESLint, Prisma y compilación de producción, sin errores · unitarias **804** · integración **386** (16 omitidas: servicios externos) · navegador **139/139** (incluye `e2e/v2-12.spec.ts`).

## Pendiente y fuera de alcance
- Fotos reales de productos: requieren S3/R2 (sin contratar). Mientras tanto, ilustraciones y dibujos.
- Logo por URL: se muestra tal cual; si la web de origen lo cambia o lo quita, deja de verse.
- Probar en tablets y móviles reales: plano táctil, cocina y alta rápida.
