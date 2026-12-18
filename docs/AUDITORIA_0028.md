# Auditoría de la migración 0028 — disparadores de `AccountLine` y movimiento de cargos (18/12/2026)

**Alcance:** lo **único** que la 0028 modifica de lo que ya existe en producción: el disparador `AccountLine_immutable` (reemplazado) y el nuevo `AccountLine_move_logged`, más las tres operaciones que mueven cargos (dividir, unir, pasar a la cuenta de un menor o de un evento) y la tabla de registro `AccountMove`.
**Actualización (18/12/2026, noche): el propietario eligió la opción C; el endurecimiento es la migración `0034_account_move_hardening` (`docs/MIGRACION_0034.md`). La 0028 no se ha modificado.**
**Resultado: sin hallazgos bloqueantes.** Un hallazgo de defensa en profundidad (bajo), con corrección propuesta y validada, **no aplicada** (modificar una migración requiere tu autorización).

## 1. Qué cambió
| | Antes (0025, en producción) | Después (0028) |
|---|---|---|
| `AccountLine_immutable` | Prohíbe editar 12 columnas, **incluida `accountId`**: un cargo no cambia nunca de cuenta | Prohíbe editar 11 columnas; **`accountId` sale de la lista** (única diferencia) |
| `AccountLine_move_logged` | No existe | Al cambiar `accountId` exige: cargo no anulado · cuenta de origen **abierta** · cuenta de destino **abierta** (ambas del mismo establecimiento) · **registro previo en `AccountMove`** de ese cargo, ese origen y ese destino |
| Resto de disparadores y restricciones de `AccountLine` | `void_once`, `open_insert`, `open_void`, restricciones CHECK y claves foráneas | **Sin cambios** |
La reversión (`rollback.sql`) restaura el texto original del disparador (verificado: esquema idéntico a producción).

## 2. Controles verificados (cada uno con prueba permanente)
| Control | Mecanismo | Prueba |
|---|---|---|
| Un cargo solo cambia de cuenta con registro, entre cuentas abiertas y sin estar anulado | Disparador (en la base de datos) | `tests/migration-0028-triggers.test.ts` (60 pruebas: 29 casos por **cada una de las dos variantes** —aprobada y propuesta— más 2 de huellas; con claves foráneas activadas y desactivadas) |
| El registro debe ser de **ese** cargo, origen y destino y del **mismo** establecimiento | Disparador | ídem |
| El resto del cargo sigue inmutable (cantidad, precio, total, descripción, tipo, producto, establecimiento, autor, fecha, clave de idempotencia) aunque se cambie a la vez de cuenta | `AccountLine_immutable` | ídem (10 columnas + combinado) |
| `AccountMove` es inmutable y no admite origen = destino ni tipos inventados | Disparador + CHECK | ídem |
| Cuenta cerrada no se reabre; no entran cargos en cuenta cerrada | Disparadores previos (sin cambios) | ídem |
| Destino de **otro establecimiento** o inexistente | **Clave foránea compuesta** `(tenantId, accountId)` (Turso las impone: comprobado en el servidor libSQL, `foreign_keys=1` por defecto) | ídem |
| Atribución: cada movimiento deja **quién** (`userId`), **tipo**, origen y destino; la auditoría general registra `tab.split`/`tab.merge`/`tab.charge_to` con el autor | Código + `AccountMove` | `tests/remote.account-moves.test.ts` |
| Aislamiento entre establecimientos en las tres operaciones | Código (`tenantId` de la sesión, `loadOpenTab`) | ídem |
| Cuenta ya cobrada/cerrada no admite dividir, unir ni pasar | Código + disparador | ídem |
| **Concurrencia**: dos uniones simultáneas de la misma cuenta, dos divisiones del mismo cargo, y cobrar mientras se divide — gana una, nada se duplica ni se pierde, sin registros huérfanos ni cuentas vacías | Transacción interactiva + `updateMany … WHERE accountId = origen` con recuento (si cambió, se aborta y se revierte también el registro) | ídem (3 casos; también ejecutado por el protocolo remoto, donde las transacciones son del servidor) |
| Permiso y módulo: las 3 acciones del servidor exigen `requireModule("POS")` y `requirePermission("pos:use")`; el establecimiento sale de la sesión, no del formulario; `TEACHER` no tiene `pos:use`; el permiso por usuario puede quitarlo | Código | ídem (incluye comprobación estática del código de las acciones) |
| Control negativo: **sin** el disparador nuevo, mover sin registro se permite (la batería detecta su ausencia) | — | comprobado a mano antes de fijar las pruebas |

