# Respaldo verificado de la base de producción (Turso) — 18/12/2026

**Resultado: respaldo completo, consistente, íntegro y restaurable. Producción no se modificó** (solo lecturas: una transacción de lectura para el respaldo y una consulta de comparación posterior). No se aplicó ninguna migración, no se publicó ni se desplegó nada y no se contrató ningún servicio.

## 1. Revisión previa de las variables de Vercel (proyecto `peque-sas`)
Hecha con la sesión de Vercel CLI ya iniciada en esta máquina, **en solo lectura** y desde un directorio temporal ya borrado (no se modificó ninguna variable ni conexión; no se tocó ningún otro proyecto de la cuenta). Los 8 valores de Production son de tipo *Secret*: Vercel **no permite leerlos**, así que se comprobaron por comportamiento con el propio `/api/health` de producción (`Authorization: Bearer CRON_SECRET`), que ejecuta `validateEnv()` con los valores reales y devuelve solo nombres y mensajes.

| Condición | Resultado | Evidencia |
|---|---|---|
| 1. Production usa la base y las credenciales correctas | **Cumple** (por comportamiento) | `db: true` (conecta a Turso), no es un `file:` (la validación de producción lo rechazaría), `TURSO_AUTH_TOKEN` válido, **25 migraciones aplicadas de 25 esperadas** y el respaldo de esa base coincide con la copia de solo lectura hecha con `.env.prod.local`. Limitación: el valor de `TURSO_DATABASE_URL` de Vercel no es legible; que sea *la misma* base que `.env.prod.local` se infiere de que ambas están en el mismo estado (25/25) y de que el `CRON_SECRET` local es aceptado por producción. |
| 2. Preview solo con recursos de desarrollo, sin conexión con producción | **Cumple en lo esencial; hallazgo** | **Vercel no tiene NINGUNA variable en Preview ni en Development**: las 8 variables del proyecto existen solo en Production. Una vista previa no puede conectarse a producción, pero tampoco funciona (sin base ni secretos). Existen despliegues Preview antiguos (de ramas ya publicadas) que se compilaron sin esas variables. Para tener vistas previas funcionales hará falta una base Turso de desarrollo y sus variables: **decisión y alta del propietario** (no se creó nada). |
| 3. `APP_URL` de Production usa HTTPS | **Cumple** | La validación de producción exige `https://` y no devolvió error. |
| 4. Sin MOCK ni credenciales incompletas | **Cumple** | `PAYMENT_PROVIDER=NONE` (aviso informativo, solo pagos manuales); `errors: []`; no hay Mercado Pago a medias, ni S3, ni correo a medias. |
| 5. Sin mostrar secretos | **Cumple** | No se imprimió ningún valor (ni en la consola ni en este informe). |

Avisos de producción (informativos, no bloquean): sin `ANTHROPIC_API_KEY` (el chatbot deriva a una persona), sin variables de Meta, sin `RESEND_API_KEY` (invitaciones por enlace), pagos solo manuales y fotos desactivadas (sin S3/R2).
Variables presentes en Production: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `AUTH_SECRET`, `CRON_SECRET`, `APP_URL`, `PAYMENT_PROVIDER`, `BILLING_MANUAL_INSTRUCTIONS`, `NODE_ENV`. Proyecto enlazado a GitHub `nexoraopenia-maker/peque-sas` (rama de producción `main`).

## 2. El respaldo
| Dato | Valor |
|---|---|
| Fecha y hora (UTC) | 2026-12-18 14:44:37 (lectura de la instantánea en ~21 s) |
| Ubicación | `/Users/pooljosueinfantasquispe/peque-sas-backups/produccion/` (fuera del repositorio; directorio `0700`, archivos `0600`). **Desde la tarde del 18/12 solo existe CIFRADO** (ver §6): `20261218T144437Z.tar.enc` |
| Método | Una **transacción de lectura única** sobre Turso (instantánea consistente de todas las tablas) → `backup.db` (SQLite con el esquema exacto y todas las filas) y `backup.sql` (volcado de texto reproducible). Herramienta: `scripts/db-backup.mjs` |
| Contenido | **Completo**: 78 tablas (77 de la aplicación + `_app_migrations`), **342 filas**, 250 objetos de esquema (tablas, índices y disparadores de inmutabilidad), las **25 migraciones** registradas con su checksum. Incluye credenciales cifradas y hashes de contraseña **reales**; por eso no está en el repositorio ni se comparte. |
| Tamaño | `backup.db` 1 458 176 bytes · `backup.sql` 190 139 bytes · `manifest.json` 11 604 bytes |
| SHA-256 `backup.db` | `1457b31eb6f003a236bbfb642b2c52e9c984a2687fa6e30d6dbe3449a8ffe4bc` |
| SHA-256 `backup.sql` | `a1a55bdc599ffcc00f734b2f55794bcf6dc2bd72413f4c0c5e7962d7f85ee8be` |
| Huella del esquema | `9089afaa92816f75…` (en `manifest.json`, junto con filas y SHA-256 de cada tabla) |

