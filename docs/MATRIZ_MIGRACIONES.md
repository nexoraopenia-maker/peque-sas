# Matriz de migraciones 0026 → 0034 (ensayo del 18/12/2026; 0034 añadida el mismo día)

**Estado:** ensayadas **solo sobre copias anonimizadas y aisladas**. **Ninguna aplicada en producción** (sigue en 0001–0025, código `586e33d`). Este documento no autoriza ni ejecuta nada en producción.

## 1. Qué código corresponde a estas migraciones
| Pregunta | Respuesta verificada |
|---|---|
| Qué corre hoy en producción | Commit **`586e33d`** (`origin/main`, despliegue Vercel `dpl_99McxQBy`, 25/25 migraciones). Confirmado en Vercel (solo lectura). |
| Rama y commit que contienen **exactamente** el código de las migraciones 0026–0033 | Rama **`v2-10-integracion`** (HEAD en el momento del ensayo: `4ee8db0` + los commits posteriores de esta entrega). Contiene las nueve ramas de fase **completas** (todas verificadas con `git merge-base --is-ancestor`). |
| Qué commit introdujo cada migración | 0026 `4ede9db` (v2-1) · 0027 `eb65361` (v2-2) · 0028 `f96acaf` (v2-3) · 0029 `b0086ad` (v2-4) · 0030 `fdb7eda` (v2-5) · 0031 y 0032 `a71424b` (v2-6) · 0033 `a5b133d` (v2-8). V2-7 y V2-9 no tienen migración. |
| `main` local | `b03e90e` = `586e33d` + 1 commit de navegación («Cuentas» en el menú, también guardado en la rama `keep/nav-cuentas-b03e90e`), **sin publicar**. `v2-10-integracion` parte de él. |
| Migraciones 0001–0025 | **Idénticas byte a byte** entre `main` y `v2-10-integracion` (`git diff` vacío) y con las registradas en producción: `db-migrate.mjs` (que lanza error si una migración ya aplicada fue modificada) reconoció las **25 con su checksum real** al ejecutarse sobre la base restaurada del respaldo de producción. Entre `main` y la rama solo hay **16 archivos añadidos** en `prisma/migrations` (8 migraciones × `migration.sql` + `rollback.sql`). |
| Qué se despliega | Vercel construye desde `main`: habrá que integrar `v2-10-integracion` en `main` **solo con tu orden** (no se ha hecho ni se ha publicado ninguna rama). |

## 2. Orden exacto de aplicación y dependencias
`scripts/db-migrate.mjs` aplica por orden de nombre, cada migración en **un único lote transaccional** junto con su fila en `_app_migrations`, y se detiene en la primera que falle.

Orden: **0026 → 0027 → 0028 → 0029 → 0030 → 0031 → 0032 → 0033**.

Dependencias reales (análisis estático, `tests/migrations-deps.test.ts`, prueba permanente):
- **Cadena obligatoria: 0028 → 0031 → 0032.** La 0031 referencia tablas de la 0028 (`PosOrderItem`, `AccountLine` vía opciones de comandas); la 0032 reconstruye `MenuProduct`, creada por la 0031.
- **Independientes entre sí** (solo dependen de tablas que ya existen en producción): 0026, 0027, 0029, 0030 y 0033.
- Ninguna migración referencia algo que no exista todavía, ninguna repite un objeto, no hay números duplicados ni huecos (0001…0033), y la lista de migraciones esperadas del código coincide con la carpeta.
- Dependencias de datos de producción: `Tenant`, `User`, `Product`, `StockMovement`, `PlaygroundSession`, `Account`, `AccountLine`, `Sale`, `CashRegisterSession`, `Child`, `Guardian`, `AuditLog`.

## 3. Matriz
Riesgo = impacto sobre lo que **ya existe** en producción si algo saliera mal (no sobre lo nuevo).

