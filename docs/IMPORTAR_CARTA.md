# V2-19 · Importación masiva de la carta (Excel / CSV y foto con IA)

Estado: **implementada y probada en desarrollo local** (rama `v2-19-importar-carta`, sobre `main` = `8e062eb`). **No publicada, sin migraciones, sin tocar producción ni la migración 0036.** La lectura por foto con la IA real **no se ha probado** (ver «Pruebas»).

## Qué hace
Pantalla `/menu/import` (botón «Importar carta» en `/menu`). Permiso: módulo POS + `menu:manage` (el mismo de la carta), comprobado en servidor en cada acción.

1. **Excel / CSV** (`.xlsx`, `.xls`, `.csv`): plantilla descargable (`/menu/import/plantilla`, `?f=csv`), mapeo flexible de columnas (se adivina por los títulos; si no hay títulos, por el contenido; el usuario puede corregirlo), filas de sección («BEBIDAS») como categoría de las siguientes.
2. **Foto** (JPG, PNG, WebP; «Tomar foto» abre la cámara en iPad/tablet, «Elegir de la galería» abre el selector): el navegador reduce la foto (lado mayor 1568 px, JPEG) y el servidor la envía a Claude con salida estructurada (JSON). Devuelve categoría, nombre, precio y descripción. Varias fotos se suman a la misma lista.
3. **Vista previa obligatoria y editable**: nombre (negrita), categoría (con sugerencias), precio, descripción, disponible, borrar fila, agregar fila. Marca precio inválido (vacío, 0, negativo, >2 decimales, >S/ 9,999.99), nombre vacío o largo, duplicados dentro de la lista (sin tildes ni mayúsculas) y choque con insumos. **No se puede guardar con errores.**
4. **Guardar**:
   - *Agregar a la carta actual*: crea lo nuevo y **actualiza** (precio —con historial—, categoría, descripción, disponibilidad) lo que ya existe con el mismo nombre; no duplica; reactiva y publica lo que estaba retirado.
   - *Reemplazar carta completa*: lo anterior + retira de la carta los platos publicados que no vienen en la lista. **Se ocultan y desactivan; no se borra nada** (ventas, recetas, historial; reactivables desde Inventario). Doble confirmación: casilla + escribir `REEMPLAZAR` + diálogo final, mostrando cuántos y cuáles se retiran. El servidor recibe el conteo mostrado y rechaza si la carta cambió entretanto.

## Seguridad y costos
- `tenantId` siempre de la sesión; todas las consultas/escrituras filtradas por tenant; una transacción (todo o nada). Nunca toca insumos ni productos que no son de la carta.
- El servidor **vuelve a validar todo** (Zod + las mismas reglas puras); lo que manda el navegador no se confía.
- Archivos: tamaño (Excel/CSV ≤ 900 KB, foto ≤ 950 KB tras reducir; las Server Actions admiten 1 MB), tipo por **bytes** (no por extensión): fotos con `detectImage`, hojas por firma ZIP/OLE o texto. Solo valores (sin fórmulas, macros ni HTML). Máx. 500 productos.
- IA: la clave (`ANTHROPIC_API_KEY`) solo existe en el servidor. **Límite de uso por establecimiento**: 10 lecturas/hora y 30/día (configurable), contado en `AuditLog` (cada intento cuenta, salga bien o mal). Cada lectura registra tokens y modelo (sin nombres ni precios). La foto no se guarda. El texto de la foto se trata como dato, no como instrucciones.
- Auditoría: `menu.import.merge`, `menu.import.replace`, `menu.import.photo(.result)`: solo conteos e ids.

## Variables de entorno
| Variable | Obligatoria | Efecto |
|---|---|---|
| `ANTHROPIC_API_KEY` | solo para la foto | Sin ella, la pestaña de foto avisa y Excel sigue funcionando. Es la misma del chatbot. |
| `ANTHROPIC_MODEL` | no | Modelo (por defecto `claude-opus-5-5`, el mismo del chatbot). **Decisión de costos:** un modelo más económico (p. ej. `claude-sonnet-5-5`) afecta también al chatbot. |
| `MENU_IMPORT_AI_EFFORT` | no | `low` (defecto) / `medium` / `high`. |
| `MENU_IMPORT_AI_PER_HOUR` / `MENU_IMPORT_AI_PER_DAY` | no | Límites por establecimiento (10 / 30). `0` desactiva la foto. |

## Dependencia nueva
`xlsx` (SheetJS CE 0.20.3) vendorizado en `vendor/xlsx-0.20.3.tgz` (`"xlsx": "file:vendor/xlsx-0.20.3.tgz"`, descargado del CDN oficial de SheetJS `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` y fijado por sha512 en el lockfile; el build no depende del CDN): la versión de npm (0.18.5) está abandonada y tiene vulnerabilidades conocidas (prototype pollution y ReDoS). Solo se usa **en el servidor** (el navegador no lo carga). Aprobada por el propietario el 20/12/2026.

## Archivos
Nuevos: `lib/menu/import-pure.ts`, `import-file.ts`, `import-ai.ts`, `import-service.ts`, `actions/menu-import.ts`, `app/(dashboard)/menu/import/page.tsx`, `app/(dashboard)/menu/import/plantilla/route.ts`, `components/menu/admin/menu-importer.tsx`, `tests/menu-import-{pure,file,ai}.test.ts`, `tests/remote.menu-import.test.ts`, `e2e/menu-import.spec.ts`, este documento.
Modificados: `app/(dashboard)/menu/page.tsx` (botón y ícono), `package.json`, `package-lock.json`.
