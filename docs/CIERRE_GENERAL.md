# PequesSaaS — Cierre general del proyecto

Estado a la fecha del último despliegue de producción: `main` en el commit **`50b9829`** (Vercel «Deployment has completed»), base Turso de producción con **24 de 24 migraciones**
(`/api/health` con `CRON_SECRET`: `ok: true, pending: [], applied: 24, expected: 24`).

Este documento reúne en un solo lugar: qué está hecho y cómo se sabe, cómo funciona la plataforma en producción, qué falta para vender a clientes reales y quién debe hacerlo.
Es honesto a propósito (regla de `CLAUDE.md`: distinguir *diseñado, en desarrollo, implementado, probado y operativo en producción*; no declarar terminada una integración externa sin probarla con cuentas reales).

---

## 1. Resumen ejecutivo

| | |
|---|---|
| **Qué es** | SaaS B2B multi-tenant para negocios infantiles en Perú: ludoteca, guardería, eventos y shows, caja, reservas, portal de padres, WhatsApp, facturación electrónica y automatizaciones. |
| **Dónde corre** | Vercel (plan Hobby, región `iad1`) + Turso/libSQL + Prisma 7. Sin n8n, Supabase ni Railway. |
| **Qué hay en producción** | La aplicación completa desplegada y migrada. Un único establecimiento **DEMO** (datos ficticios), 1 SuperAdmin, sin WhatsApp, SUNAT ni automatizaciones configurados. |
| **Calidad** | TypeScript estricto sin errores · ESLint con **0 avisos** (de 37 al inicio de la Fase 6c) · 518 pruebas unitarias · 274 de integración · 73 de navegador · CI en GitHub Actions en verde. |
| **Qué NO está verificado** | Cualquier integración con una cuenta real: Meta WhatsApp, Nubefact (SUNAT), Resend, Anthropic y Mercado Pago. Todas están implementadas y probadas con dobles que reproducen el contrato. |
| **Bloqueo comercial** | Vercel Hobby **no admite uso comercial**: hay que pasar a Pro **antes del primer cliente de pago** (decisión ya tomada por el propietario). |

---

## 2. Estado por fase

Leyenda: **OP** = operativo en producción (desplegado y verificado contra la base real) · **PD** = implementado y probado con dobles/base local; **falta verificarlo con credenciales o clientes reales**.

### 2.1 Fases del documento rector (`CLAUDE.md`, §24)

| # | Fase | Estado | Notas |
|---|---|---|---|
| 1 | Auditoría del repositorio | OP | `docs/AUDITORIA.md` (hallazgos y decisiones). |
| 2 | Turso y Vercel | OP | Bases separadas dev/prod, migraciones por script, `/api/health`. |
| 3 | Prisma y multi-tenancy | OP | `tenantId` siempre de la sesión; `tenantDb` filtra por defecto; prueba que falla si un modelo nuevo no tiene `tenantId`. |
| 4 | Autenticación y RBAC | OP | Roles SUPERADMIN/OWNER/ADMIN/RECEPTION/TEACHER; permisos + módulos; cierre por inactividad; bloqueo de intentos. |
| 5 | Núcleo administrativo | OP | Dashboard real, familias, trabajadores, inventario, gastos. |
| 6 | Ludoteca | OP | Cronómetro por marcas de tiempo, semáforo, tarifas, cuponeras, ampliar tiempo, retiro verificado. |
| 7 | Guardería | OP | Matrícula, asistencia, pizarra táctil, reportes del día, incidencias, mensualidades. |
| 8 | Caja y cuponeras | OP | Turnos, arqueo, cobros transaccionales e idempotentes, devoluciones. |
| 9 | Reservas y calendario | OP | Disponibilidad real, bloqueos, espacios, adelantos y saldos. |
| 10 | Portal de padres | OP | Acceso por código de un solo uso; solo menores vinculados. |
| 11 | WhatsApp Meta Cloud API | PD | Cliente, webhook con firma, plantillas, ventana de 24 h. **Sin número real conectado.** |
| 12 | Chatbot e Inbox | PD | Bandeja de tres paneles; bot con herramientas sobre datos reales. **Sin clave de Anthropic en producción.** |
| 13 | Marketing y fidelización | OP | Cupones, puntos (con reversión en devoluciones), consentimiento, campañas (el envío por WhatsApp es PD). |
| 14 | Gastos y reportes | OP | Ingresos, egresos y utilidad por separado; exportación CSV/PDF; netos de devoluciones. |
| 15 | SUNAT | PD | Adaptador simulado (OP) y adaptador Nubefact (**no verificado con Nubefact real**). |
| 16 | SuperAdmin y demos | OP | Clientes, demos, conversión demo→real, modo soporte auditado, exportación. |
| 17 | Planes comerciales | OP | Planes, módulos por cliente con dependencias, límites verificados en servidor, cobro manual (Yape/Plin/transferencia). |
| 18 | Pruebas y despliegue | OP | CI, pruebas por capas, compatibilidad por etapas, procedimiento de migración con ensayo. |

