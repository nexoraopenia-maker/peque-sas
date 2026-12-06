# Auditoría de PequesSaaS (Fase 1 del plan de mejora)

Fecha: 05/12/2026 · Alcance: repositorio completo (commit `f034087`) · **No se modificó código** en esta fase.

**Cómo leer este informe.** Cada hallazgo indica su base: **[verificado]** (leí el código o lo medí), **[inferido]** (se deduce del código, no lo ejecuté en un navegador) o **[no verificado]**. Los conteos de clics salen de leer los formularios, no de cronometrar a un usuario real. No probé la app en un navegador ni en producción; la auditoría visual se basa en el CSS y los componentes.

---

## 0. Resumen ejecutivo

El **núcleo funcional es sólido**: aislamiento multi-tenant por defecto, permisos en servidor, cobros transaccionales, 235 pruebas unitarias y suites remotas. El problema principal es de **producto y experiencia**, no de arquitectura:

1. **La interfaz es el cuello de botella.** Tema oscuro forzado, paleta sin color de marca, solo 2 componentes base (Button, Input), formularios con placeholders, sin estados de carga ni de error, sin PWA. El dashboard muestra 3 contadores y un texto de "se mostrarán al implementar sus módulos".
2. **Los flujos de mostrador no están pensados para velocidad:** registrar un ingreso exige elegir al niño en un `<select>` de hasta 500 nombres y escribir la pulsera a mano; **no existe "extender tiempo"**.
3. **Hay seguridad por resolver antes de abrir a clientes reales:** el bloqueo de login es solo por cuenta (cualquiera puede bloquear la cuenta de otro, incluido el SuperAdmin), no hay límite por IP y el login revela si un correo existe.
4. **Gran parte de lo que pides en las Fases 3 y 4 ya existe a medias** (módulos por cliente, demos, planes, suspensión). Conviene extender, no reescribir.
5. **La automatización existente es mínima:** 4 crons diarios (cobro SaaS, recordatorios de reserva, marketing, SUNAT) y el bot. Lo central de la Fase 5 (cobro por tiempo, avisos de ingreso/salida, reportes semanales) no existe.

Un riesgo transversal para la Fase 2: **~130 clases de color fijas** (`text-amber-300`, `bg-red-500/10`, etc.) están calibradas para fondo oscuro. Pasar a modo claro por defecto sin reemplazarlas por tokens semánticos dejaría textos ilegibles.

---

## 1. Inventario real (qué existe hoy)

| Área | Estado | Base |
|---|---|---|
| Rutas | 51 páginas, 10 route handlers (4 crons, health, 2 webhooks, exportación de reportes, descarga de comprobantes, medios de WhatsApp) | verificado |
| Modelo de datos | 55 modelos Prisma, 56 índices, SQLite/Turso | verificado |
| Módulos por cliente | `Tenant.modules` (JSON) con **4 claves**: PLAYGROUND, DAYCARE, WHATSAPP, SUNAT. Banderas de plan: reportes y automatizaciones | verificado |
| Bloqueo de módulos | `requireModule` en páginas y acciones de ludoteca/guardería/pizarra/mensualidades | verificado |
| Demos | Asistente "Nueva demo" con datos ficticios, vence ≤ 90 días | verificado |
| Cuentas reales | **No existe alta de clientes reales**; solo demos y asignar plan a tenants existentes | verificado |
| Facturación SaaS | Suscripciones, ciclo de cobro, pasarela (Mercado Pago sin verificar con cuenta real) | verificado |
| Automatización | 4 crons diarios, bot de WhatsApp, recordatorios de reserva | verificado |
| Componentes UI | Solo `Button` e `Input` (`components/ui/`); el resto son clases repetidas | verificado |
| PWA | No hay carpeta `public/`, ni manifest, ni íconos, ni favicon | verificado |
| Estados de carga/error | Ningún `loading.tsx`, `not-found.tsx` ni `global-error.tsx`; solo `app/change-password/error.tsx` (añadido en la corrección anterior) | verificado |

---

## 2. Diseño y UX

### 2.1 Visual
- **Modo oscuro forzado**: `<html className="dark …">` en `app/layout.tsx:12`. No hay selector de tema [verificado].
- **Paleta sin identidad**: los tokens de `globals.css` son los grises por defecto de shadcn (croma 0). No hay color primario de marca ni acento por módulo [verificado]. Es la causa del aspecto "opaco".
- **Bajo contraste probable**: `--muted-foreground` en oscuro es `oklch(0.708 0 0)` sobre fondo `oklch(0.145 0 0)`, y bordes al 10 % de opacidad. El texto secundario se usa para información operativa importante (tiempo restante, saldos) [inferido; no medí la razón de contraste en pantalla].
- **Colores fijos fuera del sistema de tokens**: 28 `text-amber-300`, 22 `text-red-400`, 19 `bg-amber-500…`, 18 `text-red-300`, 11 `bg-red-500…`, etc. Además la landing y el login usan `zinc`/`indigo` propios, distintos al resto [verificado].
- **Sin componentes reutilizables** salvo Button/Input. Cada pantalla repite `className` para select, tarjeta, tabla, banner. Eso explica la inconsistencia de alturas (`h-8`, `h-9`) y tamaños [verificado].
- **Tamaño táctil**: Button por defecto mide `h-8` (32 px); la mayoría de botones de mostrador usan `size="sm"` (`h-7`, 28 px). El estándar táctil es 44 px. Solo la Pizarra de guardería usa botones ≥ 48 px [verificado].

### 2.2 Navegación y estructura
- **Sidebar plano de hasta 20 ítems** en el orden en que se fueron creando; sin agrupar, sin ícono, sin estado "activo", sin colapsar (`components/dashboard/nav.tsx`) [verificado].
- **Móvil**: el sidebar se apila arriba y los enlaces fluyen en varias filas (`flex-wrap`); no hay barra inferior [verificado].
- "WhatsApp", "Bandeja WhatsApp" y "Chatbot" aparecen como 3 ítems separados; "Comprobantes" y "Facturación SUNAT" también [verificado].
- No hay búsqueda global.