## 3. Hallazgos
| # | Hallazgo | Gravedad | Estado |
|---|---|---|---|
| H1 | **El disparador aprobado usa `(SELECT status …) <> 'OPEN'` y, si la cuenta de destino no existe en ese establecimiento, la subconsulta devuelve NULL**; en SQL «NULL <> 'OPEN'» no es verdadero, así que el disparador **no frena** ese movimiento. Solo si alguien **desactiva** las claves foráneas con `PRAGMA foreign_keys = OFF` (por defecto están **activadas**: en Turso, en el servidor libSQL y también en el modo `file:` local) un cargo podría pasar a una cuenta de otro establecimiento (o inexistente) teniendo el registro. En **Turso las claves foráneas se imponen** y la clave compuesta lo impide, por lo que **no es explotable en producción**. | Bajo (defensa en profundidad) | **Propuesta corregida (no aplicada):** exigir cada cuenta con `NOT EXISTS (… id = cuenta AND tenantId = el del cargo AND status = 'OPEN')`, sin lógica de tres valores. Bloquea destino de otro establecimiento, destino inexistente y origen ajeno **sin depender de las claves foráneas**, y no cambia nada de lo permitido. Detalle, huellas y diferencias en §6. La migración 0028 **no se ha modificado**. |
| H2 | `AccountMove` no tiene claves foráneas hacia `AccountLine`/`Account`: quien pudiera escribir SQL podría fabricar un registro. | Informativo | Inherente: requiere credenciales de la base (secretos de Vercel/Turso). El registro lo escribe la aplicación en la misma transacción que el movimiento. |
| H3 | La auditoría general (`audit()`) se escribe **después** de confirmar la transacción: si fallara en ese instante, el movimiento queda sin entrada en `AuditLog`. | Informativo | El registro inmutable `AccountMove` (con autor) se escribe **dentro** de la misma transacción y es la fuente de verdad; ningún movimiento queda sin él. |
| H4 | Las funciones de servicio (`splitTab`, `mergeTabs`, `chargeTabTo`) no comprueban permisos por sí mismas; lo hacen las acciones del servidor que las llaman (patrón de todo el proyecto). | Informativo | Prueba estática: las tres acciones exigen módulo y permiso, y nada más las invoca. |

## 4. Decisión que te toca (no bloquea la actualización)
- **A)** Dejarlo como está (protegido por la clave foránea en Turso). Riesgo residual bajo.
- **B)** Enmendar la 0028 **antes de su primera aplicación**: cambia su huella, obliga a regenerar el manifiesto aprobado (`UPDATE_MANIFEST=1`) y repetir los ensayos.
- **C)** Una migración nueva **0034** con el reemplazo: la 0028 queda intacta.
Mi recomendación: **A** para esta actualización (menor superficie de cambio, ya ensayada), y **C** en la siguiente.

## 5. Concurrencia con Turso real
Las pruebas de concurrencia corren sobre SQLite local y sobre el servidor libSQL (protocolo remoto). El servidor serializa las escrituras; el código no depende de bloqueos de fila. No se ha probado con la red real de Turso (ver `docs/PRUEBA_TURSO_NO_PRODUCTIVO.md`).

