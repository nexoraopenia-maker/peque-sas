# V2-1 · Ludoteca inteligente

Primera fase de la actualización integral V2 (`docs/AUDITORIA_V2.md`, §6). Rama `v2-1-ludoteca`; migración **0026** (`0026_ludoteca_v2`), aditiva, **no aplicada en producción**.

## 1. Qué había y qué se añadió

| Requisito del prompt maestro | Antes | Ahora |
|---|---|---|
| Niños, tutores, ingreso, tarifa, responsable, pulsera, historial | Implementado (Fases 2b–7) | Sin cambios |
| Cronómetro por timestamps y estados | Fase 7 | Sin cambios de lógica |
| Colores verde / amarillo / rojo / **morado** | Sin morado | **Morado** (`--tolerance`) para «excedido» (corre tiempo adicional que se cobra); rojo = tiempo agotado. Siempre con símbolo y texto |
| «NIÑOS PRÓXIMOS A TERMINAR» en el **dashboard** | Solo en `/playground/live` | Sección en el dashboard con **todos** los niños con ≤ la ventana de aviso (5 min por defecto, configurable) o ya agotados/excedidos, con cuenta regresiva **mm:ss** y sonido sin duplicar |
| Tolerancia y tiempo adicional por minuto | Fase 7 | Sin cambios |
| **Precio por bloque, redondeo y modalidad de cobro** | No existía | Regla por establecimiento: por minuto o por bloque (minutos y precio), redondeo hacia arriba / al más cercano / hacia abajo |
| **Ticket** (número, niño, responsable, ingreso, salida programada, tiempo, tarifa, tolerancia, condiciones, QR, mensaje) | No existía | Se genera **al registrar el ingreso**; vista imprimible de 58 u 80 mm, PDF, reimpresión contada y auditada, consulta desde el panel y búsqueda por código |
| Ticket por WhatsApp | No existía | Envío del PDF por la API de Meta del propio establecimiento; **no se simula** |
| Capacidad general atómica | Fase 7 y anteriores | Sin cambios de garantía; ahora la capacidad vigente puede variar por día y hora |
| **Capacidad por zona / actividad / horario / edad, horario de atención** | No existía | Zonas con capacidad y rango de edad, reglas por horario (general o por zona), horario de atención |
| **Modo estricto o solo advertir; excepción solo para autorizados, con motivo, auditada** | No existía | `STRICT`/`WARN`; permiso nuevo `capacity:override` (propietario y administrador); excepción inmutable con quién, por qué y la ocupación |
| **Panel de ocupación** | Solo «presentes / aforo» | Capacidad, dentro, disponibles, %, por zona, próximos ingresos por reservas (2 h), reservas confirmadas de hoy y alertas |

## 2. Decisiones de diseño (revisables)

- **Estados y colores.** Se conservan los 4 estados de la Fase 7. Rojo = *tiempo agotado* (ya pasó el contratado, aún dentro de la gracia); morado = *excedido* (ya corren minutos que se cobran). Con gracia 0 el rojo dura un instante y el niño pasa a morado.
- **Capacidad por horario.** Si varias reglas cubren el mismo momento rige la **menor** (la más prudente). Una regla *reemplaza* a la capacidad base mientras está vigente (puede ser mayor que la base: «fin de semana: 60»).
- **Zonas ≈ actividades.** Una «actividad» es una zona de tipo `ACTIVITY` con su propia capacidad. Las zonas no se borran: se desactivan.
- **Edad.** Se controla solo si el menor tiene fecha de nacimiento y la zona un rango; por defecto **advierte** (configurable: impedir / no controlar).
- **Modo «advertir».** El ingreso pasa, se avisa y se deja constancia en `PlayCapacityException` (motivo automático «modo de aviso»). Modo **estricto**: el ingreso se impide; solo quien tiene `capacity:override` puede autorizarlo con un motivo de 5 a 300 caracteres.
- **Garantía atómica.** Aforo general y de zona se vuelven a comprobar **en la propia sentencia SQL** (como antes), dentro de la misma transacción que crea la sesión, la zona, el ticket y la excepción; lo que se excede a propósito (excepción o modo aviso) no se hace cumplir. Probado con 8 ingresos simultáneos sobre capacidad 3 (entran 3) y 6 sobre una zona de 2 (entran 2).
- **Tiempo adicional por bloque y cuponera.** Por **minuto**, la cuponera sigue cubriendo también los minutos excedidos (como siempre). Por **bloque**, el excedente se cobra aparte: la cuponera cubre solo el tiempo contratado (evita fracciones de céntimo). La regla por defecto equivale **exactamente** al cálculo anterior (probado contra la función de la Fase 7 para cientos de combinaciones).
- **Precio del bloque.** Si no se fija, es `minutos del bloque × tarifa por minuto del plan`.
- **Ticket inmutable.** Las condiciones (tolerancia y tiempo adicional) se **congelan al emitirlo**: cambiar las reglas después no altera lo ya impreso. Lo único que cambia es el contador de impresiones; la salida programada se recalcula si se amplió el tiempo.
- **Reimpresión.** La primera impresión es el original; las siguientes salen rotuladas «REIMPRESIÓN #n» y quedan en la auditoría.
- **Apertura automática del ticket.** «Generar» el ticket es siempre automático; **abrirlo** al registrar el ingreso es una opción (apagada por defecto para no cambiar el flujo de 3 acciones de recepción). Siempre aparece el enlace «Ver / imprimir ticket».
- **QR.** Codifica solo el código del ticket (`T-000123`), nunca datos del menor. En recepción se busca por ese código (también por zona).
- **Impresoras térmicas.** Se imprime desde el navegador con `@page { size: 58|80 mm auto }` y el PDF es de ese ancho. **No** hay envío directo ESC/POS ni por USB/Bluetooth: requiere la impresora instalada en el equipo (límite documentado).
- **Dependencia nueva (única):** `qrcode-generator` **2.0.4** (exacta). Sin dependencias propias, MIT, activa desde 2014, con tipos; se usa solo para calcular la matriz y el dibujo es propio (SVG y vectores de PDF). El PDF se genera con el generador propio de `lib/reports/pdf.ts` extendido a páginas de 58/80 mm.