### 2.3 Formularios
- **97 `placeholder=`** frente a 120 `<label>`. Los formularios de operación diaria (tarifas, paquetes, ingreso, incidencias, gastos) usan solo placeholder: al escribir, el campo pierde su nombre. Los `<select>` de niño y tarifa en el ingreso no tienen etiqueta [verificado en `playground/forms.tsx`, `playground/page.tsx`].
- Validación solo del navegador (`required`, `minLength`) o mensaje al volver del servidor; no hay validación en línea [verificado].
- Los errores se muestran en `ErrorBanner` por query string `?e=` en muchas pantallas (se pierden al recargar, aparecen en la URL) [verificado].
- **Defecto ya corregido en esta sesión:** el `Button` no enviaba formularios (Base UI usa `type="button"`). Esto invalidaba **todos** los formularios en el navegador; las pruebas HTTP no lo detectaban. **Lección: hacen falta pruebas con navegador real** (ver P0-5).

### 2.4 Dashboard
`app/(dashboard)/dashboard/page.tsx`: 3 tarjetas (apoderados, menores, productos con stock bajo) y el texto "Ventas, caja y reservas se mostrarán al implementar sus módulos" [verificado]. Todos los datos para un tablero útil ya existen en la base (sesiones abiertas, ventas del turno, reservas, mensualidades, cumpleaños, stock); falta consultarlos.

### 2.5 Estados vacíos, carga y error
- Vacíos: texto plano ("No hay menores presentes.", "Sin ventas en este turno.") sin acción ni ilustración [verificado].
- Carga: 53 archivos usan `force-dynamic` y ninguna ruta tiene `loading.tsx`, así que cada navegación espera sin indicador [verificado].
- Error: una excepción en cualquier página sin `error.tsx` muestra la pantalla de error genérica de Next.js [verificado].

### 2.6 Flujos críticos de mostrador (conteo de acciones, **inferido del código**)

| Flujo | Pasos hoy | Problemas | Propuesta |
|---|---|---|---|
| **Registrar ingreso** | Menú Ludoteca → (pantalla con tarifas, paquetes) → elegir niño en `<select>` → elegir tarifa → escribir pulsera → Registrar. **≈ 6–7 acciones** | Lista de hasta 500 niños sin búsqueda (`take: 500`; con más, los demás **no aparecen** sin avisar). Pulsera manual. Pantalla mezcla configuración (tarifas, paquetes) con la operación | Botón "Registrar ingreso" en el dashboard; buscador por nombre/DNI/teléfono del apoderado; tarifa predeterminada; pulsera sugerida (siguiente libre) o QR. **Meta: 3 acciones** |
| **Extender tiempo** | **No existe.** El tiempo extra solo se cobra al salir | El personal no puede vender "30 min más" ni avisar al padre | Acción "+30 min" en la tarjeta en vivo, con cobro adelantado o al salir |
| **Cobrar y dar salida** | En vivo: elegir quién retira → (promo) → método de pago → monto/segundo método (campos siempre visibles) → comprobante → botón. **≈ 4–6 acciones** y exige turno de caja abierto | Muchos campos opcionales siempre visibles; si no hay turno abierto el botón se deshabilita (el aviso está arriba, lejos) | Un solo diálogo: total grande, apoderado preseleccionado si hay uno, pago "Efectivo" por defecto, opciones avanzadas plegadas. **Meta: 2 acciones** |
| **Cerrar caja** | Caja → escribir efectivo contado → Cerrar | Es corto, pero **no muestra un resumen previo ni pide confirmación**; el botón es destructivo sin confirmar | Pantalla de cierre con desglose, diferencia calculada en vivo y confirmación |
| **Venta de producto** | Caja → producto, cantidad, promo, pago, comprobante → Cobrar | Selector sin búsqueda; sin carrito de varios productos | POS táctil con cuadrícula de productos |

---

## 3. Seguridad y privacidad

### 3.1 Lo que está bien [verificado]
- **Aislamiento multi-tenant seguro por defecto**: `tenantDb` filtra por `tenantId` todo modelo salvo la lista `UNSCOPED_MODELS`, y `tests/tenant-scope.test.ts` falla si un modelo nuevo no tiene `tenantId`. Claves foráneas compuestas impiden referencias cruzadas.
- Sesión JWT firmada, cookie `httpOnly`, `secure` en producción, `sameSite=lax`, revocación por `sessionVersion`; SuperAdmin con sesión de 2 h, claim `sa` verificado en proxy, página y acción, y triggers de base de datos.
- Credenciales de WhatsApp y SUNAT cifradas (AES-256-GCM con datos asociados al tenant). Webhooks con firma. Crons con `CRON_SECRET` en tiempo constante.
- **Portal de padres bien protegido**: códigos de un solo uso (solo se guarda su HMAC), límite de intentos por identificador y por portal, mensaje de error idéntico para todo fallo.
- Cabeceras de seguridad (HSTS, nosniff, anti-iframe, Referrer-Policy, Permissions-Policy).
- `npm audit --omit=dev`: 0 vulnerabilidades (al cierre de la Fase 17).