## 3. Verificación (`scripts/db-backup-verify.mjs`, resultado en `verification.json`)
| Comprobación | Resultado |
|---|---|
| Huellas de los archivos contra el manifiesto y `SHA256SUMS` | Coinciden |
| `backup.db`: `integrity_check` y claves foráneas | `ok` y 0 rotas |
| `backup.db`: contenido de las 78 tablas | Idéntico a la instantánea (conteo y SHA-256 por tabla, **conservando el tipo** de cada valor: entero, real, texto, blob, nulo) |
| `backup.db`: esquema | Idéntico al del origen |
| **Restauración de prueba en un entorno aislado** (base local nueva a partir de `backup.sql`; nunca sobre Turso) | 78 tablas y 342 filas idénticas; esquema idéntico (incluidos los disparadores de inmutabilidad); `integrity_check=ok`; 0 claves foráneas rotas |
| Compatibilidad con la aplicación | `scripts/db-migrate.mjs` sobre la base restaurada: **25 migraciones al día con su checksum, 0 aplicadas** |
| Respaldo frente a producción en vivo | Comparado después con una lectura nueva de producción: **0 tablas con diferencias** |
| Pruebas de la propia herramienta | Con tipos difíciles (real, entero de 64 bits, blob, comillas, emoji, saltos de línea, disparador con `;`) pasa; **alterar un solo dígito del volcado hace fallar 3 comprobaciones** |

Entorno de restauración eliminado tras la prueba.

## 4. Cómo recuperar (NO ejecutado)
- **Base local o de pruebas:** `sqlite3 nueva.db < backup.sql`, o copiar `backup.db`.
- **Turso:** crear una base *nueva* y cargar `backup.sql` o `backup.db` (según la documentación de Turso, `turso db create <nombre> --from-dump backup.sql` o `--from-file backup.db`; confirmar con la CLI vigente) y apuntar `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` de Vercel Production. Crear una base nueva es un recurso adicional: requiere tu autorización. No se sobrescribe la base original.
- Complemento recomendable: crear **también** el punto de restauración propio de Turso desde su consola (no tenemos la CLI de Turso ni su token aquí), y copiar este directorio a un almacenamiento cifrado fuera de este equipo; el contenido es sensible (datos de menores y credenciales cifradas).

## 5. Limitaciones
- Es una copia **lógica** (SQL) de la base; no sustituye la recuperación a un punto en el tiempo de Turso.
- Datos reales sin anonimizar: tratarlo como confidencial (Ley 29733). Permisos `0700/0600`; no hay cifrado adicional del disco más allá del sistema del equipo.
- El valor de `TURSO_DATABASE_URL` de Vercel no se pudo leer; se infiere por comportamiento (ver 1).

## 6. Cifrado y custodia (18/12/2026, a petición del propietario)
- **Cifrado:** `20261218T144437Z.tar.enc` (1 679 392 bytes) = `tar` del respaldo + **AES-256-CBC**, PBKDF2 con 600 000 iteraciones y sal aleatoria (`openssl enc`). SHA-256 del archivo cifrado en `20261218T144437Z.tar.enc.sha256` (verificado). El contenido lleva su propio manifiesto y huellas por tabla, que detectan cualquier corrupción tras descifrar (CBC no autentica por sí solo).
- **Clave:** 33 bytes aleatorios, guardada **solo en el Llavero de macOS** (elemento `peque-sas-backup-produccion-20261218T144437Z`, cuenta = usuario del equipo). No está en ningún archivo, no se imprimió y no está junto al respaldo.
- **Comprobado antes de borrar nada:** recuperar la clave del llavero y compararla; descifrar y extraer; el contenido descifrado es **byte a byte idéntico** al original (`cmp`); `db-backup-verify.mjs` sobre lo descifrado: **respaldo verificado** (huellas, integridad, restauración aislada y `db-migrate` 25/25).
- **Copias en claro eliminadas:** el directorio original, el descifrado temporal y la copia de trabajo con datos reales. Quedan solo metadatos no sensibles en `20261218T144437Z.referencia/` (manifiesto, verificación, huellas e instrucciones `LEEME.txt`).
- **Cómo descifrar:** instrucciones en `LEEME.txt` (comando con `security find-generic-password … -w`).
- **Riesgo a cubrir por el propietario:** si el llavero se pierde, el respaldo es irrecuperable. Guarda la clave también en tu gestor de contraseñas y una copia del `.tar.enc` fuera de este equipo (nunca en el repositorio). Los datos del respaldo son reales (incluidos menores): trátalo según la Ley 29733.
