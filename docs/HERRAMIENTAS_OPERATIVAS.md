# Herramientas operativas de la intervención en producción

Cuatro herramientas de `scripts/`, probadas de forma permanente en `tests/ops-tools.test.ts` (bases de archivo temporales) y en el ensayo remoto contra un servidor libSQL. **Ninguna se ha ejecutado contra producción.** Todas se invocan con `node --env-file=<entorno> scripts/<herramienta>.mjs …` (el archivo de entorno se pasa **siempre de forma explícita**) y **ninguna imprime filas, valores ni secretos**.

| Herramienta | Escribe en la base | Para qué |
|---|---|---|
| `prod-preflight.mjs` | **No** (solo lectura) | Verificación **previa** y **posterior**: código, migraciones exactas, estado de la base, salud |
| `db-apply-guarded.mjs` | Solo con `--execute` | Aplica las 9 migraciones **una a una** con comprobaciones y criterios de parada |
| `db-rollback-check.mjs` | **No** (solo lectura) | Dice si revertir el **esquema** perdería datos |
| `db-rollback-guarded.mjs` | Solo con `--execute` | Revierte el **esquema** únicamente si no se perdería nada |
Complementarias (ya usadas): `db-backup.mjs`, `db-backup-verify.mjs`, `db-restore.mjs`, `db-compare.mjs`, `rehearse-migration.mjs`, `rehearse-matrix.mjs`, `rehearse-remote.mjs`, `turso-dev-rehearsal.sh`.

## 1. Comprobación de la **identidad de las migraciones**
Se apoya en `docs/evidencia/migraciones-esperadas.json` (el **manifiesto aprobado**), que fija para cada una de las 9 migraciones (0026–0034): nombre, SHA-256 de `migration.sql`, SHA-256 de `rollback.sql`, tablas que crea, nº de sentencias, lo que toca de lo existente y de cuál depende.
- **Cualquier cambio** en cualquiera de esos archivos hace fallar `tests/migrations-deps.test.ts` (y por tanto el manifiesto hay que regenerarlo a propósito con `UPDATE_MANIFEST=1`, lo que deja el cambio visible en el historial).
- `prod-preflight` recalcula las huellas de los 18 archivos y las compara; `db-apply-guarded` revisa **las 9 antes de aplicar ninguna** (si una difiere, no se aplica nada).
- Las **25 migraciones que ya están en producción** se identifican por el checksum que `_app_migrations` guarda en la base: `prod-preflight` exige que coincida con el del repositorio y `db-migrate.mjs` lo exige siempre.
- El **esquema** se identifica por una huella del texto de todas las tablas, índices y disparadores: `9089afaa92816f75749e6e08…` antes (la de producción real, idéntica a la que construyen las migraciones) y `baf7cec60e7a702faa69c857…` después de la 0034 (432 objetos; tras la 0033 era `d2b46d71…`). Si la base difiere, la herramienta **no continúa**.
- El **commit** debe ser el aprobado (`--expect-commit`) y el árbol de trabajo estar limpio.

## 2. `prod-preflight.mjs` — verificación previa y posterior
```
node --env-file=.env.prod.local scripts/prod-preflight.mjs --phase=pre|post --expect-commit=<sha> [--health-url=https://…] [--backup-manifest=<manifest.json>]
```
| Fase | Criterios DUROS (cualquier ✗ ⇒ código de salida 1 ⇒ NO continuar) |
|---|---|
| `pre` | commit exacto · árbol limpio · carpeta con 33 migraciones · las 9 migraciones y reversiones = manifiesto · la base tiene **exactamente** las 25 migraciones de producción con el checksum del repositorio · **ninguna** de las 9 aplicada · ninguna de las 52 tablas nuevas existe (sin conflictos) · 78 tablas · `integrity_check` ok y 0 claves foráneas rotas · huella del esquema = la de producción · con `--health-url` y `CRON_SECRET`: `/api/health` ok, base conectada, sin errores de entorno, **25/25** migraciones |
| `post` | las 9 en el manifiesto · **34** migraciones registradas, las 9 con su checksum · las 52 tablas existen (130 con `_app_migrations`) · huella del esquema = la ensayada · integridad · `/api/health` con **34** aplicadas |
Informativo (⚠, no bloquea): diferencias frente al respaldo indicado con `--backup-manifest` (actividad normal desde que se hizo). Lee la base en **una sola instantánea** (2 peticiones). Código de salida: `0` criterios cumplidos · `1` algún criterio duro incumplido o uso incorrecto.