### 3.2 Hallazgos
| # | Hallazgo | Riesgo | Base |
|---|---|---|---|
| S1 | **Bloqueo solo por cuenta** (5 fallos → 15 min, `actions/auth.ts`). Cualquiera que conozca un correo puede **bloquear a ese usuario indefinidamente**, incluido el SuperAdmin | Denegación de servicio dirigida | verificado |
| S2 | **Sin límite por IP** en el login (reconocido en `PROGRESO.md`) | Fuerza bruta distribuida entre cuentas | verificado |
| S3 | **Enumeración de usuarios**: correo inexistente responde al instante (sin bcrypt) y cuentas existentes bloqueadas responden "Cuenta bloqueada temporalmente"; el resto responde "Credenciales inválidas" | Descubrir correos válidos | verificado |
| S4 | **Sin 2FA** para SuperAdmin ni para OWNER | Un robo de contraseña da control global | verificado (no existe) |
| S5 | `db` (sin filtro de tenant) se importa directamente en 26 archivos de `app/` y `actions/`, y el filtro depende de escribir `tenantId` a mano. Hoy lo cumplen las pruebas remotas, pero un descuido futuro no lo detecta ningún test estático | Fuga entre tenants por error humano | verificado (conteo); fugas concretas **no encontradas** |
| S6 | **Sin CSP** (documentado: Next inserta scripts en línea) | XSS tendría más alcance | verificado |
| S7 | Auditoría: 24 archivos registran eventos (login, cambio de contraseña, etc.), pero **no hay vista de auditoría para el dueño** ni se audita la lectura de datos de menores | Trazabilidad incompleta (Ley 29733) | verificado en parte |
| S8 | Datos de menores (alergias, alertas médicas, DNI de apoderados y de autorizados a recoger) están en la base **en claro**; hay índice por DNI [verificado el esquema]. No verifiqué si se enmascaran en logs o URLs | Exposición ante una filtración de base | verificado/no verificado |
| S9 | Consentimiento: existe `ConsentEvent` para marketing y `photoConsent` en guardería. **No hay un consentimiento informado de tratamiento de datos al matricular** ni gestión de solicitudes ARCO (acceso, rectificación, cancelación) ni política de retención ejecutable | Incumplimiento Ley 29733 | verificado (ausencia) |
| S10 | **Sesión de 8 h sin cierre por inactividad**, también en tablets compartidas del mostrador | Sesión abierta por terceros | inferido |
| S11 | Las credenciales reales de Turso y los secretos de `.env.local` se mostraron en conversaciones durante el desarrollo | Si el historial se comparte, hay que rotarlos | verificado |

---

## 4. Rendimiento, accesibilidad, responsive y PWA

- **Consultas sin límite**: 72 llamadas `findMany` sin `take` en `app/`, `lib/` y `actions/` [verificado el conteo; no revisé cuáles crecen sin control]. Familias muestra solo 100 sin paginar ni buscar (`families/page.tsx:25`) [verificado].
- **N+1**: `ludoteca/live` calcula la cotización de cada sesión abierta con consultas propias (`Promise.all` sobre `quotePlayground`); con aforo de 30 son ≥ 30 consultas por refresco. Hay `AutoRefresh` periódico, o sea, se repite [verificado el patrón; no medí tiempos]. En Turso (latencia de red por consulta) puede notarse.
- **Todo es dinámico** (`force-dynamic` en 53 archivos): no hay caché ni `loading.tsx`; cada clic espera todas las consultas.
- **Accesibilidad (WCAG AA)**: foco visible solo en `Input`/`Button`; `<select>` sin etiqueta en varios formularios; íconos no usados (los emoji ⚠ transmiten alertas médicas sin texto alternativo); sin enlace "saltar al contenido"; contraste del texto secundario por medir. No ejecuté una herramienta de accesibilidad [inferido].
- **Responsive**: las tablas usan `overflow-x-auto` (bien); los formularios usan `grid` con columnas fijas por breakpoint; la barra lateral no se adapta [inferido].
- **PWA**: no instalable (sin manifest ni service worker). **Sin favicon** [verificado].
- **Pruebas**: 237 unitarias + suites remotas (HTTP/BD), **ninguna con navegador real**, lo que dejó pasar el defecto del botón [verificado].

---

## 5. Brecha frente a las Fases 3–6 que pides

| Fase | Ya existe | Falta |
|---|---|---|
| **3 Módulos** | `Tenant.modules` (4 claves), bloqueo en servidor de ludoteca/guardería/pizarra/mensualidades, menú condicionado, límites por plan | Claves para eventos/reservas, inventario/POS, gastos, comprobantes, marketing, portal, trabajadores, reportes; **panel de switches en el detalle del cliente** (hoy los módulos solo se eligen al crear la demo); dependencias; plantillas por tipo de negocio; auditoría de cambios de módulos. El enum `BusinessModule` del esquema no se referencia en el código [verificado] |
| **4 Cuentas reales** | Demos con credenciales de un solo uso y cambio forzado; suspender/reactivar; cambiar plan; resetear contraseña | Asistente "Nuevo cliente" (datos fiscales, logo, plan, prueba); **invitación por enlace** (no hay proveedor de correo; WhatsApp requeriría plantilla); convertir demo → real; impersonar con auditoría; exportar datos; "Cargar ejemplo" separado |
| **5 Automatización** | Recordatorio de reserva (1 diario), ciclo de cobro SaaS, campañas de marketing, bot, reintentos SUNAT | Cobro por tiempo con alerta a 5 min (hoy solo semáforo en pantalla); avisos de ingreso/salida; reporte diario a padres; recordatorios de mensualidad y de cumpleaños; encuesta post-evento; reportes semanales; **paquetes de eventos** (no hay modelo de paquete de reserva) |
| **6 Pulido** | Exportación de reportes | PWA, búsqueda global, importación CSV/Excel, pruebas con navegador, seed realista, guías por módulo |

**Restricción técnica para la Fase 5:** los crons de Vercel en plan Hobby solo corren **una vez al día** y ese plan no permite uso comercial. Alertas "faltan 5 minutos" o recordatorios "2 h antes" **no se pueden hacer solo con Vercel Cron en Hobby**. En Pro el mínimo es 1 minuto. Hay que decidir el plan antes de diseñar esta fase (ver decisiones).