### 2.2 Plan de mejora posterior a la auditoría

| Entrega | Contenido | Estado |
|---|---|---|
| P0 | Seguridad y base: separación dev/prod, salvaguarda de pruebas, ESLint, alta de clientes reales | OP |
| 2 / 2b | Paleta cálida, modo claro/oscuro, menú agrupado, dashboard real; ingreso en 3 acciones, ampliar tiempo, búsqueda en Familias, confirmación al cerrar caja | OP |
| 3 | Módulos habilitables por cliente (14), dependencias, 403 real, plantillas por tipo de negocio | OP |
| 4 | Asistente de nuevo cliente, conversión de demos, exportación, sesiones de soporte | OP |
| 5 | Automatizaciones (7 reglas) compatibles con Vercel Hobby | OP (código y migración) · **PD (envíos reales)** |
| 6a | Retiro verificado, bitácora inmutable de retiros, incidencias unificadas, 3 reglas de aviso | OP (código y migración) · PD (avisos por WhatsApp) |
| 6b | Catálogo de paquetes y extras, reserva con total calculado, reprogramación, devoluciones (solo sin comprobante SUNAT, con reversión de puntos), kits con inventario, personal y hoja de producción | OP |
| 6c | PWA instalable sin datos fuera de línea, búsqueda global, importación CSV con deshacer, CI, UX responsiva, lint en cero | OP |

«OP (código y migración)» significa: desplegado, migrado y verificado que no rompe nada; **no hay ningún cliente real usándolo todavía**.

---

## 3. Arquitectura operativa en producción

### 3.1 Componentes
- **Aplicación**: Next.js 16 (App Router, Server Actions, Route Handlers), TypeScript estricto, Tailwind + shadcn/Base UI. Sirve la web, los webhooks y los cron.
- **Datos**: Turso (libSQL/SQLite) con Prisma 7 y `@prisma/adapter-libsql`. Importes siempre en **céntimos enteros**; listas en `Json`; sin `@db.*`.
- **Aislamiento entre clientes**: el `tenantId` sale de la sesión autenticada (nunca del navegador); `tenantDb(tenantId)` inyecta el filtro en todos los modelos salvo los globales; cada acción valida pertenencia y relaciones; SQLite no tiene RLS, así que la garantía es de aplicación y está **cubierta por pruebas** (intentos de leer y escribir datos de otro establecimiento en los módulos principales; una prueba estática falla si un modelo nuevo queda sin `tenantId`).
- **Autorización**: `requirePermission` (rol **y** módulo contratado) en cada Server Action y ruta; páginas con `userCan`; el rol no sustituye la validación de propiedad del recurso.
- **Sesión**: cookie firmada con `AUTH_SECRET` + `sessionVersion` (cerrar sesiones de golpe); cierre por inactividad; bloqueo por intentos fallidos.
- **Integridad financiera y de seguridad infantil**: libros **inmutables** (`PrepaidLedger`, `LoyaltyLedger`, `ConsentEvent`, `PickupEvent`, `IncidentRevision`, `Refund`) con disparadores que bloquean `UPDATE`; `CHECK` en la base (totales, importes positivos, estados); cobros y devoluciones transaccionales e **idempotentes**; condiciones en la sentencia SQL para evitar dobles descuentos y saldos negativos.
- **PWA**: instalable; el *service worker* guarda solo recursos estáticos (nunca datos de niños ni páginas).

### 3.2 Tareas programadas (Vercel Cron, plan Hobby: una vez al día, precisión ±59 min)