| Mig. | Fase | Tablas nuevas | Objetos nuevos (índices / disparadores) | Toca algo existente | Depende de | Riesgo | Resultado del ensayo |
|---|---|---|---|---|---|---|---|
| 0026 `ludoteca_v2` | V2-1 Ludoteca inteligente | **8**: PlayCapacityException, PlayCapacityRule, PlayCapacitySettings, PlaySessionZone, PlayZone, PlaygroundOverageRule, PlaygroundTicket, PlaygroundTicketSettings | 11 / 2 | No | tablas de producción (`PlaygroundSession`, `Tenant`) | **Bajo** | 21 sentencias; tablas anteriores intactas; 8 nuevas vacías; fallo al 75 % revierte; reversión exacta |
| 0027 `catalog_recipes` | V2-2 Catálogo, recetas e inventario | **10**: ProductCategory, ProductDetail, ProductPriceChange, Purchase, PurchaseItem, Recipe, RecipeItem, StockConsumption, StockMovementDetail, Supplier | 20 / 7 | No | `Product`, `StockMovement`, `Tenant` | **Bajo** | 37 sentencias; idem |
| 0028 `pos_caja` | V2-3 POS, caja por áreas, comandas, cocina, mesas | **12**: AccountMove, CashMovement, DiningTable, PaymentMethodConfig, PosOrder, PosOrderEvent, PosOrderItem, ProductArea, SaleArea, SalePayment, SaleRefund, TabInfo | 23 / 12 | **Sí (único caso)**: reemplaza el disparador `AccountLine_immutable` y añade `AccountLine_move_logged` sobre `AccountLine` (tabla de producción) | `Account`, `AccountLine`, `CashRegisterSession`, `Product`, `Sale`, `User`, `Tenant` | **Medio** | 48 sentencias (el lote más grande); las **filas y la definición de las 77 tablas de producción no cambian**; solo cambia el disparador, que permite mover un cargo entre cuentas abiertas con registro en `AccountMove`; la reversión restaura el texto original del disparador **idéntico** |
| 0029 `memberships` | V2-4 Membresías, paquetes y fidelización | **7**: FrequencyRule, LoyaltyReward, LoyaltyRewardRedemption, Membership, MembershipChild, MembershipLedger, MembershipPlan | 14 / 5 | No | `Child`, `Guardian`, `Tenant`, `User` | **Bajo** | 26 sentencias; idem |
| 0030 `workshops` | V2-5 Talleres educativos | **6**: Workshop, WorkshopAttendance, WorkshopEnrollment, WorkshopProgress, WorkshopSession, WorkshopSlot | 13 / 5 | No | `Child`, `Tenant`, `User` | **Bajo** | 24 sentencias; idem |
| 0031 `menu_qr` | V2-6 Carta QR y configuradores | **7**: AccountLineOption, MenuConflict, MenuGroup, MenuOption, MenuProduct, MenuSettings, PosOrderItemOption | 10 / 2 | No | **0028** (+ `AccountLine`, `Product`, `Tenant`) | **Bajo-medio** (exige 0028) | 19 sentencias; idem |
| 0032 `menu_templates` | V2-6 Food Experience | 0 (reconstruye `MenuProduct`) | 1 / 0 | No: reconstruye una tabla **creada por la 0031**, no de producción | **0031** | **Medio-bajo** | 5 sentencias (`CREATE`, `INSERT…SELECT`, `DROP`, `RENAME`, índice) en un lote atómico; filas conservadas idénticas; CHECK ampliado; reversión degrada solo SHAKE/DESSERT/DRINK a GENERIC (prueba dedicada de 5 casos) |
| 0033 `security` | V2-8 Permisos por usuario y auditoría | **2**: AuditDiff, UserPermission | 5 / 2 | No | `AuditLog`, `Tenant`, `User` | **Bajo** | 9 sentencias; idem |
| 0034 `account_move_hardening` | V2-10 Endurecimiento del disparador de la 0028 (opción C, 18/12) | 0 | 0 / 1 (reemplaza `AccountLine_move_logged`) | Sí: el disparador que creó la 0028 sobre `AccountLine` (sin datos ni tablas) | **0028** | **Bajo** | 2 sentencias; reversión restaura la 0028 byte a byte; ver `docs/MIGRACION_0034.md` |
| **Total** | | **52 tablas nuevas** (77 → 129) | 97 índices y 35 disparadores creados (netos 96 y 34: el de `AccountLine` y el índice de `MenuProduct` se reemplazan); objetos de esquema 250 → 432 (+182) | **Solo el disparador de `AccountLine`** | | | **0 tablas de producción modificadas** |