**Restricción de WhatsApp:** los mensajes iniciados por el negocio (recordatorios, avisos a padres) requieren **plantillas aprobadas por Meta** y consentimiento. Cada tenant debe crear y aprobar las suyas; el tiempo de aprobación y los costos por conversación no dependen de nosotros.

---

## 6. Deuda técnica
- **Rastro de dos sistemas de módulos/planes** (`BusinessModule` enum, `Tenant.modules` JSON, banderas del plan): conviene unificar en la Fase 3.
- **Alta de tenants reales y flujo de anulación de ventas** siguen abiertos (reconocidos en el cierre de la Fase 17); anular una venta debe revertir stock, caja y generar nota de crédito.
- **Verificaciones con cuentas reales pendientes**: Nubefact, Mercado Pago, Meta WhatsApp, Anthropic. Hasta entonces esas integraciones están "implementadas, probadas con dobles".
- Mensajes de error por `?e=` en query string (S, §2.3).
- Un solo repositorio sin CI: no hay workflow que ejecute `tsc`, pruebas y build en cada push [verificado: no hay `.github/`; no revisé si Vercel lo hace en el build].
- `AGENTS.md` generado por Next advierte de cambios incompatibles de Next 16: toda nueva API debe verificarse en `node_modules/next/dist/docs/`.

---

## 7. Plan priorizado

### P0 — antes de abrir a clientes reales
1. **Seguridad de login (S1–S3)**: límite por IP + por cuenta con retardo progresivo (sin bloqueo total), respuesta uniforme y bcrypt también para correos inexistentes.
2. **Alta de clientes reales** (Fase 4, núcleo): crear tenant + OWNER + plan + suscripción real, con contraseña temporal de un solo uso.
3. **Estados de carga/error y no-encontrado** globales; favicon y manifest mínimo.
4. **Sistema de diseño base** (tokens + Button/Input/Select/Card/Badge/Table/Modal/Toast/EmptyState/Skeleton) con tokens semánticos que reemplacen las clases de color fijas.
5. **Prueba de humo en navegador real** (Playwright, ver decisiones) que haga login, cambio de contraseña, ingreso, cobro y cierre de caja; evita repetir el fallo del botón.
6. **Rotar secretos** expuestos durante el desarrollo (Turso token, `AUTH_SECRET`, `CRON_SECRET`) y definir cierre de sesión por inactividad.

### P1 — el producto que quieres
7. Modo claro por defecto + oscuro opcional; paleta cálida; acentos por módulo; sidebar agrupado y colapsable; navegación móvil inferior.
8. **Dashboard real** con acciones rápidas.
9. Flujos de mostrador: ingreso en 3 acciones con búsqueda, **extender tiempo**, cobro en un diálogo, cierre de caja con resumen.
10. Fase 3 completa (switches, dependencias, plantillas, auditoría).
11. Consentimiento informado y gestión de solicitudes del titular (Ley 29733); vista de auditoría para el dueño.
12. Paginación y búsqueda en familias; revisar los 72 `findMany` sin límite; quitar el N+1 de ludoteca en vivo.

### P2 — diferenciales y pulido
13. Fase 5 (automatización) según el plan de Vercel elegido y las plantillas de Meta aprobadas.
14. 2FA para SuperAdmin y OWNER; CSP con nonces si se puede; prueba estática que prohíba `db.` sin `tenantId` fuera de una lista permitida.
15. Fase 6: PWA, búsqueda global, importación CSV, seed demo realista, guías por módulo.

---

## 8. Decisiones que necesito de ti antes de la Fase 2

1. **Plan de Vercel:** Hobby no admite uso comercial ni crons frecuentes. ¿Pasamos a **Pro** (habilita alertas en minutos)? Si no, la Fase 5 se limita a tareas diarias.
2. **Pruebas en navegador:** añadir **Playwright** como dependencia de desarrollo (no está en el listado actual). Lo considero justificado por el defecto del botón; confírmalo.
3. **Invitaciones por correo:** no hay proveedor de correo. ¿Usamos el servicio que prefieras (Resend, Postmark, etc.) o solo enlace + WhatsApp? Las claves irán en variables de entorno, nunca en el chat.
4. **Marca:** ¿tienes logo y colores? Si no, propongo una paleta cálida propia y la reviso contigo.
5. **Orden:** propongo hacer primero **P0 (puntos 1–6)** y luego Fase 2 → 3 → 4 → 5 → 6. La Fase 4 (alta de clientes reales) la adelantaría porque hoy no se puede incorporar a un cliente de pago.

*Esta auditoría no sustituye pruebas de usuarios reales: conviene observar a una recepcionista registrando 5 ingresos y un cierre de caja para validar los conteos de la sección 2.6.*

---

## 9. Estado de ejecución del P0 (actualizado 06/12/2026)