| Ruta | UTC | Hora de Lima | Qué hace |
|---|---|---|---|
| `/api/cron/automations/morning` | 12:00 | 07:00 | Mensualidades, cumpleaños, encuestas y (lunes) reporte semanal |
| `/api/cron/billing` | 13:00 | 08:00 | Ciclo de cobro del SaaS |
| `/api/cron/reservation-reminders` | 14:00 | 09:00 | Recordatorios de reservas de mañana |
| `/api/cron/marketing` | 15:00 | 10:00 | Vence puntos, continúa campañas |
| `/api/cron/sunat` | 16:00 | 11:00 | Reintenta comprobantes pendientes |
| `/api/cron/automations/evening` | 22:00 | 17:00 | Reporte diario de guardería |
| `/api/cron/time-alerts` | **no programado** | — | Alerta «faltan N minutos»; necesita frecuencia de minutos (Pro o programador externo) |

Todas protegidas con `CRON_SECRET` e idempotentes (repetirlas no duplica nada).

### 3.3 Variables de entorno (estado real de producción)

| Variable | Estado | Para qué |
|---|---|---|
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | **Definidas** | Base de producción (solo en Vercel y en `.env.prod.local` ignorado por git) |
| `AUTH_SECRET`, `APP_URL`, `CRON_SECRET` | **Definidas** | Sesiones y cifrado de credenciales por cliente · URL pública https · protección de cron/health |
| `ANTHROPIC_API_KEY` (+ `ANTHROPIC_MODEL`, `ANTHROPIC_EFFORT`) | **Sin definir** | Chatbot con IA (sin clave, deriva todo a una persona) |
| `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_API_VERSION` | **Sin definir** | App de Meta compartida (opcional: cada cliente puede registrar la suya) |
| `PAYMENT_PROVIDER` | `NONE` | Cobro del SaaS: solo pagos manuales confirmados por el SuperAdmin |
| `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` | **Sin definir** | Solo si se activa Mercado Pago |
| `RESEND_API_KEY`, `EMAIL_FROM` | **Sin definir** (deben definirse juntas) | Correo de invitaciones y reporte semanal |

Verificación en cualquier momento: `GET /api/health` con `Authorization: Bearer <CRON_SECRET>` (devuelve estado de la base, validación de variables **sin valores**, migraciones pendientes y versión de Node).

### 3.4 Cómo se cambia producción sin romperla
1. Cada migración es **aditiva** (tablas nuevas; nunca columnas nuevas en tablas calientes) y el código nuevo **funciona antes de migrar** (comprobaciones `tableExists`, avisos visibles en el panel del SuperAdmin y en `/api/health`).
2. Antes de tocar producción: **ensayo sobre una copia** (`scripts/db-clone.mjs` → base temporal con el esquema anterior → aplicar la migración → comparar fila por fila → `integrity_check`) y, cuando aplica, prueba funcional sobre la copia. La copia se borra.
3. Aplicar: `node --env-file=.env.prod.local scripts/db-migrate.mjs --status` y luego sin `--status`. Verificar `/api/health`.
4. Integrar a `main` (despliegue automático) y confirmar que Vercel terminó y que `applied == expected`.
5. El CI (`.github/workflows/ci.yml`) corre en cada push: tipos, lint sin avisos, unitarias, compilación, integración con SQLite temporal y navegador. **Sin secretos ni acceso a producción.**

### 3.5 Mapa de documentos
`docs/DESPLIEGUE_VERCEL.md` (despliegue, variables, rotación de secretos, puesta en marcha) · `docs/WHATSAPP_META_SETUP.md` · `docs/SUNAT_FACTURACION.md` · `docs/AUTOMATIZACIONES.md` · `docs/RETIRO_INCIDENTES.md` · `docs/EVENTOS_SHOWS.md` · `docs/CIERRE_6C.md` · `docs/MARKETING_FIDELIZACION.md` · `docs/GASTOS_REPORTES.md` · `docs/CHATBOT_INBOX.md` · `docs/SUPERADMIN.md` · `docs/AUDITORIA.md` · `docs/PROGRESO.md` (bitácora por fase).

---

## 4. Lo que queda listo para activar al incorporar clientes reales

El código está desplegado; lo que falta son **cuentas, credenciales y verificaciones** que solo el propietario puede aportar. Orden recomendado:

### 4.1 Antes del primer cliente de pago (obligatorio)
- [ ] **Pasar Vercel a Pro** (Hobby prohíbe uso comercial). Luego `cp vercel.pro.json vercel.json` y desplegar: activa `/api/cron/time-alerts` cada 5 minutos y reintentos de SUNAT cada 15.
- [ ] **Revisar la Ley 29733 con asesoría legal** (ver §6): aviso/consentimiento informado de tratamiento de datos de menores y apoderados, política de retención y canal para solicitudes de titulares.
- [ ] Crear el cliente real con el asistente `/superadmin/clients/new` (propietario por **invitación**, nunca con contraseña conocida), elegir plan y módulos. Opcional: convertir la demo `nexoraopeni` en cuenta real (borra solo sus datos ficticios).
- [ ] Definir cómo se cobra la suscripción: pagos manuales (ya operativo) o Mercado Pago (§4.5).