## 6. Propuesta corregida — huellas y diferencias (la migración aprobada NO se modifica)
**Archivo:** `docs/propuestas/0028_endurecimiento_AccountLine_move_logged.sql` (fuera de `prisma/migrations`: no se aplica ni la ve ninguna herramienta). **Evidencia:** `docs/evidencia/propuesta-0028.json` (huellas, textos de ambos disparadores y diferencias); la verifica `tests/migration-0028-triggers.test.ts`.
| Elemento | SHA-256 |
|---|---|
| `prisma/migrations/0028_pos_caja/migration.sql` (**sin cambios**, también en el manifiesto aprobado) | `74b5892b0736afcc259f26e44f0d8b547ca7cd79f9501f1bbeade2f173d3d054` |
| Disparador `AccountLine_move_logged` **aprobado** (texto en `sqlite_master` tras aplicar la 0028) | `4409a1605991d6cd7932af3772e5f6490aaaff6c5890f80f4acabe8894b7ca94` |
| Disparador `AccountLine_move_logged` **propuesto** (tras aplicar la propuesta) | `b49fe73d90ed1b0c51224f8aa26396c909e9f7212e5cb82b5b11333b34519945` |
| Archivo de la propuesta | `e5124eb0033cc2233cb4a3bd1b8eac0b1fac5e148338dcbd9eba5028111ad67f` |
**Diferencias (exactamente dos, repetidas en origen y destino; todo lo demás es idéntico, comprobado por prueba):**
| Comprobación | Aprobada | Propuesta |
|---|---|---|
| Cuenta de **origen** abierta | `(SELECT "status" FROM "Account" WHERE "id" = OLD."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN'` | `NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = OLD."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN')` |
| Cuenta de **destino** abierta **del mismo establecimiento** | `(SELECT "status" FROM "Account" WHERE "id" = NEW."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN'` | `NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = NEW."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN')` |
| Sin cambios | `NEW."accountId" <> OLD."accountId"` · `OLD."voidedAt" IS NOT NULL` · `NOT EXISTS (… AccountMove …)` · mensaje de error · `BEFORE UPDATE OF "accountId"` | idéntico |
**Por qué la propuesta es estricta y no solo «parche de NULL»:** la forma `NOT EXISTS (… AND status = 'OPEN')` rechaza el movimiento si la cuenta **no existe en el establecimiento del cargo** o **no está abierta**; no hay ninguna rama en la que un NULL pueda convertir un rechazo en un permiso.
**Pruebas (misma batería sobre las dos variantes):**
| Caso (con claves foráneas **desactivadas**) | Aprobada | Propuesta |
|---|---|---|
| Destino de **otro establecimiento** con registro previo | permitido (límite conocido; en Turso lo frena la clave foránea) | **bloqueado** |
| Destino **inexistente** con registro previo | permitido (idem) | **bloqueado** |
| Cargo del establecimiento A colgado de una cuenta de B (origen ajeno) | permitido (idem) | **bloqueado** |
| Movimiento válido (abiertas, mismo establecimiento, con registro) | permitido | **permitido** |
| Sin registro · cuenta cerrada · cargo anulado | bloqueado | bloqueado |
Con claves foráneas **activadas** (Turso) los 29 casos de la batería dan el mismo resultado en ambas variantes. **A nivel de aplicación** (`tests/hardened-0028-app.test.ts`): se construye una base temporal con las 33 migraciones **más la propuesta** y se ejecuta sobre ella la suite de movimiento de cargos completa (dividir, unir, pasar a menor/evento, concurrencia, permisos, aislamiento): los **9** casos pasan, incluido uno específico de la variante endurecida. (Prisma no conserva `PRAGMA foreign_keys = OFF` entre sentencias, por eso el caso «sin claves foráneas» se prueba en SQL crudo.)
**Nota adicional (preexistente, fuera de la 0028):** los disparadores de la 0025 `AccountLine_open_insert` y `AccountLine_open_void`, ya en producción, usan la misma forma `(SELECT status …) <> 'OPEN'`; con claves foráneas desactivadas admitirían un cargo en una cuenta inexistente. Mismo remedio y misma protección en Turso; no se toca.
**Decisión (A/B/C de §4):** sin cambios; con esta propuesta corregida, **B/C quedan listas** si decides endurecer.

**Corrección (18/12/2026, tarde):** en un informe previo se dijo que el modo `file:` local trae las claves foráneas desactivadas por defecto y que el servidor libSQL las impone «a diferencia» de él. Es **falso**: comprobado, `foreign_keys = 1` por defecto también en `file:`. Consecuencia: el hueco H1 solo es alcanzable si alguien desactiva las claves foráneas a propósito (`PRAGMA foreign_keys = OFF`), no «por defecto» en ningún entorno. Ningún resultado de prueba cambia (los dos modos se probaron siempre de forma **explícita**); solo cambia la valoración de la probabilidad: aún más baja.