| # | Punto | Estado | Evidencia |
|---|---|---|---|
| 1 | Seguridad de login (S1–S3) | Hecho | Migración 0016; `lib/auth/throttle.ts`, `login-guard.ts`; 9 pruebas unitarias, 4 remotas y 2 en navegador (5 fallos limitan a esa IP y el dueño entra desde otra). Tiempo de respuesta uniforme **por construcción** (mismo bcrypt coste 12 para correos inexistentes), no medido |
| 2 | Alta de clientes reales | Hecho (correo sin verificar con cuenta real) | Migración 0017; `/superadmin/clients/new`, `/activate/[token]`; 12 pruebas unitarias, 11 remotas y 1 en navegador. Resend implementado con `fetch` simulado, **no probado con una cuenta real** |
| 3 | Carga / error / no encontrado, favicon, manifest | Hecho (corregido en la Fase 2: se quitó `app/loading.tsx`, ver §10) | `error.tsx`, `not-found.tsx`, `global-error.tsx`, `icon.svg`, `manifest.ts`. La PWA instalable (service worker, íconos PNG) sigue en la Fase 6 |
| 4 | Sistema de diseño base | Hecho (base; el rediseño visual es la Fase 2) | Tokens `success/warning/danger/info`; 0 colores fijos de estado en `app/` y `components/` (lo comprueba una prueba); componentes Field, Select, Card, Badge, Alert, Table, Modal, Toast, EmptyState, Skeleton, CopyLink. La paleta cálida y el modo claro por defecto **no se han tocado** (Fase 2) |
| 5 | Pruebas en navegador | Hecho | Playwright + Chromium, 9 pruebas: login, límite de intentos, cambio obligatorio de contraseña, familia → tarifa → caja → ingreso → cobro → cierre, alta de cliente + activación, 404 de `/superadmin`, inactividad, página no encontrada |
| 6 | Secretos e inactividad | Parcial: **la rotación la haces tú** | Historial de git sin secretos (verificado). Cierre por inactividad en navegador (15 min SuperAdmin, 30 min dueño/admin, 60 min recepción/docentes, aviso 60 s antes). Guía de rotación en `docs/DESPLIEGUE_VERCEL.md` §2b |

### Hallazgos nuevos durante el P0
- **La base de desarrollo y la de producción son la misma** (la demo y el usuario reales del propietario están en la base de `.env.local`). Incumple `claude.md` y es el riesgo principal: cualquier prueba remota o de navegador corre contra datos reales. Las pruebas filtran y borran solo por prefijo, pero conviene separarlas ya.
- Al probar con navegador se detectó que **registrar un ingreso en ludoteca no mostraba confirmación de éxito** (corregido) y que los formularios de tarifa y de paquete comparten los mismos placeholders (confirma el hallazgo de etiquetas de la sección 2.3).
- `npm audit --omit=dev`: antes 0; ahora el registro de avisos (más reciente) marca 3 altas por `effect` (dependencia del CLI de Prisma, ReDoS en `Schema.TemplateLiteral`; no está en la ruta de las peticiones) y una crítica de `cross-spawn` que se resolvió actualizando dentro de su rango. Corregir `effect` exige bajar Prisma a 6 (cambio incompatible): **no aplicado**.
- Limitación conocida del cierre por inactividad: es del lado del navegador; si se cierra la pestaña sin salir, la cookie sigue válida hasta su vencimiento (8 h; 2 h SuperAdmin).
- No hay `lint` configurado en el proyecto (ni ESLint ni script): la comprobación estática es `tsc --noEmit`. Añadir ESLint sería una dependencia nueva; pendiente de tu OK.

---

## 10. Estado de la Fase 2 (diseño) — 06/12/2026, rama `fase-2-diseno`

| Entregable | Estado | Evidencia |
|---|---|---|
| Paleta cálida con tokens, **modo claro por defecto** y oscuro opcional (interruptor, se recuerda, sin parpadeo) | Hecho | `app/globals.css`, `lib/theme.ts`, `ThemeToggle`; 83 pruebas de contraste WCAG AA (4,5:1 texto, 3:1 iconos) en ambos temas; 3 pruebas en navegador |
| Barra lateral agrupada (Operación / Finanzas / Clientes / Configuración), con iconos, enlace activo, plegable (se recuerda en una cookie) y filtrada por rol, módulos y plan | Hecho | `lib/nav.ts` (lógica pura, 8 pruebas), `AppShell`; pruebas en navegador |
| Navegación móvil: barra inferior (4 accesos + «Más») y menú completo | Hecho | prueba en navegador con pantalla táctil de 390 px |
| Controles táctiles ≥ 44 px | Hecho | Botón, campo y selector crecen; además una regla `pointer: coarse` fuerza 44 px en pantallas táctiles; prueba en navegador comprueba login y barra inferior |
| Dashboard real, por rol y módulos, con acciones rápidas, indicadores, estados vacíos y avisos | Hecho | `lib/dashboard/{pure,service}.ts`; 14 pruebas unitarias, 5 contra la base (aislamiento por establecimiento) y 1 en navegador |
| Login y portada con la nueva identidad | Hecho | capturas revisadas a mano (claro, oscuro y móvil) |

**Hallazgos y correcciones durante la Fase 2**
- **Regresión del P0 corregida:** `app/loading.tsx` (P0.3) hacía que `forbidden()`/`notFound()` dentro de una página respondieran **200** en vez de 403/404 (el contenido seguía bloqueado, pero perdíamos el código HTTP real). Se detectó con la prueba de navegador del bloqueo por módulo. Se eliminó y se sustituyó por un indicador de navegación (`useLinkStatus`); una prueba impide volver a añadir `loading.tsx`.
- La variante «contorno» del botón se veía apagada en modo oscuro; corregida y cubierta por la prueba de contraste.
- Las pruebas remotas contra SQLite local mostraron que Prisma etiqueta como P2003 los errores de trigger y deja el texto original en `meta`; las aserciones ahora aceptan ambos sitios (`tests/support/db-errors.ts`). La base **sí** aplica los triggers (11 en local y en producción).

**Lo que NO cubre la Fase 2 (queda para las siguientes)**: el rediseño del resto de pantallas operativas (ludoteca en vivo, caja, familias, reservas, etc. conservan su maquetación, ahora con los nuevos tokens y tamaños), etiquetas visibles en todos los formularios, el flujo de ingreso en 3 acciones y «extender tiempo», paginación y búsqueda en familias. El dashboard no tiene gráficos ni comparativas históricas.

**Línea base de ESLint (no se corrigió en masa): 37 problemas (23 errores y 14 advertencias)**, la misma cifra antes y después de la Fase 2: el código nuevo no añadió ninguno. TypeScript quedó fijado en 6.0.x porque `typescript-eslint` no soporta TypeScript 7.