Fases sin migración: **V2-7** (portal de padres), **V2-9** (informe de modo sin conexión), **V2-10** (integración y pruebas).

## 4. Resultados del ensayo (copia anonimizada derivada del respaldo; 307 filas, 77 tablas de producción + `_app_migrations`)
| Comprobación | Resultado |
|---|---|
| Conjunto 0026→0033 (15 pasos de `rehearse-migration.mjs`) | **15/15** (también el 18/12 en la primera pasada) |
| **Por migración**, en los dos modos de claves foráneas (**activadas**, el valor por defecto de Turso, del servidor libSQL y del modo `file:`; y, como caso adverso, **desactivadas** explícitamente con `PRAGMA`) — `rehearse-matrix.mjs` | **Todas correctas.** Para cada una: fallo inyectado al 75 % ⇒ error y la base queda idéntica (datos, esquema y registro); tablas de producción intactas (filas y definición); tablas nuevas vacías; `integrity_check=ok`; 0 claves foráneas rotas |
| Integridad de las 78 tablas | Las 77 tablas de producción + `_app_migrations` (25 filas conservadas, +8 nuevas): sin cambios. Para cubrir las tablas de credenciales que la copia anonimizada no trae, se **sembraron filas sintéticas** en 4 de ellas (`WhatsAppConfig`, `ParentAccessCode`, `ParentAuthEvent`, `LoginAttempt`); 3 no se pudieron sembrar (`SunatConfig`, `PaymentEvent`, `UserInvite`: su estructura se verifica, no su contenido) |
| Reversión **escalonada** (0033, 0032, … 0026) | Tras **cada** paso la base queda **exactamente** como antes de esa migración (esquema, datos, registro); al final, idéntica a producción |
| Reaplicación tras revertir | Mismo esquema final (huella `d2b46d71…`) y mismos datos, en ambos modos |
| Fallo a mitad de la **cadena** (script real, fallo en la 0030) | Código de salida 1; **quedan aplicadas 0026–0029 y ninguna posterior**; base íntegra; al corregir y volver a ejecutar se retoma desde la 0030 y el esquema final es idéntico |
| Análisis estático de la cadena (7 pruebas permanentes) | Numeración, duplicados, dependencias, reversiones y lista exacta de lo que se toca de producción (solo el disparador de `AccountLine`) |
| Funcionalidades por fase sobre la copia migrada (recorren el establecimiento real anonimizado) | V2-1 (4), V2-2 (3), V2-3 (3) y V2-4…V2-8 (6): **16/16** |
| Suite completa con el código nuevo sobre la copia migrada | Integración y navegador: ver §6 |
| **Código ACTUAL de producción (`586e33d`) sobre la base migrada** (lo que ocurre entre migrar y desplegar) | Integración: **23 archivos, 287 pruebas, todas correctas**. Navegador: ver §6 |

