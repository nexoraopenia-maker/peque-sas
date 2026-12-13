# Automatizaciones (Fase 5)

Estado: **implementadas y probadas con dobles de prueba** (Meta y Resend simulados en las pruebas). **No están operativas con clientes reales** hasta que
(1) se aplique la migración 0021 en producción, (2) un establecimiento conecte WhatsApp y tenga plantillas aprobadas por Meta, y (3) se verifique un envío
real. No se declara ninguna integración externa como operativa sin esa verificación.

## Reglas

Todas están **apagadas por defecto** (sin fila en `AutomationRule` = apagada) y las configura solo el **propietario** en `/settings/automations`
(permiso `automations:manage`; exige el módulo Automatizaciones, que a su vez requiere WhatsApp, y los módulos propios de cada regla).

| Regla | Cuándo | Módulos | Quién recibe |
|---|---|---|---|
| `ENTRY_EXIT_NOTICE` aviso de ingreso/salida | al registrar el hecho (`after()`, sin cron) | Ludoteca o Guardería | apoderados con teléfono (máx. 2) — aviso operativo |
| `DAILY_PARENT_REPORT` reporte diario | cron de la **tarde** | Guardería | apoderados con teléfono (máx. 2) de los menores presentes; solo registros visibles para padres |
| `TUITION_REMINDER` mensualidad | cron de la **mañana** | Guardería + Mensualidades | apoderados con teléfono (máx. 2): N días antes, el día, N días después |
| `BIRTHDAY_GREETING` cumpleaños | cron de la **mañana** | Marketing | solo con **consentimiento de marketing vigente** (mensaje comercial) |
| `POST_EVENT_SURVEY` encuesta | cron de la **mañana** (día siguiente a una reserva COMPLETED) | Reservas + Marketing | solo con consentimiento vigente; por el menor de la reserva o por el teléfono de contacto |
| `WEEKLY_OWNER_REPORT` reporte semanal | **lunes** por la mañana (semana anterior lun–dom, Lima) | Reportes | usuarios **OWNER** del establecimiento, por correo (Resend) |
| `TIME_ALERT` «faltan N minutos» | **frecuente** (ver más abajo) | Ludoteca | a elección: **apoderado** (plantilla) o **aviso interno** al teléfono del equipo |

Fase 6a (requieren la migración 0022; ver `docs/RETIRO_INCIDENTES.md`):

| Regla | Cuándo | Quién recibe |
|---|---|---|
| `PICKUP_DENIED_ALERT` alerta de retiro denegado | al registrar el intento (evento) | el propietario (teléfono de la configuración de WhatsApp) |
| `INCIDENT_ALERT` alerta de incidencia | al registrarla, desde la gravedad elegida (por omisión, grave) | el propietario; sin la descripción |
| `INCIDENT_PARENT_NOTICE` aviso al apoderado | manual: botón «Avisar por WhatsApp» en Incidencias | apoderados con teléfono (máx. 2); no cuenta lo ocurrido |

`TIME_ALERT`: en `/settings/automations` se elige el destinatario y la pantalla muestra, con la configuración vigente, quién lo recibe («APODERADO …» o
«AVISO INTERNO …» con las 3 últimas cifras del teléfono). En aviso interno el teléfono es el indicado en la regla o, si está vacío, el
«teléfono del propietario» de la configuración de WhatsApp. Solo avisa mientras faltan entre 0 (exclusivo) y N minutos (1–15, por omisión 5); un tiempo
ya excedido no genera aviso; si se **amplía** el tiempo, la sesión puede volver a avisar al acercarse el nuevo final.

## Plan de Vercel y frecuencia

Vercel **Hobby** admite cron jobs **una vez al día** con precisión de ±59 min (una expresión más frecuente hace fallar el despliegue). Por eso:

- `vercel.json` (Hobby) añade **dos** rutas diarias: `/api/cron/automations/morning` (12:00 UTC = 07:00 Lima) y `/api/cron/automations/evening`
  (22:00 UTC = 17:00 Lima). Con los 4 cron previos son **6** en total, dentro del límite por proyecto (la documentación vigente indica 100 por proyecto en
  todos los planes; una versión anterior indicaba 20 por proyecto y 2 por cuenta en Hobby — con 4 ya desplegados sin problema, 6 siguen por debajo del
  menor límite por proyecto publicado). Si Vercel rechazara el despliegue por cantidad, unificar las dos franjas en un solo endpoint con la hora de Lima
  (la lógica ya es idempotente y por franja).
- `TIME_ALERT` necesita frecuencia de minutos, por eso **no está en `vercel.json`**. La ruta `/api/cron/time-alerts` existe, está protegida con
  `CRON_SECRET` y es idempotente; `vercel.pro.json` la programa cada 5 minutos para cuando se contrate Pro. Mientras tanto se puede invocar a mano o desde un
  programador externo: `curl -H "Authorization: Bearer $CRON_SECRET" https://<dominio>/api/cron/time-alerts` (decisión del propietario; no se configura ninguno).
  Hasta entonces el semáforo en pantalla de `/playground/live` sigue avisando en pantalla.
- Las rutas de franja también se pueden invocar a mano con el `CRON_SECRET` (útil para completar lo que quedó pendiente si se agotó el tiempo).

## Garantías de diseño

- **Idempotencia**: cada aviso se reclama insertando `(tenantId, ruleKey, targetKey)` en `AutomationRun` (clave única) **antes** de enviarlo. Repetir el cron no
  duplica. Si el envío falla se libera el reclamo para reintentar; un reclamo que quedó a medias (la función murió) se retoma a los 30 min. Se depuran a los 60 días.
- **Plantillas y ventana de 24 h**: con nombre de plantilla se envía la plantilla de Meta (variables documentadas por regla en la pantalla). Sin plantilla se
  intenta texto libre, que Meta solo entrega dentro de las 24 h de la última respuesta del apoderado; si no, el aviso se **omite** con su motivo. No se simula nada.
- **Datos mínimos**: solo el primer nombre del menor; sin DNI, notas libres ni datos médicos; el reporte diario manda las incidencias al portal. Los logs no llevan datos de personas.
- **Aislamiento**: toda consulta lleva `tenantId`; los apoderados se resuelven por el vínculo menor–apoderado del mismo establecimiento. Establecimientos
  suspendidos o sin los módulos no reciben nada aunque la regla esté encendida (se revalida en cada ejecución).
- **Presupuesto de tiempo**: 50 s por ejecución; lo pendiente se informa y no se pierde ni se duplica.
- **Compatibilidad sin la migración 0021**: `automationsReady()` comprueba las tablas; sin ellas los cron responden `{ skipped: "MIGRATION_0021_PENDING" }`
  (200), los avisos de ingreso/salida no hacen nada y la pantalla muestra un aviso con los formularios deshabilitados. El panel del SuperAdmin y
  `/api/health` listan la 0021 como pendiente hasta aplicarla (`lib/db/expected-migrations.ts`).

## Operación

1. Aplicar la migración: `node --env-file=.env.prod.local scripts/db-migrate.mjs --status` y luego sin `--status` (aditiva: dos tablas nuevas).
2. Dar el módulo **Automatizaciones** (y WhatsApp) al cliente desde el panel del SuperAdmin.
3. El propietario conecta WhatsApp, crea y aprueba las plantillas en Meta (variables en el orden indicado en pantalla) y enciende las reglas que quiera.
4. Verificar con un envío real a un número propio antes de dar la regla por operativa.

Límites conocidos: máximo 300 menores/mensualidades por ejecución y regla (200 reservas); reservas sin menor ni teléfono coincidente con un apoderado con consentimiento
no reciben encuesta; no hay «cancelar suscripción» por apoderado para los avisos operativos (solo el consentimiento de marketing se puede revocar); las horas son
aproximadas en Hobby.