---

## 11. Fase 2b (flujos de mostrador) — 06/12/2026, rama `fase-2-diseno`

Alcance limitado acordado: (a) etiquetas visibles, (b) ingreso en ≤ 3 acciones con buscador, (c) extender tiempo con recálculo, (d) búsqueda en Familias, (e) confirmación al cerrar caja. **Sin dependencias nuevas.**

### Medición del ingreso de un niño (Playwright, Chromium, 300 familias sembradas, desde el dashboard)
Una «acción» es un gesto del usuario: pulsar, escribir o elegir.

| | Antes | Después |
|---|---|---|
| Acciones | **4** (pulsar «Registrar ingreso» del dashboard → elegir al menor → escribir la pulsera → pulsar «Registrar ingreso»); **5** si la tarifa por defecto no es la correcta | **3** (escribir en el buscador → pulsar al menor → pulsar «Registrar ingreso»); **4** si hay que cambiar de tarifa |
| Cómo se elige al menor | `<select>` con **300 nombres** (tope de 500: los demás no aparecían) | Buscador por menor, apoderado, DNI o teléfono, sin tildes ni mayúsculas; máximo 8 resultados |
| Pulsera | Se escribe a mano | Sugerida (la siguiente libre); editable |
| Tarifa | La primera de la lista | La última que usó ese menor si sigue activa; si no, la más corta |
| Alertas médicas | No se veían al registrar | Se ven en el resultado y en un aviso destacado antes de confirmar |
| Nombres cargados en la página | Los 300 | Ninguno hasta buscar (comprobado en el HTML) |

Las cifras de acciones salen de contar los gestos del flujo en una prueba de navegador, no de usuarios reales; los tiempos (≈0,5 s en ambos casos) no dicen nada sobre la rapidez humana. Conviene observar a una recepcionista real.

### Entregables
| | Estado | Evidencia |
|---|---|---|
| (a) Etiquetas visibles | Hecho: 120 controles en 34 archivos | Prueba estática con el AST de TypeScript que falla si un `<input>`, `<select>` o `<textarea>` no tiene etiqueta visible (`label`, `Field` o `aria-labelledby`; `placeholder` y `aria-label` no bastan) |
| (b) Ingreso en 3 acciones | Hecho | `components/playground/quick-checkin.tsx` (en el dashboard y en `/playground`); 2 pruebas en navegador (una cuenta las acciones y exige ≤ 3) |
| (c) Extender tiempo | Hecho | Migración **0018** (`PlaygroundExtension`, historial e idempotencia); `lib/playground/extend.ts`; 13 pruebas unitarias y 13 contra la base (recálculo, comprobante, doble envío simultáneo, tope de 12 h, tarifa/sesión ajenas); 2 pruebas en navegador |
| (d) Búsqueda en Familias | Hecho (con paginación de 20 en 20) | `lib/search/*`; 4 pruebas en navegador sobre 300 familias; pruebas contra la base de tildes, palabras, DNI, teléfono, aislamiento por establecimiento, comodines y texto malicioso |
| (e) Confirmación al cerrar caja | Hecho | «Revisar cierre» muestra el desglose y la diferencia; solo «Confirmar cierre» envía; avisa si supera S/ 5.00; 1 prueba en navegador (texto inválido, contar de menos, volver, confirmar) |

### Decisiones y límites a conocer
- **Cómo se recalcula al extender:** la ampliación elige una **tarifa activa** (p. ej. «+60 min» al precio de la tarifa de 1 hora) y suma sus minutos y su precio al tiempo contratado y al precio base de la sesión. El exceso se cuenta desde el nuevo tiempo contratado y la cuponera se aplica como siempre. El comprobante muestra «Tarifa 90 min (incluye +60 min ampliados)». Tope: 12 horas contratadas.
- **Quién puede extender:** cualquiera con acceso a la ludoteca (`playground:use`, incluye docentes), porque ocurre en la sala; queda auditado (`playground.extend`). Si prefieres limitarlo a quien cobra, es un cambio de una línea.
- **Una ampliación no se deshace desde la pantalla** (corregirla exige que el administrador lo haga en la base); queda el historial.
- **La migración 0018 debe aplicarse en cada base** antes de usar el código nuevo: `node --env-file=<archivo-de-esa-base> scripts/db-migrate.mjs`. En producción **no está aplicada**.
- **Búsqueda:** hace un recorrido de los menores del establecimiento en la base de datos (sin índice por texto). Es adecuada hasta unos miles de familias por establecimiento; no se midió con más volumen.
- La maquetación de las tarjetas de «Ludoteca en vivo» sigue siendo densa (varios formularios por tarjeta); con las etiquetas visibles ocupa más espacio. Es una mejora pendiente de diseño, fuera de esta fase.
- Los textos de ayuda del buscador y los mensajes están en español (Perú); no se revisó el lector de pantalla con una herramienta real.

---

## 12. Fase 3 (módulos habilitables por cliente) — 06/12/2026, rama `fase-2-diseno`

Alcance: (a) 14 módulos, (b) panel de interruptores en el SuperAdmin con dependencias, (c) plantillas, (d) bloqueo en servidor con 403 real, (e) auditoría, (f) migración aditiva, (g) pruebas en navegador. Además: **«extender tiempo» solo para recepción, administrador y dueño** (permiso propio `playground:extend`; las docentes no lo ven y el servidor lo rechaza).

### Los 14 módulos y sus dependencias
Ludoteca · Guardería · **Pizarra** (requiere Guardería) · **Mensualidades** (requiere Guardería) · Reservas y eventos · Inventario y ventas · Gastos · Reportes · Comprobantes SUNAT · Marketing y fidelización · WhatsApp · **Automatizaciones** (requiere WhatsApp) · Portal de padres · Trabajadores. **Núcleo siempre activo** (no es módulo): dashboard, familias, caja y la suscripción propia.
- Nota sobre «WhatsApp requiere…»: la frase del encargo quedó cortada; implementé la dependencia que ya existía en el producto («Automatizaciones requiere WhatsApp») como módulo propio. Las dependencias son una tabla (`lib/plans/modules.ts`): añadir otra es una línea.