### 4.2 WhatsApp / Meta (`docs/WHATSAPP_META_SETUP.md`)
Cada establecimiento conecta **su propio** número de WhatsApp Business.
1. Portafolio comercial, app de Meta, producto WhatsApp, WABA y número; anotar `Phone Number ID` y `WABA ID`.
2. Token permanente de usuario de sistema con `whatsapp_business_messaging`, `whatsapp_business_management` y el permiso de la app.
3. Crear y obtener **APPROVED** las plantillas (los nombres se guardan en `/settings/whatsapp` y `/settings/automations`):
   - Configuración de WhatsApp: código del portal (utilidad o autenticación), recordatorio de reserva, alerta de caja.
   - Reglas de `/settings/automations` (cada regla muestra sus variables en orden): aviso de ingreso/salida, reporte diario, recordatorio de mensualidad, cumpleaños, encuesta, alerta de tiempo, alerta de retiro denegado, alerta de incidencia y aviso de incidencia al apoderado.
4. En `/settings/whatsapp`: guardar credenciales (se cifran por establecimiento) → **Probar conexión** → **Suscribir webhook** (`https://<dominio>/api/webhooks/whatsapp`, campo `messages`) → **Activar**.
5. **Verificar de verdad**: mensaje desde un celular, código del portal por WhatsApp y un aviso de automatización a un número propio. Solo entonces se declara operativo.
6. Dar al cliente el módulo **Automatizaciones** (depende de WhatsApp), y que el propietario **encienda solo las reglas que quiera** (todas nacen apagadas).
- Los mensajes comerciales (cumpleaños, encuesta, campañas) exigen **consentimiento de marketing vigente**; los avisos operativos van a los apoderados registrados del menor.
- Opcional: `ANTHROPIC_API_KEY` en Vercel para el chatbot; verificar respuestas reales y el consumo mensual por plan.

### 4.3 SUNAT / facturación (`docs/SUNAT_FACTURACION.md`)
- [ ] Cada propietario contrata su PSE/OSE (Nubefact u otro) y carga **ruta y token** en `/settings/sunat` (se cifran), RUC, series y régimen.
- [ ] **Verificación con cuenta demo/homologación de Nubefact** (pendiente desde la Fase 15): formato exacto de `Authorization`, campos de respuesta (`aceptada_por_sunat`, `sunat_responsecode`, enlaces PDF/XML/CDR, hash, QR), códigos de error y motivos de nota de crédito.
- [ ] Emitir una **boleta, una factura y una nota de crédito** reales de prueba, ver su aceptación y consultarlas. **Hasta entonces no se declara operativa** (regla del proyecto).
- Mientras tanto el sistema emite comprobantes **internos** y el adaptador simulado (marcado «SIMULADO – SIN VALIDEZ TRIBUTARIA»).
- Las devoluciones de adelantos solo cubren lo cobrado **sin** comprobante; lo demás se corrige con nota de crédito.

### 4.4 Correo con Resend
- [ ] Cuenta de Resend, **dominio verificado** (registros SPF/DKIM) y remitente `EMAIL_FROM` de ese dominio.
- [ ] Definir **juntas** `RESEND_API_KEY` y `EMAIL_FROM` en Vercel (Production) y redesplegar.
- [ ] Probar: invitación de un propietario nuevo y el reporte semanal del lunes. Sin Resend, las invitaciones se comparten como **enlace copiable/WhatsApp** (ya funciona).

### 4.5 Cobro del SaaS con Mercado Pago (opcional)
`PAYMENT_PROVIDER=MERCADOPAGO` + `MERCADOPAGO_ACCESS_TOKEN` + `MERCADOPAGO_WEBHOOK_SECRET`, y en Mercado Pago el webhook `https://<dominio>/api/webhooks/payments/mercadopago` (evento *Pagos*). Verificar un pago real de monto bajo antes de ofrecerlo. Mientras tanto: Yape/Plin/transferencia confirmados por el SuperAdmin.

