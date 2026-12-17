# PequesSaaS V2 — Fase 0: auditoría y diagnóstico

Auditoría de solo lectura hecha sobre `main` (commit local `b03e90e`; `origin/main` está en `586e33d`). No se ejecutó ninguna migración, no se modificó producción y no se publicó nada.
Fuentes: código y esquema del repositorio, `docs/CIERRE_GENERAL.md`, `docs/PROGRESO.md`, el último `/api/health` autenticado y las pruebas ya ejecutadas en la Fase 7.
Clasificación: **A** implementada y probada · **B** parcial · **C** solo interfaz · **D** no implementada · **E** implementada pero necesita correcciones.
«Probada» significa pruebas automáticas (unitarias, integración con SQLite local, navegador). Ninguna integración externa se ha verificado con una cuenta real.

## 1. Premisas del prompt que ya no son ciertas

| El prompt asume | Realidad comprobada |
|---|---|
| PostgreSQL + Neon, Vercel sin configurar | **Turso (libSQL/SQLite)** + Prisma 7 + `@prisma/adapter-libsql`. Vercel (plan Hobby, región `iad1`) y Turso están configurados y **en producción**: `/api/health` → `db: true`, `schema: 25/25, pending: []`. |
| Roles SUPERADMIN, ADMIN, RECEPTION, TEACHER | Además existe **OWNER** (propietario del establecimiento). El rol no sustituye la validación de propiedad. |
| Importes con `Decimal` | Todo en **céntimos enteros** con `CHECK` en la base (SQLite no tiene `Decimal`, listas ni RLS). |
| Proyecto por construir | 25 migraciones, 77 modelos, ~204 000 líneas de aplicación y ~11 800 de pruebas; fases 1–18 de `CLAUDE.md` cerradas, más el plan P0–6c y la Fase 7 (tiempo y cuentas). |

Cambiar de proveedor de base de datos no tiene justificación técnica: aislamiento por `tenantId`, libros inmutables por disparadores y compatibilidad por etapas ya funcionan sobre SQLite. **Recomendación: conservar Turso.**

## 2. Arquitectura real

- **App:** Next.js 16 (App Router, Server Actions, 14 Route Handlers), TypeScript estricto, Tailwind + Base UI, modo claro/oscuro, PWA instalable (el service worker guarda solo recursos estáticos, por decisión de privacidad de menores).
- **Datos:** Turso/libSQL. Migraciones SQL escritas a mano, aplicadas con `scripts/db-migrate.mjs` (suma de verificación, una sola vez, lote transaccional). Regla del proyecto: **compatibilidad antes de migrar** (las funciones nuevas viven en tablas nuevas; nunca se añaden columnas a tablas existentes), con `lib/db/expected-migrations.ts` y pruebas por etapas.
- **Multiempresa:** `tenantId` siempre de la sesión; `tenantDb()` filtra por defecto; una prueba estática falla si un modelo nuevo no tiene `tenantId`; pruebas de lectura/escritura cruzada.
- **Autorización:** `requirePermission` + `requireModule` en cada acción y ruta (una prueba de guardia exige llamadas literales). 14 módulos habilitables por cliente con dependencias.
- **Integraciones (implementadas, no verificadas con cuentas reales):** Meta WhatsApp Cloud API, Nubefact (SUNAT), Anthropic (chatbot), Resend, Mercado Pago. Adaptador SUNAT simulado (MOCK) operativo para pruebas.
- **Crons (Vercel Hobby: una vez al día, ±59 min):** billing, reservation-reminders, marketing, sunat, automations (mañana/tarde). `/api/cron/time-alerts` existe en código pero **no está programado** en `vercel.json`.
- **Entornos:** desarrollo local `file:./.dev/dev.db`; producción en Turso solo vía `.env.prod.local`/Vercel; `tests/support/guard-db.ts` impide correr pruebas contra bases con clientes. CI en GitHub Actions (tipos, lint, unitarias, integración, navegador).
- **Producción hoy:** un establecimiento DEMO (datos ficticios), 1 SuperAdmin, sin WhatsApp, SUNAT, Anthropic ni correo configurados (`/api/health` lo advierte).

## 3. Matriz de funcionalidades (prompt §4–§18)

