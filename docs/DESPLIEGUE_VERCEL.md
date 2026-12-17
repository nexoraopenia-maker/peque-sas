# Despliegue en Vercel — PequesSaaS (producción)

> Estado: la aplicación compila y pasa todas las pruebas automatizadas (ver `docs/PROGRESO.md`). Lo que **no** se puede comprobar sin credenciales reales y por eso está marcado como *pendiente de verificación en producción*: emisión real con Nubefact, cobros reales con Mercado Pago, WhatsApp de Meta con un número real, y el chatbot con la clave de Anthropic.

## 0. Plan de Vercel (decisión que debes tomar)
- **Vercel Hobby es solo para uso no comercial** (sus términos); un SaaS B2B que cobra suscripciones requiere **Pro**.
- **Hobby** solo admite crons **una vez al día**. `vercel.json` ya está en modo seguro para Hobby (todos los crons diarios) para que el despliegue nunca falle.
- **Pro**: copia `vercel.pro.json` sobre `vercel.json` (`cp vercel.pro.json vercel.json`). La única diferencia: el reintento de comprobantes SUNAT corre cada 15 minutos en vez de una vez al día.
- Crons configurados (UTC; Lima = UTC−5): `billing` 13:00 (08:00 Lima), `reservation-reminders` 14:00, `marketing` 15:00, `sunat` 16:00 (o cada 15 min en Pro). Todos exigen `Authorization: Bearer $CRON_SECRET` (Vercel lo envía solo) y son idempotentes.
- Las funciones se despliegan en `iad1` (Virginia), la misma región que la base Turso `aws-us-east-1`: menor latencia a la base. Si creas la base de producción en otra región, cambia `regions` en `vercel.json`.

## 1. Base de datos de producción (Turso)
1. Crea una base **nueva para producción** (no reutilices la de desarrollo) y un token propio:
   `turso db create peque-sas-prod --location aws-us-east-1` · `turso db tokens create peque-sas-prod`.
2. Aplica las migraciones a producción (revisa antes el SQL; son aditivas, no destructivas):
   `TURSO_DATABASE_URL=… TURSO_AUTH_TOKEN=… node scripts/db-migrate.mjs --status` y luego sin `--status`.
   El script es transaccional por migración, registra checksums y se niega a continuar si una migración ya aplicada fue modificada.
3. Respaldo: activa los puntos de restauración de Turso (point-in-time) y anota cómo restaurar (`turso db create … --from-db … --timestamp …`) antes de abrir a clientes. No ejecutes migraciones destructivas sin respaldo.

## 2. Variables de entorno
Define cada variable en Vercel → Settings → Environment Variables, **por entorno** (Production / Preview / Development). Referencia completa y comentada: `.env.example`. Tipadas y validadas en `lib/env.ts`.

| Variable | Obligatoria | Para qué |
|---|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Sí | Base de datos (producción ≠ desarrollo) |
| `AUTH_SECRET` | Sí (≥ 32) | Sesiones y cifrado de credenciales por establecimiento. **Si se rota hay que volver a guardar credenciales de WhatsApp/SUNAT y se cierran todas las sesiones** |
| `APP_URL` | Sí (https) | Webhooks, retorno de pagos |
| `CRON_SECRET` | Sí (≥ 16) | Protege `/api/cron/*` y el detalle de `/api/health` |
| `ANTHROPIC_API_KEY` | Para el chatbot | Sin ella el bot deriva a una persona. `ANTHROPIC_MODEL`/`ANTHROPIC_EFFORT` opcionales |
| `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_API_VERSION` | Para WhatsApp compartido | Ver `docs/WHATSAPP_META_SETUP.md`. `META_GRAPH_BASE_URL` solo para pruebas |
| `PAYMENT_PROVIDER` | Sí | `NONE` (solo pagos manuales), `MERCADOPAGO` en producción. **`MOCK` está prohibido en producción** |
| `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` | Con `MERCADOPAGO` | Cobro en línea y verificación de la firma de avisos |
| `BILLING_MANUAL_INSTRUCTIONS` | Recomendada | A qué Yape/Plin/cuenta deben pagar los propietarios |
| `RESEND_API_KEY`, `EMAIL_FROM` | Opcionales (juntas) | Correo de invitaciones de activación (Resend). Sin ellas la invitación se comparte como enlace copiable / WhatsApp. `EMAIL_FROM` debe ser de un dominio verificado en Resend |

Verificación **sin mostrar valores**: `npm run env:check` (usa `.env.local`) o, para producción, `NODE_ENV=production node --env-file=<archivo> scripts/env-check.ts`. En producción además valida: base no local, `APP_URL` https, sin `MOCK`, secretos de Mercado Pago presentes. Al arrancar, `instrumentation.ts` registra en los logs los errores de configuración (nunca valores).

