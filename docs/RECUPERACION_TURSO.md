# Recuperación de la base de producción (Turso) — procedimiento y evidencia (18/12/2026)

**Estado:** el respaldo lógico cifrado está **verificado y restaurado** en un entorno aislado. El **punto de restauración propio de Turso NO se pudo crear ni probar** desde este equipo: no hay CLI de Turso ni token (ver §5). El procedimiento está investigado en la documentación oficial y listo para ejecutarlo contigo.

## 1. Capas de recuperación (de la más a la menos reciente)
| Capa | Qué da | Estado |
|---|---|---|
| **A. Despliegue anterior de Vercel** | Vuelve el **código** al instante (el esquema se queda; el código `586e33d` funciona sobre la base migrada) | Probado (287+81 pruebas del código de producción sobre la base migrada) |
| **B. Copia/punto de restauración propio de Turso (PITR)** | Una **base nueva** con los datos de cualquier instante dentro de la ventana de tu plan | Documentado, **sin probar** (necesita CLI/login del propietario) |
| **C. Respaldo lógico cifrado (`.tar.enc`)** | Una **base nueva** con el estado de las 14:44 UTC del 18/12/2026 | **Verificado y restaurado** (§3) |

La recuperación **nunca sobrescribe** la base original: se crea una base nueva, se verifica y se apunta la aplicación a ella (§4). Es la única forma de no perder la original si algo falla.