## 3. Base de datos (migración `0026_ludoteca_v2`, 8 tablas nuevas, 0 columnas nuevas)

`PlaygroundOverageRule`, `PlaygroundTicketSettings`, `PlaygroundTicket`, `PlayZone`, `PlaySessionZone`, `PlayCapacitySettings`, `PlayCapacityRule`, `PlayCapacityException`.
Restricciones en la base: modos y redondeo válidos, bloque 1–240 min, capacidad 0–1000, rango de edad coherente, ventana horaria `inicio < fin`, papel 58/80, motivo de la excepción de 5 a 300 caracteres, número de ticket único por establecimiento y por sesión, **ticket inmutable** (solo se actualizan contadores de impresión/envío) y **excepción inmutable** (disparadores). Claves foráneas compuestas `(tenantId, …)` hacia sesión y zona.
Borrado al convertir una demo en cuenta real: cubierto (`lib/superadmin/convert.ts` y `PURGE_COVERAGE`).

**Reversión manual** (solo si no hay datos que conservar y el código anterior está desplegado):
```sql
DROP TABLE "PlayCapacityException"; DROP TABLE "PlayCapacityRule"; DROP TABLE "PlayCapacitySettings"; DROP TABLE "PlaySessionZone";
DROP TABLE "PlayZone"; DROP TABLE "PlaygroundTicket"; DROP TABLE "PlaygroundTicketSettings"; DROP TABLE "PlaygroundOverageRule";
DELETE FROM _app_migrations WHERE name = '0026_ludoteca_v2';
```
Como la migración es aditiva, **no hace falta revertirla** para volver al código anterior.

## 4. Compatibilidad antes de migrar

Con el código nuevo y **sin** la 0026: el ingreso usa el aforo general de siempre, el cobro es por minuto, no hay tickets, el panel principal sigue funcionando (el aforo es el base) y los ajustes nuevos muestran «Falta aplicar la migración 0026». Al aplicarla se activa todo sin redeploy (la comprobación se renueva cada 30 s). Prueba por etapas: `tests/schema-compat.test.ts` («V2-1»).

## 5. Rutas y permisos

| Ruta | Permiso | Módulo |
|---|---|---|
| `/dashboard` (secciones nuevas) | `playground:use` | Ludoteca |
| `/playground/settings` | `settings:limited` (propietario, administrador) | Ludoteca |
| `/playground/tickets/[sessionId]` y `/pdf` | `playground:use` | Ludoteca |
| Autorizar una excepción de capacidad | `capacity:override` (propietario, administrador) | Ludoteca |

Todo se resuelve con el `tenantId` de la sesión; un ticket, zona o regla de otro establecimiento nunca se lee ni se modifica (probado).

## 6. Pruebas (ejecutadas)

- **Unitarias:** `overage-pure` (equivalencia con el cálculo anterior, bloque, redondeo, validación), `capacity-pure` (capacidad por horario, horario de atención, edad, decisión de ingreso, ocupación, validaciones), `ticket-pure` (código, condiciones congeladas, ancho de 58/80 mm sin desbordar, QR, PDF válido), permisos y navegación.
- **Integración (SQLite):** `remote.ludoteca-v2` — aforo y zona bajo concurrencia, excepciones (quién, motivo, ocupación; inmutables), modo aviso, regla por horario, edad y horario de atención, tickets (correlativo por establecimiento, condiciones congeladas, reimpresión, aislamiento), cobro con regla por bloque/redondeo/cuponera, ocupación y panel, ticket por WhatsApp con doble de Meta (sin configuración, sin teléfono, fuera de la ventana de 24 h, dentro de ella).
- **Compatibilidad por etapas:** código nuevo sin la 0026 y activación al aplicarla.
- **Navegador (Playwright):** panel de dashboard (mm:ss, color y texto), configuración, ingreso con zona → ticket (QR, condiciones, mensaje), impresión y reimpresión, PDF 58 y 80 mm, búsqueda por código, excepción (recepción no puede; el dueño sí, con motivo) y su registro, ocupación, regla por horario, modo aviso, horario inválido, y sin desbordes a 390 px.

## 7. Límites y pendientes (honestos)

- **WhatsApp:** el ticket solo se envía si el apoderado escribió en las últimas 24 h (Meta exige plantilla aprobada fuera de esa ventana; no hay plantilla de ticket definida). WhatsApp no está conectado en producción: **no verificado con Meta real**.
- **Logo:** el ticket muestra el **nombre comercial**; el logo requiere almacenamiento de objetos (S3 compatible), pendiente de decisión del propietario (V2-2).
- **Tiempo personalizado** (duraciones libres) y duraciones fijas: se siguen configurando como tarifas de ludoteca; no se añadió un campo libre de minutos en el ingreso.
- **Cambio de zona** después del ingreso: no implementado (la zona se elige al ingresar).
- **Escáner de QR:** el QR trae el código; hoy se busca tecleándolo o con un lector que escriba el texto. No hay lectura con cámara.
- **Alertas por WhatsApp de fin de tiempo:** siguen sin ejecutarse en Vercel Hobby (cron diario).
- **Sonido:** solo en pantallas abiertas y tras un clic (restricción de los navegadores); ahora también en el dashboard.
- **Impresión térmica directa (ESC/POS):** no incluida.