## 2b. Rotación de secretos (qué rotar y cómo)
Rota estos valores si alguna vez se mostraron en un chat, captura, log o repositorio. Orden recomendado y efecto de cada uno:

| Secreto | Cómo rotarlo | Efecto |
|---|---|---|
| `TURSO_AUTH_TOKEN` | `turso db tokens create <base>` → actualizar Vercel y `.env.local` → `turso db tokens invalidate <base>` (revoca los anteriores) | Ninguno para los usuarios; hasta actualizar Vercel la app no conecta |
| `AUTH_SECRET` | Generar uno nuevo (`openssl rand -base64 48`) y actualizar Vercel y `.env.local` | Cierra **todas** las sesiones. **Las credenciales de WhatsApp y SUNAT guardadas por establecimiento (cifradas con este valor) dejan de poder leerse: hay que volver a guardarlas.** Los códigos del portal de padres vigentes también dejan de servir |
| `CRON_SECRET` | Nuevo valor (`openssl rand -hex 32`) en Vercel (los crons de Vercel lo usan solos) | Ninguno |
| Contraseña temporal del SuperAdmin | Cambiarla en el primer ingreso (el sistema lo exige) | — |
| `RESEND_API_KEY`, `MERCADOPAGO_*`, `META_*`, `ANTHROPIC_API_KEY` | En el panel de cada proveedor | Rotar si alguna vez se compartieron |

## 2c. Desarrollo y producción separados (estado y cómo pasar a Turso de desarrollo)
**Desarrollo y producción usan bases y secretos distintos** (`claude.md` §4). Estado actual:
- `.env.local` → base **local** `file:./.dev/dev.db` (clon de producción sin credenciales), con `AUTH_SECRET` y `CRON_SECRET` propios. Las credenciales cifradas de producción no se copiaron (y con otro `AUTH_SECRET` serían ilegibles).
- Los valores anteriores (producción) quedaron en `.env.prod.local` (ignorado por git). Úsalo **solo** de forma explícita, p. ej. `node --env-file=.env.prod.local scripts/db-migrate.mjs --status`. Tras rotar los secretos (§2b), actualiza ese archivo o bórralo y deja los valores solo en Vercel.
- Las pruebas remotas y de navegador se niegan a correr contra una base que no sea local o de desarrollo/pruebas (`tests/support/guard-db.ts`).
- **Migraciones nuevas**: aplícalas primero en desarrollo (`npm run db:migrate`) y luego en producción con `.env.prod.local`, **antes** de desplegar el código que las usa.

**Pasar a una base Turso de desarrollo** (opcional; requiere tu cuenta de Turso, no se puede hacer sin tus credenciales):
1. `turso db create peque-sas-dev --from-db <nombre-de-la-base-de-produccion> --location aws-us-east-1` (el nombre debe contener `dev`).
2. `turso db tokens create peque-sas-dev` y en `.env.local`: `TURSO_DATABASE_URL="libsql://peque-sas-dev-….turso.io"`, `TURSO_AUTH_TOKEN="…"`.
   Mantén el `AUTH_SECRET` propio de desarrollo: las credenciales cifradas que `--from-db` copie quedarán ilegibles, que es lo deseado.
3. Vercel → variables del entorno **Preview** y **Development**: apúntalas a la base de desarrollo (no a la de producción) para que las vistas previas de las ramas no escriban datos reales.

## Migraciones pendientes en producción (Fases 2b a 6c)
Antes de desplegar el código de la rama, aplica **0018** (ampliaciones de tiempo), **0019** (módulos por cliente) y **0020** (sesiones de soporte) a cada base: `node --env-file=<archivo-de-esa-base> scripts/db-migrate.mjs --status` y luego sin `--status`. La 0019 es aditiva e idempotente: conserva lo que cada cliente usa hoy (ver `docs/AUDITORIA.md` §12). Sin ella, los clientes existentes quedarían sin los módulos nuevos y recibirían 403 en reservas, inventario, gastos, marketing, portal y trabajadores.

**Si el código se despliega antes de migrar** (lo que ocurrió con el commit 87eaf32: la producción estaba en la 0017 y el inicio de sesión del SuperAdmin falló con el error de pantalla «digest 53660808» por consultar la tabla `Impersonation`, que no existía), la aplicación ya **no se rompe**: lee las tablas nuevas solo si existen (`lib/db/schema.ts`), los clientes actuales conservan lo que usaban (modo de compatibilidad de módulos) y el panel del SuperAdmin muestra un aviso amarillo con las migraciones pendientes (`/api/health` con `CRON_SECRET` también las lista en `schema`). Las funciones nuevas (ampliar tiempo, sesiones de soporte) quedan desactivadas con un mensaje claro hasta migrar, y se activan solas en menos de 30 s tras aplicar las migraciones, sin redeploy. Es una red de seguridad, no un sustituto: aplica las migraciones. Si añades una migración, actualiza `lib/db/expected-migrations.ts` (una prueba lo exige).