### Cómo se bloquea (servidor primero, menú después)
- `requirePermission` ahora exige **el rol Y el módulo** del permiso (`PERMISSION_MODULE`): toda página, acción y ruta que ya autorizaba por permiso queda bloqueada con 403 real sin el módulo.
- Permisos compartidos (caja, ajustes) llevan además `requireModule` explícito: mensualidades, reservas, portal de padres, venta de productos (Inventario), consumos, gastos del cajón.
- Rutas (`reports/export`, descarga de comprobantes, medios de WhatsApp) usan `userCan` (rol + módulo); el portal de padres exige el módulo al entrar, al emitir códigos, al pedir códigos por WhatsApp y **en cada petición de una sesión ya abierta**.
- Cupones y puntos: sin «Marketing» el servidor rechaza cualquier intento y no deja venta ni descuento de stock. El chatbot sin «Reservas» no ofrece disponibilidad ni solicitudes; los recordatorios y las campañas solo corren para clientes que conservan sus módulos.
- Una prueba estática (AST) falla si se añade una acción sin guardia de módulo o una ruta que autorice solo por rol.

### Plantillas
Solo ludoteca · Solo guardería · Ludoteca + guardería · Ludoteca + eventos · Personalizado. Cada una cumple las dependencias (lo comprueba una prueba) y el panel indica cuál coincide con el estado actual.

### Migración 0019 (aditiva, idempotente)
Antes solo había 4 claves y el resto estaba disponible para todos. Para que **ningún cliente existente pierda acceso** se agregan las claves equivalentes a lo que ya podía usar: Reservas, Inventario, Gastos, Marketing, Portal y Trabajadores para todos; Pizarra y Mensualidades a quien tenía Guardería; Reportes y Automatizaciones según las banderas de su plan (esta última solo con WhatsApp). Probada con una base en memoria (4 casos, y aplicarla dos veces no cambia nada) y aplicada a la copia local de producción (la demo conserva todo lo que usaba).
- **No está aplicada en producción.** Aplicar 0018 y 0019 **antes** de desplegar el código: `node --env-file=<base> scripts/db-migrate.mjs`.

### Qué cambia para quien opera (decisiones a conocer)
- **Las banderas del plan `reportsEnabled` y `automationsEnabled` dejan de decidir el acceso**: ahora son módulos del cliente. Quedan solo como valor inicial al crear un plan.
- **Cambiar de plan reemplaza los módulos del cliente por los del plan nuevo** (como antes), pero ahora queda auditado módulo por módulo y el panel lo advierte. Los interruptores del cliente son la fuente de verdad; «Fuera del plan» marca un módulo activo que su plan no incluye.
- Desactivar un módulo **no borra datos**: se conservan y reaparecen al reactivarlo (probado con reservas y productos).
- El cambio rige desde la siguiente petición del cliente, sin que tenga que volver a entrar (probado en navegador con dos sesiones).
- Los datos de ejemplo de una demo siguen a sus módulos (sin Inventario no se siembran productos).

### Auditoría
Cada módulo activado o desactivado deja **una fila** (`superadmin.module.enable|disable`) con quién, cuándo, de dónde vino (panel, plan, alta o demo) y la plantilla resultante. La ficha del cliente muestra el historial.

### Evidencia
Unitarias: registro, dependencias y mensajes, plantillas, mapa de permisos (todo permiso clasificado), matriz del permiso de extender, migración en memoria, herramientas del bot, análisis estático de guardias. Contra la base: 9 pruebas (solo SuperAdmin, dependencias, auditoría, historial, aislamiento, cambio de plan, cupones sin Marketing, portal sin módulo). Navegador: 5 pruebas de módulos + 1 del permiso de extender, incluido **(g)**: un cliente sin guardería no ve en el menú ni en el dashboard Guardería, Pizarra y Mensualidades, y sus 7 direcciones responden **403**; el SuperAdmin activa, el cliente lo ve en su siguiente petición y se desactiva con el bloqueo de vuelta.

### Pendiente / límites
- Los cambios de módulo no avisan al cliente (no hay notificación): la pantalla simplemente cambia en su siguiente carga.
- El plan sigue permitiendo módulos «fuera del plan» (el SuperAdmin manda); no hay un tope comercial duro por plan.
- Las notificaciones del cron de recordatorios y campañas se filtran por módulos, pero esa parte no tiene prueba contra la base (se verificó por lectura); las demás sí.
- El análisis estático solo ve acciones con guardias directas o por funciones locales; una guardia construida de otra forma no se reconocería.

---

## 13. Fase 4 (clientes reales, conversión de demos, soporte) — 06/12/2026, rama `fase-2-diseno`

Antes de empezar: **el cambio de plan ahora se confirma en dos pasos** — «Revisar cambio» muestra qué módulos se agregan y cuáles se quitan (el plan reemplaza los módulos del cliente), el precio y si caben los usuarios activos; solo «Confirmar cambio de plan» envía.