### §4 Ludoteca inteligente
| Requisito | Clase | Evidencia / hueco |
|---|---|---|
| Niños, tutores, teléfono, ingreso, tarifa, responsable, historial de visitas, método de pago | **A** | `Child`, `Guardian`, `PlaygroundSession`, `/playground/history`, caja con 4 métodos. |
| Duraciones 30/45/60/90/120 y personalizada | **B** | Tarifas configurables por minutos (`PlaygroundRate`); no hay selector explícito de «tiempo personalizado» con precio calculado — verificar en la UI de ingreso. |
| Cronómetro por niño con marcas de tiempo persistidas | **A** | Fase 7: `stateAt ≡ sessionState`, probado; sobrevive a recargas. |
| Alertas de 5 min (ventana configurable), estados, sonido sin duplicar | **A** en `/playground/live` | Solo en esa pantalla. |
| Sección «NIÑOS PRÓXIMOS A TERMINAR» **en el dashboard principal** | **D** | El dashboard solo muestra *cuántos* niños hay (`playgroundPresent`). |
| Colores verde/amarillo/rojo/**morado** | **B** | Hay estados activo/por vencer/agotado/excedido con tokens semánticos; el morado de «tolerancia» no está definido. |
| Tolerancia, precio por minuto extra, extender sin duplicar | **A** | Margen de gracia continuo y `extraMinuteCents` por tarifa; `PlaygroundExtension`. |
| Precio por bloque, reglas de redondeo, modalidades de cobro | **D** | Hoy: minutos iniciados menos gracia, redondeo hacia arriba fijo. |
| Alerta por WhatsApp de fin de tiempo | **B** | Código y regla existen; no se ejecuta en Hobby y WhatsApp no está conectado. |

### §5 Tickets
Ticket al ingresar, PDF, impresión 58/80 mm, QR, reimpresión, envío por WhatsApp: **D** para sesiones de ludoteca. Existe solo la hoja de producción de reservas (`/reservations/[id]/sheet`) y el campo pulsera/ticket para buscar. El QR actual pertenece solo a SUNAT.

### §6 Capacidad y ocupación
| Requisito | Clase | Evidencia / hueco |
|---|---|---|
| Capacidad máxima general, control atómico al ingresar | **A** | `lib/playground/checkin.ts` (condición en la sentencia SQL; ingresos simultáneos no superan `Tenant.playgroundCapacity`). |
| Capacidad por zona, horario, actividad, edad | **D** | `ReservationSpace` es para eventos; no hay zonas de juego. |
| Modo estricto/advertencia, excepción solo para autorizados con auditoría | **D** | El límite se aplica siempre; no hay excepción autorizada. |
| Dashboard de ocupación (dentro/disponibles/%) | **B** | Presentes y capacidad existen; falta porcentaje explícito, próximos ingresos y alertas de capacidad. |

### §7 Reservas y cumpleaños
**A** en lo esencial (Fase 6b): calendario, disponibilidad real, bloqueos, espacios, paquetes y extras editables, total calculado, adelantos/saldos, reprogramación, cancelación, devoluciones con reversión de puntos, kits con inventario, personal, hoja de producción, recordatorios. **B**: recordatorios por WhatsApp (probados con dobles, sin número real); checklist de preparación y vistas día/semana/mes/agenda no re-verificadas en esta auditoría.

### §8 Membresías, paquetes y fidelización
| Requisito | Clase | Evidencia / hueco |
|---|---|---|
| Paquetes prepago de minutos, libro inmutable, sin doble descuento | **A** | `PrepaidPackage`, `PrepaidLedger`. |
| Planes de membresía (semanal/mensual/familiar), vigencia, visitas, horas, renovación, compartir entre hermanos | **D** | Cero código (`Membership*` no existe). Las cuponeras no vencen ni se renuevan. |
| Puntos, recompensas, cupones, promociones, reversión en devoluciones | **A** | `LoyaltyConfig/Ledger`, `Coupon`, `Campaign`. |

### §9–§10 Cafetería, recetas, comandas y mesas
| Requisito | Clase | Evidencia / hueco |
|---|---|---|
| Catálogo básico y stock de productos | **B** | `Product`: nombre, SKU, unidad, precio, stock, mínimo, activo. **Faltan** categoría, foto, descripción, costo/margen, estados (agotado/oculto/próximamente). |
| Movimientos de stock | **B** | `StockMovement` existe; los tipos (merma, ajuste, devolución, compra) y su motivo no se auditaron uno a uno. |
| Ingredientes, recetas, descuento por receta | **D** | Cero código. |
| Proveedores y compras | **D** | |
| Comandas, flujo de estados, pantalla de cocina, impresión | **D** | |
| Mapa de mesas, dividir/unir/transferir cuentas | **D** | Las «cuentas» de la Fase 7 son cuentas de consumo de niños/eventos, no de mesas. |
| Almacenamiento de fotos | **D** | No hay almacenamiento de objetos configurado (`CLAUDE.md` prevé S3 compatible). |

### §11 Carta QR y experiencia 3D · §12 Talleres
**D** ambas: sin rutas públicas por establecimiento (`Tenant` no tiene *slug* público), sin configuradores, sin dependencias 3D, sin modelos de talleres (`Workshop*`, inscripciones, asistencia, progreso).

### §13 Portal de padres
**A** para hijos vinculados, historial, reservas y finanzas, con acceso por código de un solo uso. **D** para membresías y talleres (no existen aún). Notificaciones: por WhatsApp/automatizaciones, **PD**.

### §14 Caja y ventas
| Requisito | Clase | Evidencia / hueco |
|---|---|---|
| Turnos, fondo, arqueo, diferencias, devoluciones, cierre transaccional | **A** | Fases 8/14. |
| Métodos: efectivo, Yape/Plin, tarjeta, transferencia | **A** | Columnas fijas en `Sale`. «Otros configurables»: **D**. |
| Separación por áreas (ludoteca, cafetería, talleres, cumpleaños, membresías) | **B** | `SaleKind` = RESERVATION_PAYMENT, PLAYGROUND, PREPAID_PACKAGE, DAYCARE_FEE, POS; faltan áreas de cafetería, talleres y membresías. |
| Retiros de caja | **B** | Gastos con efectivo del cajón sí; «retiro» como concepto propio no. |
| Reportes que distinguen ventas, cobros, ingresos y utilidad | **A** | Fase 14. |

### §15–§17 Seguridad, móvil, offline
- Roles y permisos granulares por rol: **A**. Permisos **por usuario** (personalizados): **D** (la matriz es rol→permisos).
- Auditoría con usuario/fecha/acción: **A**; «valor anterior/nuevo» en todas las operaciones: **B** (existe en incidencias y retiros; no uniforme).
- Ventas cerradas inmutables y sin borrado de operaciones financieras: **A** (libros con disparadores, devoluciones como registros propios).
- Dashboard móvil/PWA: **A**.
- Operación **sin internet**: **D por decisión** (Fase 6c: sin datos de menores fuera de línea). Reabrirlo exige un diseño propio de cola local cifrada.

### §18 Facturación y SUNAT
| Requisito | Clase | Evidencia / hueco |
|---|---|---|
| Boleta, factura, nota de crédito, IGV, PDF/XML/CDR vía PSE | **B** | `lib/sunat`: adaptador Nubefact + simulado; **sin cuenta real de Nubefact probada**. |
| Nota de débito | **D** | |
| XML UBL 2.1 y firma digital propios | **D** | Hoy los delega al PSE; no se genera ni firma XML propio. |
| SIRE (RVIE/RCE), propuestas, comparación | **D** | Cero código. |

## 4. Problemas y riesgos encontrados

1. **Cambio sin publicar:** el commit `b03e90e` (enlace «Cuentas» en el menú) está en `main` local pero no en `origin/main`; producción no lo tiene.
2. **Vercel Hobby no admite uso comercial** y limita los crons a uno por día: las alertas de tiempo por WhatsApp, la pantalla de cocina en vivo y cualquier tarea de minutos exigen Vercel Pro (o sondeo desde el navegador) antes de vender.
3. **Integraciones sin verificar con cuentas reales:** Meta, Nubefact, Anthropic, Resend, Mercado Pago. Ningún módulo nuevo que dependa de ellas puede declararse «operativo».
4. **El catálogo de productos es mínimo.** Ampliarlo sin tocar tablas existentes (regla de compatibilidad) implica tablas «laterales» (`ProductDetail`, categorías) y migraciones aditivas. Es más trabajo, pero evita romper producción durante el despliegue.
5. **Fotos de menores y de productos:** requieren almacenamiento de objetos y política de privacidad (Ley 29733). Hoy no hay almacenamiento ni dependencia para ello.
6. **Carta pública y pedidos QR:** exponen rutas sin sesión; exigen identificar al establecimiento en público (slug), limitación de tasa, validación de precios solo en servidor y antiabuso.
7. **3D/«interactivo»:** no hay librería 3D instalada; añadirla exige aprobación (regla de dependencias) y presupuesto de rendimiento en móviles. Las capas de imagen (2D) no necesitan dependencias.
8. **SIRE y firma propia:** requieren credenciales SOL/API de SUNAT reales y la documentación oficial vigente; no hay forma de comprobarlos sin una cuenta autorizada. Alto riesgo de «declarar cumplido» sin pruebas.
9. **SQLite con muchos dispositivos escribiendo** (POS + cocina + mesas): Turso lo soporta, pero hay que diseñar con transacciones cortas, idempotencia y sondeo ligero; no hay RLS.
10. **Prueba de navegador intermitente:** `e2e/pickup.spec.ts:26` falló una vez en la CI del 14/12 y pasó después sin cambios. Conviene estabilizarla antes de ampliar la suite.
11. **Restauración de respaldos:** no hay evidencia en el repositorio de un ensayo de restauración de Turso; hay que hacerlo en la fase de pruebas integrales.
12. **Ramas locales antiguas** (`fase-*`) sin borrar; no es un riesgo, solo orden.

## 5. Migraciones y estado de despliegue

- Producción: 25/25 aplicadas, sin pendientes. Última: `0025_time_accounts`.
- Pendientes de aplicar: **ninguna**. Todo el plan que sigue requiere migraciones nuevas (0026 en adelante), siempre aditivas, con ensayo sobre copia de producción y autorización expresa.

## 6. Plan de ejecución propuesto

Se respeta el orden del prompt, con **ajustes marcados**. Cada fase termina con: requisitos, archivos, migración, pruebas, resultados, pendientes y riesgos; sin avanzar si falla algo crítico.

| Fase V2 | Contenido | Migración | Depende de |
|---|---|---|---|
| **V2-1 Ludoteca** | Sección «Niños próximos a terminar» en el dashboard (móvil incluido); morado de tolerancia; tarifas por bloque y reglas de redondeo; **ticket** (HTML imprimible 58/80 mm, PDF, reimpresión, QR/código); capacidad **por zona** con modo estricto/advertencia y **excepción autorizada auditada**; panel de ocupación. WhatsApp del ticket solo si hay número real. | 0026 (tablas nuevas: zonas, reglas, tickets) | Aprobar librería de PDF/QR (o generarlos sin dependencias) |
| **V2-2 Catálogo e inventario** | Categorías, foto, descripción, costo/margen, estados de disponibilidad (tablas laterales); ingredientes, recetas, descuento por receta idempotente, tipos de movimiento con motivo, proveedores y compras. | 0027 | Decisión de almacenamiento de fotos |
| **V2-3 POS, comandas, cocina y mesas** | Pedido→comanda con estados, pantalla de cocina (sondeo), impresión, mapa de mesas, dividir/unir/transferir, «para llevar», áreas en caja (cafetería, talleres…), métodos de pago configurables, retiros. Integra con las cuentas de la Fase 7. | 0028 | V2-2 |
| **V2-4 Membresías y fidelización** | *(Ajuste: va antes que la carta 3D por su valor comercial inmediato y porque reutiliza `PrepaidLedger`.)* Planes, vigencias, visitas/horas, renovación, compartir entre hermanos, descuento automático sin doble cobro, vista de vencimientos. | 0029 | — |
| **V2-5 Talleres** | Catálogo, cupos, calendario, inscripciones y pago, asistencia, observaciones y progreso (datos de menores con acceso restringido). | 0030 | V2-3 (cobro) |
| **V2-6 Carta QR y configuradores** | Carta pública por establecimiento (slug, logo, colores), pedido QR → cocina, configurador de helados/waffles/bebidas por **capas de imagen**; 3D solo si se aprueba la dependencia. No se anunciará «5D». | 0031 | V2-2, V2-3 |
| **V2-7 Portal y notificaciones** | Membresías, talleres y pagos en el portal; avisos por los canales ya existentes. | — / 0032 | V2-4, V2-5 |
| **V2-8 Seguridad y tributación** | Permisos por usuario, auditoría uniforme con valor anterior/nuevo, nota de débito; **investigación de SIRE/firma/XML con documentación oficial** y decisión sobre mantener PSE; pruebas reales solo con cuenta autorizada. | 0033 | Credenciales reales |
| **V2-9 Offline** | Informe de diseño (cola local cifrada, identificadores, conflictos) y decisión; no implementar sin aprobación. | — | — |
| **V2-10 Integrales y producción** | Multiempresa, rendimiento, seguridad, **restauración de respaldo ensayada**, móvil, validación final. | — | Todas |

**Reglas que se mantienen:** migraciones solo aditivas y con compatibilidad previa; ensayo sobre copia local de producción y OK expreso antes de aplicar; sin dependencias nuevas sin aviso; nada de simular integraciones; commit/push solo cuando lo pida.

## 7. Decisiones que necesito antes de empezar la V2-1

1. Confirmar que se **mantiene Turso/SQLite** (no se migra a PostgreSQL/Neon).
2. ¿Puedo proponer librerías para PDF y QR de tickets (o prefiere generación propia sin dependencias)?
3. Almacenamiento de fotos (V2-2): proveedor S3 compatible a elegir por usted, o diferirlo y empezar sin fotos.
4. Momento de pasar a **Vercel Pro** (necesario para comercializar y para crons frecuentes).
5. Si aprueba publicar el commit `b03e90e` (enlace «Cuentas») en `origin/main`.
