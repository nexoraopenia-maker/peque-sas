# Migración 0034 — endurecimiento del disparador `AccountLine_move_logged` (opción C)

**Decisión del propietario (18/12/2026):** opción C — migración nueva; **la 0028 queda intacta** con su huella aprobada. **No aplicada en producción.**
**Commit:** `9b0c64f` (rama `v2-10-integracion`, separado del resto). Punto de restauración previo: etiqueta `restore/v2-10-pre-0034`.

## 1. Qué hace
Reemplaza el disparador que creó la 0028 por una versión que exige cada cuenta con `NOT EXISTS (… id = cuenta AND tenantId = el del cargo AND status = 'OPEN')`. Un cargo no puede pasar a una cuenta que **no exista en su establecimiento** (de otro establecimiento o inexistente) **ni estando desactivadas las claves foráneas**. Cambian **solo** las comprobaciones de cuenta de origen y de destino; el resto (cambio real de cuenta, cargo anulado, registro previo en `AccountMove`, mensaje) es idéntico. No toca datos ni tablas.

## 2. Huellas (SHA-256)
| Elemento | Huella |
|---|---|
| `prisma/migrations/0028_pos_caja/migration.sql` (**sin cambios**) | `74b5892b0736afcc259f26e44f0d8b547ca7cd79f9501f1bbeade2f173d3d054` |
| `0034_account_move_hardening/migration.sql` | `649bbbadb255a7b8164a0ff078a1301f451c8932067d5ac5d841877d42469a47` |
| `0034_account_move_hardening/rollback.sql` | `2856cdbc943a4f6b0427a52fbf23c525e066a80f5bf84ed49005fbfdc862505f` |
| Disparador tras la 0028 (texto en `sqlite_master`) | `4409a1605991d6cd7932af3772e5f6490aaaff6c5890f80f4acabe8894b7ca94` |
| Disparador tras la 0034 | `b49fe73d90ed1b0c51224f8aa26396c909e9f7212e5cb82b5b11333b34519945` (el mismo de la propuesta revisada) |
| Esquema completo tras la 0033 | `d2b46d71be4fb0b88b6db227…` (432 objetos) |
| Esquema completo tras la 0034 | `baf7cec60e7a702faa69c857…` (432 objetos: se reemplaza un disparador) |
| Esquema tras **revertir** la 0034 | `d2b46d71be4fb0b88b6db227…` (idéntico al de la 0033: el disparador de la 0028 vuelve byte a byte) |
Las huellas del disparador y de los archivos de la 0034 las comprueba `tests/migration-0028-triggers.test.ts` contra `docs/evidencia/propuesta-0028.json`.

## 3. Diferencias (exactamente dos)
| Comprobación | 0028 (aprobada) | 0034 |
|---|---|---|
| Cuenta de origen abierta | `(SELECT "status" FROM "Account" WHERE "id" = OLD."accountId" AND "tenantId" = OLD."tenantId") <> 'OPEN'` | `NOT EXISTS (SELECT 1 FROM "Account" a WHERE a."id" = OLD."accountId" AND a."tenantId" = OLD."tenantId" AND a."status" = 'OPEN')` |
| Cuenta de destino abierta del mismo establecimiento | ídem con `NEW."accountId"` | ídem con `NEW."accountId"` |

## 4. Manifiesto y herramientas
- `docs/evidencia/migraciones-esperadas.json` regenerado: **9 migraciones**; las 8 anteriores conservan sus huellas (la 0028, `74b5892b…`); la 0034 figura con su dependencia de la 0028 y con lo que toca (el disparador de `AccountLine`).
- `lib/db/expected-migrations.ts`: 34 migraciones. El código no depende de la 0034 (sin ella, `/api/health` la muestra como pendiente y todo funciona con el disparador de la 0028).
- Herramientas actualizadas para derivar el total del manifiesto: `prod-preflight` (34 registradas; huella final `baf7cec6…`), `db-apply-guarded` (confirmación `APLICAR 0026-0034 <commit>`; aplica 9 en orden, la 0034 después de la 0028), `db-rollback-guarded` (revierte desde la 0034).

## 5. Pruebas
| Prueba | Qué demuestra |
|---|---|
| `tests/migration-0028-triggers.test.ts` (60) | La misma batería de 29 casos sobre la **0028** y sobre **0028 + 0034**, con claves foráneas activadas y desactivadas: con la 0034, destino de otro establecimiento, inexistente y origen ajeno **bloqueados sin claves foráneas**; todo lo demás igual. Huellas de archivos y disparadores; la reversión de la 0034 restaura el disparador de la 0028 byte a byte |
| `tests/hardened-0028-app.test.ts` | Base temporal con las **34** migraciones + suite de aplicación de movimiento de cargos completa (dividir, unir, pasar a menor/evento, concurrencia, permisos, aislamiento) y el caso de otro establecimiento: **9/9** |
| `tests/schema-compat.test.ts` | Etapa nueva: con 0033 pero sin 0034 todo funciona; al aplicarla queda al día (34/34) y solo cambia ese disparador, sin tablas nuevas ni borradas |
| `tests/migrations-deps.test.ts` | Manifiesto exacto; la 0034 depende de la 0028; lo que toca de lo existente está en la lista cerrada |
| `tests/ops-tools.test.ts` | Simulacro con 9 · aplicación real e idempotente · verificación posterior con 34 · reversión guiada completa hasta el esquema de producción |
| Ensayos acumulado, por migración y remoto | Los scripts toman la última migración de la carpeta: incluyen la 0034 automáticamente (resultados en el informe final) |

## 6. Reversión
`rollback.sql`: `DROP TRIGGER` + `CREATE TRIGGER` con el texto exacto de la 0028 + borrado de su fila de `_app_migrations`. No toca datos: es **siempre segura** (no hay tablas que vaciar). Aplicar o revertir la 0034 no afecta a los cargos ya movidos.
