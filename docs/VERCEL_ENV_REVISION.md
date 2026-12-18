# Revisión de variables de entorno — Preview y Production (Vercel)

**Estado:** preparada. **No se ha modificado ninguna variable ni conexión.** Esta máquina no tiene la CLI de Vercel ni el proyecto enlazado, así que la revisión de los valores reales la hace el propietario (o se autoriza explícitamente un `vercel env pull`).

## 1. Cómo revisarlas sin exponer secretos

1. En Vercel → *Settings → Environment Variables*, anota para cada variable en qué entornos está definida (Production / Preview / Development). Alternativa: `vercel env pull <archivo> --environment=production|preview` a un archivo **fuera del repositorio** (nunca commitear).
2. Ejecuta el comparador (no imprime valores, solo veredictos):

   ```bash
   node scripts/env-compare.mjs production.env preview.env [development.env]
   ```
3. Valida cada archivo con las reglas de la propia aplicación: `NODE_ENV=production node --env-file=production.env scripts/env-check.ts`.
4. Borra los archivos exportados al terminar.

El comparador falla (código 1) si: Preview/Development usan la misma base, el mismo token, `AUTH_SECRET` o `CRON_SECRET` que Production; Production apunta a un `file:` o tiene `APP_URL` no https, `PAYMENT_PROVIDER=MOCK`, Mercado Pago incompleto o `META_GRAPH_BASE_URL` no https. Avisa si el nombre de la base de Preview no indica dev/preview/test.

## 2. Tabla de verificación

| Variable | Production | Preview | Qué comprobar |
|---|---|---|---|
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | base y token de **producción** | base y token de **desarrollo** (distintos) | Preview jamás apunta a producción: el repositorio es público y las vistas previas de ramas escribirían datos reales. |
| `AUTH_SECRET` | ≥ 32 caracteres, propio | distinto | Si se rota en Production hay que volver a guardar credenciales de WhatsApp/SUNAT por establecimiento y se cierran las sesiones. **No rotar sin autorización.** |
| `CRON_SECRET` | ≥ 16, propio | distinto | Protege `/api/cron/*` y el detalle de `/api/health`. |
| `APP_URL` | `https://` del dominio de producción | URL de la vista previa | Se usa en webhooks y enlaces. |
| `PAYMENT_PROVIDER` | `NONE` o `MERCADOPAGO` (nunca `MOCK`) | `NONE` o `MOCK` | Con `MERCADOPAGO` hacen falta `MERCADOPAGO_ACCESS_TOKEN` y `MERCADOPAGO_WEBHOOK_SECRET`. Activar cobros reales es una contratación: requiere autorización. |
| `META_*` | solo si WhatsApp está contratado | opcional | `META_GRAPH_BASE_URL` vacío o https; sin `META_GRAPH_BASE_URL` de sandbox en producción. |
| `ANTHROPIC_API_KEY` (+ `_MODEL`, `_EFFORT`) | solo si se activa el chatbot | opcional | Genera costo por uso; sin la clave el bot no responde. |
| `RESEND_API_KEY` + `EMAIL_FROM` | ambas o ninguna | ambas o ninguna | Sin ellas las invitaciones se comparten como enlace. |
| `S3_*` (4 obligatorias juntas) | **vacías hasta autorizar proveedor** | vacías | Sin ellas las fotos quedan desactivadas y todo lo demás funciona. Cloudflare R2 es el proveedor preferido, sin contratarlo aún. |

## 3. Qué hay que revisar además (fuera de las variables)

- **Cron:** `vercel.json` y que `CRON_SECRET` exista en Production (plan Hobby: crons diarios).
- **Dominio y `APP_URL`:** coinciden con el dominio publicado.
- **Entorno Development de Vercel:** igual que Preview (base de desarrollo).
- **Protección de Preview:** si el repositorio es público, valorar *Deployment Protection* para que las vistas previas no sean accesibles sin sesión de Vercel.
- **Restore point de Turso** de la base de producción creado y verificado antes de migrar (ver `docs/V2_INTEGRACION_FINAL.md`, paso de respaldo).

## 4. Hallazgos de la revisión local (sin valores)

Comparación de los archivos locales `.env.prod.local` (respaldo operativo) y `.env.local` (desarrollo): bases, tokens, `AUTH_SECRET` y `CRON_SECRET` **distintos** (correcto). Hallazgo: en `.env.prod.local`, `APP_URL` **no es https** (probablemente un valor de desarrollo). Es solo el respaldo local; lo que cuenta es el valor de Vercel Production, que debe ser https.

## 5. Resultado de la revisión de Vercel (18/12/2026, solo lectura)
Ejecutada con la sesión de Vercel CLI de esta máquina (proyecto `peque-sas`). **Production:** 8 variables, todas de tipo *Secret* (no legibles); validadas por comportamiento con `/api/health` de producción: base conectada, 25/25 migraciones, `errors: []`, `APP_URL` https, sin MOCK, sin credenciales incompletas. **Preview y Development: sin ninguna variable** (no hay conexión con producción, pero las vistas previas no funcionan hasta que el propietario cree una base Turso de desarrollo y sus variables). No se modificó nada. Detalle en `docs/RESPALDO_PRODUCCION.md`.