**Fase 5 — migración 0021 (`0021_automations`, aditiva: dos tablas nuevas).** Hasta aplicarla, las automatizaciones no hacen nada y la aplicación no falla (ver `docs/AUTOMATIZACIONES.md`); el panel del SuperAdmin mostrará la 0021 como pendiente. Aplicarla igual que las anteriores.

**Fase 6a — migración 0022 (`0022_pickup_incidents`, aditiva: 4 tablas nuevas y reconstrucción de `AutomationRule` copiando sus filas).** Hasta aplicarla, la salida de menores sigue funcionando (con verificación del documento) y las funciones nuevas explican qué falta (ver `docs/RETIRO_INCIDENTES.md`). Respaldo recomendado antes de aplicarla (reconstruye una tabla): `node --env-file=.env.prod.local scripts/db-clone.mjs <URL_DESTINO>`.

**Fase 6b — migración 0023 (`0023_events`, aditiva: 6 tablas nuevas, ninguna columna nueva).** Hasta aplicarla, las reservas funcionan con su total manual y el catálogo, las líneas, las devoluciones, el personal y los kits explican qué falta (ver `docs/EVENTOS_SHOWS.md`). Ensayarla antes sobre una copia de producción (`scripts/db-clone.mjs`).

**Fase 6c — migración 0024 (`0024_import_batches`, aditiva: 2 tablas nuevas, ninguna columna nueva).** Hasta aplicarla, la importación de familias explica qué falta y todo lo demás funciona (ver `docs/CIERRE_6C.md`). La PWA añade `public/sw.js` (sin caché de datos) y los íconos de `public/icons/`.

**Cron jobs y plan Hobby.** `vercel.json` tiene 6 cron diarios (cobro SaaS, recordatorios de reservas, marketing, SUNAT y las dos franjas de automatizaciones: `/api/cron/automations/morning` 12:00 UTC y `/evening` 22:00 UTC). Hobby solo admite una ejecución diaria por cron (precisión ±59 min). La alerta «faltan 5 minutos» (`/api/cron/time-alerts`) NO está en `vercel.json`; está en `vercel.pro.json` (cada 5 min) y se puede invocar a mano o desde un programador externo con `Authorization: Bearer <CRON_SECRET>`. Al pasar a Pro: `cp vercel.pro.json vercel.json`.

## Avisos conocidos de `npm audit` (no corregidos a propósito)
`npm audit --omit=dev` muestra 3 vulnerabilidades altas en `effect` (ReDoS en `Schema.TemplateLiteral`), llegadas por `prisma` → `@prisma/config` (herramienta de línea de comandos, no parte de las peticiones de la app). La corrección automática baja Prisma a la versión 6, un cambio incompatible con este proyecto (Prisma 7), así que **se deja documentada y sin tocar** hasta que Prisma publique una versión corregida. Revisar con `npm audit` en cada fase.

## 3. Despliegue
1. Repositorio: `.gitignore` ya excluye `.env*` (salvo `.env.example`), `.vercel` y `lib/generated`. Verifica con `git status` que no hay secretos antes de subir.
2. Importa el repositorio en Vercel (Framework: Next.js; el comando de build ya ejecuta `prisma generate && next build`; Node 22 o 24).
3. Configura las variables (sección 2) y despliega. Asigna tu dominio y verifica que `APP_URL` coincide.
4. Si usas Pro: `cp vercel.pro.json vercel.json` antes del despliegue.

## 4. Puesta en marcha (una sola vez)
1. **Crear el SuperAdmin de producción** (única vía; la contraseña se muestra una sola vez y debes cambiarla al ingresar):
   `TURSO_DATABASE_URL=… TURSO_AUTH_TOKEN=… node scripts/create-superadmin.mjs tu-correo@empresa.com "Tu Nombre"`.
2. Entra a `/superadmin/dashboard`, crea los **planes** (precio, límites, módulos) y asigna plan a cada establecimiento. Los planes de pago generan suscripción con 7 días de prueba y luego cobro automático.
3. **Pagos**: con `MERCADOPAGO`, en el panel de Mercado Pago configura la notificación (webhook) a `https://TU-DOMINIO/api/webhooks/payments/mercadopago` con el evento *Pagos* y copia su clave secreta a `MERCADOPAGO_WEBHOOK_SECRET`. Sin pasarela, los propietarios reportan Yape/Plin/transferencia y tú confirmas en el detalle del establecimiento.
4. **WhatsApp**: sigue `docs/WHATSAPP_META_SETUP.md`; el webhook es `https://TU-DOMINIO/api/webhooks/whatsapp`.
5. **SUNAT**: cada propietario configura su PSE en `/settings/sunat`. Antes de emitir con clientes reales, verifica Nubefact con una cuenta demo (ver `docs/SUNAT_FACTURACION.md`).