## 3. `db-apply-guarded.mjs` — aplicación guiada
```
node --env-file=.env.prod.local scripts/db-apply-guarded.mjs [--execute] [--health-url=https://…] [--max-seconds=20]
```
Sin `--execute` es un **simulacro** (muestra el plan, las dependencias y lo que tocaría; no escribe nada).
**Antes de aplicar nada:** manifiesto de las 9 coincide · integridad de partida · `/api/health` ok. **Cada migración** va en un único lote transaccional con su fila de `_app_migrations` (todo o nada) y se salta si ya está aplicada (idempotente). **Después de cada una** comprueba: tablas previas **intactas** (filas y definición), tablas nuevas = las del manifiesto y **vacías**, `integrity_check` y claves foráneas, registro, tiempo y `/api/health`.
| Código | Parada | Estado de la base |
|---|---|---|
| `1` | Uso incorrecto, o base que **no** es de pruebas sin `CONFIRM_PRODUCTION_MIGRATION="APLICAR 0026-0034 <7 primeros del commit>"` (o sin git) | No se conectó ni se tocó nada |
| `2` | Archivo distinto del manifiesto · dependencia no cumplida (0031 sin 0028, 0032 sin 0031, 0034 sin 0028) · integridad previa mala · `/api/health` no ok al empezar | Nada aplicado en este arranque |
| `3` | **Una migración da error** | El lote se revirtió: la herramienta lo **comprueba** y declara «INTACTO»; quedan aplicadas las anteriores |
| `4` | Una comprobación posterior falla (tabla previa cambiada, tablas nuevas distintas o con filas, integridad, no registrada) | Queda lo aplicado; **no se revierte sola** |
| `5` | Una migración tarda más de `--max-seconds` | Queda lo aplicado |
| `6` | `/api/health` deja de estar ok tras una migración | Queda lo aplicado |
Retomar = corregir la causa y volver a ejecutar el mismo comando (salta las aplicadas).

## 4. `db-rollback-check.mjs` — ¿perdería datos revertir el esquema?
`node --env-file=<entorno> scripts/db-rollback-check.mjs` · solo lectura. Cuenta las filas de las tablas que borraría cada `rollback.sql` (de la última a la primera) y los registros de `AccountMove` (cargos que ya cambiaron de cuenta y no volverían a su origen). Indica **hasta qué migración se podría retroceder sin perder nada**. Salida `0` = reversión completa segura (todo vacío); `1` = habría pérdida.

## 5. `db-rollback-guarded.mjs` — reversión de esquema con protección contra pérdida de datos
```
node --env-file=<entorno> scripts/db-rollback-guarded.mjs --to=<migración> [--execute]
```
**Se NIEGA (código 1, sin tocar nada)** si: alguna tabla que se borraría tiene filas · `AccountMove` tiene registros y el plan incluye la 0028 · una migración a revertir no está aplicada (no se revierte fuera de orden) · la base no es de pruebas y falta `CONFIRM_PRODUCTION_ROLLBACK="REVERTIR hasta <migración>"`. Si es seguro, revierte de la última a `--to`, **cada `rollback.sql` en un lote con el borrado de su registro**, comprueba tras cada paso (integridad, claves foráneas, registro) y, si llega a la 0026, verifica que el esquema es **idéntico** al de producción previo (`9089afaa…`; código `4` si no). Esta herramienta **no restaura datos ni código** (ver `docs/REVERSIBILIDAD.md`).

## 6. Protecciones contra pérdida de datos (resumen)
1. Migraciones **aditivas** (solo tablas nuevas; única modificación de lo existente: un disparador, `docs/AUDITORIA_0028.md`).
2. Lote atómico por migración con su registro; fallo ⇒ nada a medias (probado en SQLite, en el servidor libSQL y con el cliente interrumpido a mitad).
3. Comprobación **de las tablas previas tras cada migración** y parada ante cualquier cambio.
4. Respaldo inmediatamente anterior, **cifrado**, verificado y con restauración probada (`docs/RESPALDO_PRODUCCION.md`, `docs/RECUPERACION_TURSO.md`).
5. Reversión de esquema **solo si no se pierde nada** y con confirmación expresa para producción; `db-restore.mjs` solo restaura en bases **vacías** y se niega si el destino es la base en uso.
6. Confirmaciones por variable de entorno **atadas al commit** (no sirven para otro código) y ninguna herramienta cambia variables de Vercel, publica ni despliega.

## 7. Qué NO hacen
No despliegan ni publican; no tocan variables de Vercel ni GitHub; no restauran datos; no crean bases en Turso; no revierten solas ante un fallo; no sustituyen la decisión humana de continuar o parar.

## 8. Cobertura de pruebas
`tests/ops-tools.test.ts` (simulacro sin escrituras · producción sin confirmación · archivo alterado ⇒ nada aplicado · fallo a mitad de la cadena ⇒ base intacta y 0026–0029 aplicadas · aplicación real e idempotente · verificación previa/posterior con base buena y con base alterada · control y reversión guiada con y sin datos, parcial y completa hasta el esquema de producción) y `tests/migrations-deps.test.ts` (manifiesto). Ensayo remoto: `scripts/rehearse-remote.mjs` y la aplicación guiada contra el servidor libSQL con 150 ms de latencia simulada: **16 s en total**.