| Punto | Estado | Evidencia |
|---|---|---|
| (a) Asistente `/superadmin/clients/new` en 6 pasos: negocio → propietario → plan, prueba y vencimiento → módulos (plantillas e interruptores de la Fase 3) → datos de ejemplo → revisar y crear | Hecho | Cada paso se valida antes de avanzar; los módulos arrancan con los del plan, frenan las dependencias y lo que el plan no incluye; la fecha de vencimiento y los días de prueba van de la mano; el resumen es fiel a lo elegido; «Atrás» conserva lo escrito. 1 prueba en navegador de punta a punta |
| (b) «Cargar datos de ejemplo», separado y **desactivado por defecto** | Hecho | Siembra tarifas, paquetes de cuponera y espacios solo de los módulos activos (Ludoteca → tarifas y paquetes; Reservas → espacios); nunca familias, menores ni productos. Probado con y sin la opción, y sin los módulos |
| (c) Convertir una demo en cuenta real | Hecho | Diálogo con cifras exactas de lo que se borra y de lo que se conserva, casilla de confirmación obligatoria y «Volver» que no cambia nada. Conserva módulos, tarifas, paquetes, espacios, ajustes y al propietario; borra solo familias, productos y usuarios de ejemplo y lo que cuelga de ellos; la cuenta pasa a Activa con su plan (de pago: con prueba) y el plan «Demo – …» se elimina. Todo en una transacción |
| (d) Lista de clientes | Hecho | `/superadmin/clients`: estado (prueba / activo / vencido / suspendido), plan, vencimiento y uso (usuarios, menores, ventas del mes); filtros por estado y plan con los totales a la vista; buscador sin tildes por nombre, razón social, RUC, propietario o plan; paginación de 25 |
| (e) Suspender, reactivar y exportar | Hecho | Suspender y reactivar (en la ficha y «Reactivar» en la lista); exportar: JSON descargable, con motivo obligatorio y auditado, **sin credenciales, contraseñas, tokens, códigos del portal, mensajes de WhatsApp ni PDF/XML** |
| (f) Impersonar al cliente | Hecho | Ver abajo |

### Conversión de demos: cómo se decide qué es ficticio
Se exigen **varias marcas a la vez**: familias con nombre terminado en « (demo)» **y** DNI `0000nnnn`; productos con SKU y nombre exactos del catálogo de ejemplo; usuarios `@demo.example.test` que no son el propietario. Un menor se borra solo si **todos** sus apoderados son de ejemplo, y un apoderado solo si **todos** sus menores se borran: lo mezclado con algo real se conserva. Un usuario de ejemplo que dejó un rastro real (p. ej. un movimiento de stock de un producto propio) se **desactiva** en lugar de borrarse. Una prueba compara el borrado con el esquema real (todas las migraciones en memoria): si aparece una tabla nueva que apunte a menores, apoderados, productos, sesiones, matrículas, reservas o ventas y el borrado no la cubre, falla.

### Impersonación (modo soporte)
- **Qué es:** el SuperAdmin ve el panel como el usuario elegido (por defecto el propietario). Es una fila en la base (`Impersonation`, migración **0020**); la cookie solo guarda su id firmado.
- **Aviso permanente** en rojo, no descartable, en todas las pantallas del panel: quién, a quién, modo y minutos que quedan. Se abrevia en el móvil.
- **Tiempo limitado:** 15, 30 o 60 minutos; vence sola. **Motivo obligatorio** (≥ 10 caracteres) y casilla de que todo queda registrado.
- **Dos modos:** *Solo lectura* (recomendado: cualquier petición que no sea GET, incluidas las acciones, responde 403) y *Con cambios* (también opera; lo que haga tiene efecto real).
- **Siempre vetado, en ambos modos:** credenciales y configuración de WhatsApp y SUNAT, usuarios y contraseñas, códigos de acceso del portal, suscripción y pagos del cliente, bandeja de WhatsApp y campañas, y el panel del SuperAdmin mientras se está impersonando. Nunca se lee ni se muestra una credencial cifrada.
- **Atada a la sesión del SuperAdmin:** si su sesión se pierde o inicia sesión otra vez, la sesión de soporte termina sola (se detectó y corrigió durante las pruebas que, sin esto, se reanudaba).
- **Registro (quién, cuándo, qué hizo):** cada pantalla vista, acción y intento bloqueado queda en `ImpersonationEvent`; las operaciones que ya dejaban rastro en la auditoría (p. ej. `cash.open`) llevan el id de la sesión y quién impersonaba, así que **nunca se confunde con una acción del propio dueño**. La ficha del cliente muestra cada sesión con su motivo, modo, cómo terminó, conteos y línea de tiempo.
- «Cerrar sesión» durante el soporte solo termina el soporte y devuelve al SuperAdmin a su panel.

### Hallazgos durante la fase
- **El asistente enviaba el formulario al llegar al último paso** (React reutilizaba el mismo botón y lo convertía de «Siguiente» a «Crear» en medio del clic). Corregido con claves distintas; la prueba de navegador lo habría dejado pasar sin revisar el resumen.
- **La impersonación se reanudaba al volver a iniciar sesión** como SuperAdmin. Corregido: queda atada a la emisión de la sesión concreta y el inicio de sesión cierra las abiertas.
- Una misma acción se registraba dos veces (la acción y el nuevo dibujo de la página): ahora un evento idéntico en 3 segundos no se repite.
- Lint: sigue en la línea base (37).

### Límites y decisiones a conocer
- **Exportar incluye datos de familias y menores** (son datos del propio cliente): por eso exige motivo, queda auditado y es una descarga, no una pantalla. No hay recorte por tamaño más allá de 100 000 filas por tabla (se avisa en el archivo).
- La lista carga una fila por cliente y calcula en memoria: pensada para cientos de clientes; con miles habría que paginar en la base.
- La impersonación **no impide** que el SuperAdmin vea datos de menores que muestra el panel del cliente (es justo lo que se ve al ayudar): por eso el modo por defecto es solo lectura, está limitada en el tiempo y queda registrada. Si quieres un modo que oculte datos de menores, es una fase aparte.
- Un cambio de módulos o de plan no avisa al cliente; la pantalla cambia en su siguiente carga.
- La **migración 0020 no está aplicada en producción**: aplicar 0018, 0019 y 0020 antes de desplegar.