### 4.6 Operación diaria recomendada
- Revisar `/api/health` (o el aviso del panel del SuperAdmin) tras cada despliegue.
- Un cliente nuevo: asistente → módulos → invitación → capacitación con una demo. Soporte: **modo soporte** (motivo obligatorio, 15–60 min, solo lectura por defecto, todo auditado).
- Respaldo: puntos de restauración de Turso; antes de una migración que reconstruya una tabla, ensayar sobre copia (§3.4).
- Rotación de secretos: ver `docs/DESPLIEGUE_VERCEL.md` §2b (rotar `AUTH_SECRET` obliga a volver a guardar las credenciales cifradas de cada cliente y cierra todas las sesiones).

---

## 5. Decisiones del propietario vigentes
- Vercel **Hobby** ahora; **Pro** cuando haya el primer cliente de pago (código listo para frecuencia mayor).
- Playwright como dependencia de desarrollo; **Resend** para correo (más enlace copiable para WhatsApp); paleta cálida con tokens.
- Desarrollo y producción **separados** (`.env.local` nunca apunta a producción; las pruebas se niegan a correr contra una base que no sea local o de pruebas).
- Módulos por cliente con dependencias (Automatizaciones requiere WhatsApp; Pizarra y Mensualidades requieren Guardería).
- Retiro de menores con verificación por DNI parcial o confirmación manual, **sin fotos ni documentos escaneados**.
- Devoluciones de adelantos **solo sin comprobante SUNAT**; al devolver se **revierten en proporción los puntos de fidelización** (sin dejar el saldo bajo cero y con constancia).
- Kits de show **descuentan inventario**; PWA **sin datos fuera de línea**.
- Importar familias **no** concede consentimiento de marketing.

---

## 6. Brechas, deuda y riesgos conocidos (sin maquillar)

**Legales y de privacidad (Ley 29733) — abiertas según la auditoría inicial (`docs/AUDITORIA.md` S7–S9):**
- No hay un **consentimiento informado de tratamiento de datos** al matricular ni una **gestión de solicitudes de titulares** (acceso, rectificación, cancelación, oposición), ni una **política de retención ejecutable**.
- No hay una vista de auditoría para el propietario ni se audita la *lectura* de datos de menores (sí se audita lo que se modifica).
- Datos sensibles (alergias, DNI) están en la base sin cifrado de columna (el acceso está restringido y no se copian a registros ni URLs por diseño; no se verificó exhaustivamente cada registro).
- Esto lo deben revisar el propietario y su asesoría legal; **no es asesoría legal**.

**Técnicas:**
- Sin CSP estricta (Next inserta scripts en línea): documentado en `docs/DESPLIEGUE_VERCEL.md`.
- `npm audit`: avisos por `effect` vía Prisma (herramienta de línea de comandos); la corrección automática obligaría a bajar Prisma de versión, así que se dejó documentado y sin tocar.
- La versión de Node de Vercel (reportada por `/api/health`: v26) es distinta de la del CI y desarrollo (24). Conviene fijarla (`engines`/ajuste del proyecto) para que coincidan.
- Anulación de ventas general (fuera de las devoluciones de reservas) y notas de crédito automáticas desde el flujo de caja: **no implementadas** (la nota de crédito existe en el módulo SUNAT).
- Un solo turno de caja abierto por establecimiento (no hay turnos simultáneos por cajero).
- La alerta «faltan N minutos» no corre en Hobby (queda el semáforo en pantalla).
- Los recordatorios y avisos programados en Hobby pueden retrasarse hasta 1 hora.
- La PWA no funciona sin internet (a propósito).

**De verificación pendiente (todo con dobles hasta tener cuentas reales):** Meta WhatsApp, Nubefact, Resend, Anthropic, Mercado Pago, rendimiento bajo carga real y límites de Vercel Pro.

---

## 7. Próximos pasos sugeridos (en este orden)
1. **Primer cliente piloto** con plan Pro de Vercel, WhatsApp propio y comprobantes internos; encender solo 1–2 reglas de automatización y observar una semana.
2. **Verificar Nubefact** con cuenta demo y declarar (o no) operativa la emisión.
3. **Cerrar las brechas de la Ley 29733** con asesoría legal (consentimiento, solicitudes de titulares, retención).
4. Configurar **Resend** y verificar invitaciones y reporte semanal.
5. Fijar la versión de Node, y valorar CSP.
6. Con clientes reales: medir uso y priorizar (reservas desde el portal de padres, reservas recurrentes, lista de espera, fotos con almacenamiento S3 y consentimiento, búsqueda de ventas, importaciones de matrículas).
