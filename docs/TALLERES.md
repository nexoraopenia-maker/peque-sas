# V2-5 · Talleres educativos y didácticos

Quinta fase de la actualización integral V2. Rama `v2-5-talleres` (basada en `v2-4-membresias`); migración **0030** (`0030_workshops`), aditiva (6 tablas nuevas, ninguna columna nueva en tablas existentes), **solo aplicada en la base local**. Nada de esto está en producción.

## 1. Qué había y qué se añadió

| Requisito | Antes | Ahora |
|---|---|---|
| Talleres de arte, pintura, música, lectura, ciencia, robótica, manualidades, psicomotricidad, creatividad y juegos didácticos | No existían | Módulo nuevo **«Talleres»** con 11 categorías |
| Nombre, descripción, edad recomendada, objetivos, responsable, cupos, horarios, duración, precio, materiales y estado | — | Todos configurables en `/workshops/new` y editables; estados activo, en pausa y archivado (nunca se borran) |
| Inscripciones con cupo | — | Con cupo queda **inscrito**; sin cupo, en **lista de espera** (sin cobrar). El cupo lo garantiza una sola sentencia (inscripciones simultáneas no pasan del cupo) y un índice único evita inscribir dos veces al mismo niño. Aviso (no bloqueo) si la edad está fuera de lo recomendado |
| Pagos | — | Inscripción cobrada en caja con **medios de pago configurables** (área **Talleres**, comprobante electrónico opcional) o con pago pendiente que se cobra después; visita suelta con su propio precio |
| Calendario | — | Horario semanal por taller → **generación de sesiones** (sin duplicar al repetir), sesiones extra, cancelación con motivo y **calendario mensual** |
| Control de asistencia | — | Por sesión y niño (asistió, faltó, justificada) con nota; desde el día de la sesión; corregible; alertas médicas del niño visibles al docente |
| Actividades realizadas y observaciones | — | Se registran al **terminar la sesión** y se pueden corregir después |
| Seguimiento del progreso | — | Notas por niño con calificación opcional (1 a 5) e indicación de si los padres pueden verlas; inmutables |
| Historial de participación | — | Ficha por niño (`/workshops/child/…`): inscripciones, asistencia con las actividades de cada sesión y notas de progreso |
| Padres consultan solo lo autorizado | — | El modelo marca qué notas son visibles para los padres; la pantalla del portal llega en la V2-7 (hoy no se expone nada) |
| Protección de datos de menores | — | Aislamiento por establecimiento; la **docente solo ve los talleres que tiene asignados** (talleres, sesiones, asistencia, historial y progreso); sin datos de menores en direcciones |

## 2. Decisiones de diseño

- **Una inscripción es al taller** (la serie de sesiones) y la asistencia es por sesión; una **visita suelta** es un niño sin inscripción que asiste a una sesión (si el taller fija precio de visita suelta). Cupo de una sesión = cupos del taller − inscritos activos − visitas sueltas, garantizado en una sola sentencia.
- **Cancelar una inscripción** exige motivo, queda registrada, no se reactiva (un disparador lo impide) y **avanza la lista de espera** por orden de llegada; subir el cupo del taller también la avanza. El dinero cobrado se devuelve desde Caja con su devolución (no se reembolsa automáticamente).
- **Sesiones cerradas son definitivas**: una sesión terminada o cancelada no cambia fecha, hora, cupo ni estado (disparador); solo se corrigen sus notas.
- **Ventas:** tipo de venta nuevo `WORKSHOP` y renglón `WORKSHOP_ENROLLMENT` (valores nuevos del esquema de Prisma; la columna es texto, no hay cambio en la base) → área **Talleres** en la caja central y en los reportes.
- **Módulo «Talleres»** (sin dependencias): `workshops:manage` (propietario y administrador), `workshops:enroll` (+ recepción) y `workshops:run` (+ docentes: asistencia y notas).

## 3. Base de datos (0030, solo local)

`Workshop`, `WorkshopSlot`, `WorkshopSession`, `WorkshopEnrollment`, `WorkshopAttendance` y `WorkshopProgress`, con `CHECK` (cupos, duración, rango de edad, horas, estados, motivo al cancelar, pago coherente), claves únicas (horario, sesión por taller/fecha/hora, una asistencia por niño y sesión, **una inscripción abierta por niño y taller** como índice parcial), claves foráneas compuestas por establecimiento y disparadores (progreso inmutable, la inscripción no cambia de niño ni de taller, cancelada es final, sesión cerrada es final, sin asistencia en sesiones canceladas). `rollback.sql` incluido.

## 4. Verificación

Ver el informe de la fase. Pruebas: unitarias (validaciones, edades, horarios, planificación de sesiones, progreso), de integración (`tests/remote.workshops.test.ts`: alta y aislamiento, docente con alcance propio, sesiones sin duplicar, inscripción con cobro en el área Talleres, lista de espera, **5 inscripciones simultáneas por 2 cupos**, cancelación con promoción, subir cupo, asistencia con sus reglas, terminar sesión, progreso inmutable, **visitas sueltas simultáneas** por el último cupo, búsqueda, aviso por edad y reporte de caja), compatibilidad por etapas (0029 sin 0030 → con 0030) y de navegador (`e2e/workshops.spec.ts`).

## 5. Qué no está hecho / límites

- **Paquetes de talleres** (varias sesiones por membresía): la inscripción se cobra por taller o por visita suelta; descontar sesiones de un paquete de la V2-4 no está implementado.
- **Recordatorios por WhatsApp** de las sesiones: no se envían (requieren plantillas de Meta aprobadas, sin cuenta real verificada).
- **Vista de padres:** V2-7.
- **Cobro mensual** de talleres que se pagan cada mes: hoy es un precio por inscripción (se cobra otra inscripción para el mes siguiente).
- **Rendimiento con volúmenes reales:** no medido.