## 5. Verificación posterior al despliegue (humo)
- `GET /api/health` → `{"status":"ok"}`. Con `Authorization: Bearer <CRON_SECRET>` devuelve además el resultado de la validación de entorno (sin valores) y la versión de Node.
- Un cron manual: `curl -H "Authorization: Bearer $CRON_SECRET" https://TU-DOMINIO/api/cron/billing` → JSON con `checked`; sin el encabezado → 401.
- Inicia sesión como SuperAdmin; `/superadmin` con un usuario normal → 404.
- Crea una demo desde `/superadmin/demos/new`, entra con sus credenciales y comprueba que pide cambiar la contraseña.
- Revisa los logs de Vercel: no debe aparecer `[env] configuración inválida`.

## 6. Operación
- **Impago**: el ciclo diario genera el cobro 7 días antes, marca vencida al terminar el periodo, da 5 días de gracia y luego bloquea (el propietario solo ve `/billing` para pagar; sus datos se conservan). Un pago reactiva automáticamente solo los bloqueos por impago; las suspensiones manuales las levanta el SuperAdmin.
- **Límites por plan**: usuarios activos, respuestas del chatbot por mes, almacenamiento de archivos y módulos (WhatsApp, SUNAT, Reportes, Automatizaciones) se validan en el servidor y se muestran al propietario en `/billing`.
- **Rollback**: Vercel permite promover un despliegue anterior al instante. Las migraciones son aditivas: no requieren revertirse para volver a una versión anterior del código.
- **Seguridad**: cabeceras HSTS, nosniff, anti-iframe y permisos restringidos en toda la app. No se define CSP estricta (Next.js inserta scripts en línea): es una mejora pendiente.

## 7. Lo que NO está verificado en producción real (declaración honesta)
Emisión de comprobantes con Nubefact · cobros reales con Mercado Pago · envío/recepción real con Meta WhatsApp · respuestas reales del chatbot con la clave de Anthropic · comportamiento del plan Hobby/Pro de Vercel (límites de cron y de duración) · rendimiento bajo carga real. Todo lo anterior se probó con dobles/servidores locales que reproducen el contrato; hacen falta pruebas de aceptación con credenciales reales (demo/sandbox de cada proveedor) antes de cobrar a clientes.

**Fase 7 — migración 0025 (`0025_time_accounts`, aditiva: 3 tablas nuevas, ninguna columna nueva).** Hasta aplicarla, los ajustes de tiempo, las cuentas de apoderado/grupo, los cargos libres y la cuenta del evento explican qué falta; el cobro de ludoteca, los consumos de siempre y las alertas siguen funcionando con los valores de siempre. Procedimiento habitual: ensayo sobre una copia de producción, `scripts/db-migrate.mjs` y comprobación de `/api/health` (25/25).

**V2-1 — migración 0026 (`0026_ludoteca_v2`, aditiva: 8 tablas nuevas, ninguna columna nueva).** Hasta aplicarla, el ingreso usa el aforo general de siempre, el cobro es por minuto, no se emiten tickets y los ajustes nuevos explican qué falta; el panel principal sigue funcionando. Se activa sola (≤ 30 s) al aplicarla. Procedimiento: ensayo sobre una copia local de producción (`scripts/db-clone.mjs` + `scripts/db-migrate.mjs`), OK expreso, `node --env-file=.env.prod.local scripts/db-migrate.mjs` y comprobar `/api/health` (26/26). Nueva dependencia: `qrcode-generator` 2.0.4.

**V2-2 — migración 0027 (`0027_catalog_recipes`, aditiva: 10 tablas nuevas, ninguna columna nueva).** Hasta aplicarla, el inventario, las ventas y los cobros funcionan como siempre y las categorías, costos, disponibilidad, recetas y compras explican qué falta; se activa sola (≤ 30 s). Procedimiento: `node scripts/rehearse-migration.mjs 0027_catalog_recipes <directorio> .env.prod.local` (ensayo anonimizado), OK expreso, `node --env-file=.env.prod.local scripts/db-migrate.mjs` y `/api/health` (27/27). **Fotos:** variables opcionales `S3_*` (ver `.env.example`); sin ellas las fotos quedan desactivadas. No se contrata ningún proveedor sin autorización del propietario.