## 5. Consecuencias de un fallo y recuperación
| Escenario | Qué pasa | Cómo se recupera |
|---|---|---|
| Falla una sentencia **dentro** de una migración | Todo el lote se revierte (incluida su fila de `_app_migrations`): no queda ninguna tabla a medias (probado en las 8 migraciones y los 2 modos) | Corregir y volver a ejecutar `db-migrate.mjs` |
| Falla la migración *k* de la cadena | El script se detiene con código ≠ 0; quedan aplicadas las anteriores y ninguna posterior (probado con la 0030) | Volver a ejecutar: retoma desde la que falló. El código nuevo funciona con estados parciales (cada etapa tiene prueba de compatibilidad en `tests/schema-compat.test.ts`; lo no migrado muestra qué falta) |
| Se corta la conexión con el lote ya enviado | El `INSERT` en `_app_migrations` va **en el mismo lote**: o se aplicó todo o nada. Re-ejecutar es seguro (si ya constaba, aparece como «aplicada») | Volver a ejecutar |
| Hay que deshacer lo aplicado | `rollback.sql` en orden inverso devuelve esquema y datos de producción **idénticos**; **destruye los datos que se hayan guardado en las tablas nuevas** (ventas del POS, membresías, etc.) | Solo antes de usar lo nuevo. Después es preferible volver al **despliegue anterior** de Vercel (instantáneo): el código `586e33d` funciona sobre la base migrada (§4) |
| Se pierde o daña la base | — | Respaldo cifrado verificado (`docs/RESPALDO_PRODUCCION.md`) y restauración probada en entorno aislado; punto de restauración propio de Turso recomendado |

## 6. Resultados de las suites completas (todo sobre copias anonimizadas)
| Código | Base | Integración | Navegador (Chromium) | Unitarias |
|---|---|---|---|---|
| **Nuevo** (`v2-10-integracion`) | copia **migrada** 0026–0033 | **374/374** (373 en la corrida completa + la prueba de rendimiento de búsqueda, que falló por carga del equipo y pasa con su límite explícito; ver §7.6) | **132/132** (131 en la corrida completa + `security.spec.ts:61`, que falló por carga de otra sesión y pasa aislado 2/2) | **709/709**; `tsc`, ESLint (0 advertencias) y `prisma validate` correctos |
| **Actual de producción** (`586e33d`) | la **misma copia migrada** | **287/287** (23 archivos) | **81/81** | — |

Lectura: (1) con la base migrada, el código que hoy corre en producción **sigue funcionando completo** (nada se pierde en el intervalo entre migrar y desplegar); (2) con la base migrada, el código nuevo funciona completo; (3) con la base **sin migrar**, el código nuevo degrada con aviso en lo que falta (pruebas de compatibilidad por etapa de `tests/schema-compat.test.ts`, que forman parte de las 709 unitarias). Ninguna combinación pierde funcionalidad existente.

Intentos fallidos de la propia prueba (no del producto): el primer arranque del navegador con el código de producción falló dos veces porque monté su `node_modules` como enlace simbólico y Turbopack no lo admite; se sustituyó por una copia y pasó.

## 7. Riesgos y limitaciones pendientes
1. **Turso real no se ensayó con escrituras**: los ensayos usan SQLite local (`@libsql/client` en `file:`). El lote transaccional remoto es el mismo mecanismo que usan las 25 migraciones ya aplicadas, pero latencia, límites de tamaño por petición y bloqueos con tráfico real no se midieron. Mitigación: ejecutar con poco tráfico, con el respaldo y el plan de vuelta atrás a mano.
2. **La copia es pequeña (307 filas)**: valida estructura, integridad y compatibilidad, **no** rendimiento con volumen real.
3. **0028 es la única que modifica algo existente** (un disparador). Efecto: permite mover un cargo entre cuentas abiertas con registro. El código de producción actual no mueve cargos, así que no cambia su comportamiento (probado: sus 287 pruebas pasan).
4. **0032** reconstruye una tabla (`DROP`/`RENAME`). Es atómica y solo afecta a una tabla creada en la 0031, que estará vacía en producción.
5. **Orden obligatorio** 0028 → 0031 → 0032. `db-migrate.mjs` aplica por orden de nombre, así que se respeta salvo que se aplique a mano una suelta.
6. **Búsqueda global lenta con muchos registros** (código anterior a V2, sin cambios): con 5 000 menores tarda de 4 a 6,5 s con el equipo cargado. Hoy no afecta (decenas de registros); queda como mejora pendiente.
7. **Vercel**: Preview y Development sin variables (no hay base de desarrollo); no se creó ninguna.
8. Las pruebas de rendimiento y de navegador son sensibles a la carga del equipo: con otras sesiones corriendo se observaron fallos de tiempo que pasan al repetirlos aislados (registrados).