## 2. Punto de restauración propio de Turso (según la documentación oficial)
Fuentes leídas: [Point-in-Time Recovery](https://docs.turso.tech/features/point-in-time-recovery), [`turso db create`](https://docs.turso.tech/cli/db/create) y la [página de precios](https://turso.tech/pricing.md).
- **Comando:** `turso db create <nombre-nuevo> --from-db <base-de-produccion> --timestamp <RFC3339>` (p. ej. `2026-12-19T09:00:00-05:00`). **Crea una base NUEVA**; no se puede restaurar sobre una existente; hay que cambiar después la cadena de conexión de la aplicación y borrar a mano la base que ya no se use.
- **Ventana (según el plan):** Free **24 h** · Developer **10 días** · Scaler **30 días** · Pro **90 días**. *No sabemos tu plan* (no se puede leer desde aquí): confírmalo en el panel de Turso. Con el plan gratuito, el punto debe estar dentro de las últimas 24 h.
- **Coste/cuota:** cada restauración **usa una de las bases del plan** y consume almacenamiento (Free: 100 bases y 5 GB; la página indica «sin tarjeta» para empezar). No dice que cobre aparte, pero **crear una base es crear un recurso**: por eso no lo hice sin tu autorización.
- **Alternativas para cargar el respaldo lógico:** `turso db create <nombre> --from-dump backup.sql` o `--from-file backup.db` (límite de 2 GB para archivo), o `turso db shell <nombre> < backup.sql`. Nuestro `scripts/db-restore.mjs` hace lo mismo por el protocolo de la aplicación y **se niega a restaurar sobre una base con tablas**.

### Punto de restauración «inmediatamente anterior a la intervención» (recomendado)
Con PITR el punto es un instante, no hay que «crearlo»; pero para tener una **copia fija y comprobada** justo antes de migrar:
1. (Propietario) Instala la CLI e inicia sesión: `brew install tursodatabase/tap/turso` y `turso auth login` (abre el navegador; no se pasa ninguna credencial por chat).
2. `turso db list` y `turso org list` para ver el nombre de la base y el plan.
3. **Justo antes de migrar:** `turso db create peques-pre-migracion-AAAAMMDD --from-db <base-de-produccion>` (sin `--timestamp` = ahora).
4. Verificación sin mostrar datos (los tokens se leen de variables de entorno, nunca como argumento):
   ```bash
   export TOK_PROD="$(turso db tokens create <base-de-produccion>)"   # o desde tu gestor
   export TOK_COPIA="$(turso db tokens create peques-pre-migracion-AAAAMMDD)"
   node scripts/db-compare.mjs --a="$(turso db show <base-de-produccion> --url)" --a-token-env=TOK_PROD \
                               --b="$(turso db show peques-pre-migracion-AAAAMMDD --url)" --b-token-env=TOK_COPIA
   ```
   Debe terminar con `✓` en esquema, migraciones y las 78 tablas (código de salida 0). *(Si hubo actividad entre ambas lecturas, `LoginAttempt`/`AuditLog`/`ImpersonationEvent` pueden diferir: repetir.)*
5. Ese mismo `db-compare.mjs` es el que usé para demostrar la restauración del respaldo (§3): **la herramienta de verificación está probada; falta ejecutarla contra Turso**.

## 3. Evidencia: el respaldo cifrado se restaura (hecho hoy)
| Paso | Resultado |
|---|---|
| Descifrar `20261218T144437Z.tar.enc` con la clave del Llavero | 1 s; contenido idéntico al original (`cmp`) |
| Verificación completa (`db-backup-verify.mjs`) | huellas de archivos, `integrity_check=ok`, 0 claves foráneas rotas, 78 tablas y 342 filas idénticas al manifiesto, esquema idéntico, restauración desde `backup.sql` en base nueva, `db-migrate` 25/25 al día |
| **Restauración en un servidor libSQL nuevo por el protocolo remoto** (`db-restore.mjs`, mismo protocolo que la aplicación) | **1,4 s**; 78 tablas; `integrity_check=ok`; 0 claves foráneas rotas |
| Comparación **base restaurada ⟷ respaldo** (`db-compare.mjs`, instantánea de cada una) | esquema idéntico · migraciones y checksums idénticos · **78 tablas idénticas (huella SHA-256 por tabla)** |
| Continuidad | la base restaurada acepta escrituras y lecturas; impone claves foráneas |
| Limpieza | contenedor y copias descifradas destruidos; ningún dato personal se imprimió |
Equivalente con datos **anonimizados** para probar la aplicación entera: se restauró un volcado anonimizado en el servidor libSQL y sobre esa base se ejecutaron las suites de integración y navegador por el protocolo remoto (ver `docs/PRUEBA_TURSO_NO_PRODUCTIVO.md`). **No se ejecutó la aplicación sobre los datos reales del respaldo** (condición de no usar datos de menores en pruebas).
Tiempo de recuperación medido (local): descifrar + restaurar + verificar < 10 s con la base actual (342 filas). Con Turso real sumar la creación de la base y la actualización de variables en Vercel (§4).

## 4. Recuperar de verdad (si hiciera falta)
1. **Decidir el origen:** PITR (si el punto está en la ventana) o respaldo cifrado.
2. Crear la **base nueva** (§2) o `turso db create <nueva> --from-dump <backup.sql descifrado>`.
3. Verificar con `scripts/db-compare.mjs` contra el manifiesto/copia y con `prod-preflight.mjs --phase=pre` (que comprueba migraciones, huella del esquema, integridad).
4. (Propietario) Cambiar `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` de **Production** en Vercel y **volver a desplegar** (las variables solo se leen al desplegar). No se hizo ni se hará sin tu autorización.
5. Comprobar `/api/health` y las pantallas principales. Conservar la base original sin borrar hasta confirmar.
Lo que se pierde: los datos posteriores al punto elegido. Por eso la migración se hace **antes** de que el código nuevo escriba datos y con la copia inmediatamente anterior.

## 4b. Simulacro automatizado con la CLI oficial (preparado el 18/12/2026, noche)
`scripts/turso-cloud-drill.sh <base-de-produccion> plan` (plan real y ventana) · `pitr` (punto de restauración: copia a un instante, validada con la verificación previa y comparada con producción; se conserva) · `respaldo` (restaura NUESTRO respaldo cifrado en una base nueva con `--from-dump`, lo compara con el original y la destruye). Todo con la sesión local de la CLI; tokens de solo lectura de 1 día; nada se imprime. Probado en modo simulacro; **pendiente de ejecutar** (necesita tu sesión).

## 5. Qué necesito de ti (sin credenciales por chat)
Una de estas dos vías, a tu elección:
- **Tú ejecutas** los comandos del §2 (instalas la CLI e inicias sesión) y me pasas solo el resultado; o
- **Me das acceso controlado:** instala la CLI e inicia sesión **tú** en esta máquina (`turso auth login`) y yo ejecuto los comandos de solo creación de una copia y `db-compare.mjs`; o, alternativamente, guarda una base Turso **de desarrollo** (gratuita) en un archivo local `chmod 600` (p. ej. `~/peque-sas-secrets/turso-dev.env` con `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN`) y dime su ruta: lo leo con `--env-file` sin que el valor pase por el chat.
Confírmame también **tu plan de Turso** (ventana de recuperación).
