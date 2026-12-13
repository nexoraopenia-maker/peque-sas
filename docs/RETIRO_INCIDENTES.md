# Retiro e incidencias (Fase 6a)

Estado: **implementado y probado** (unitarias, integración, compatibilidad sin migrar y navegador). La migración **0022 NO está aplicada en producción**:
hasta que se aplique, todo lo anterior sigue funcionando y lo nuevo que depende de ella explica qué falta (ver «Compatibilidad»). Los avisos por
WhatsApp están probados con dobles de Meta; no están operativos con clientes reales hasta verificar un envío real con plantilla aprobada.

## Control de retiro

Al dar salida a un menor (ludoteca: «Cobrar y dar salida»; guardería: «Salida»):

1. **Quién puede retirar** (lista blanca por menor): apoderado con permiso de recoger o persona autorizada **activa y vigente** (si tiene fecha de
   vigencia, vale hasta el final de ese día, hora de Lima). Una persona vencida, revocada o de otro establecimiento se rechaza en el servidor.
2. **Verificación del documento** (sin fotos ni documentos escaneados):
   - Persona **autorizada con DNI registrado**: se teclean los **últimos dígitos** (mínimo 3) y deben coincidir; marcar la casilla no basta.
   - Persona autorizada **sin DNI registrado**: el personal marca «Verifiqué su documento».
   - **Apoderado**: opcional; si teclea dígitos y no coinciden, se rechaza.
   - Los dígitos tecleados se comparan y se **descartan**: solo se guarda el método (`DNI_PARTIAL`, `MANUAL` o `NONE`).
3. **Retiro denegado**: persona no autorizada, autorización vencida o DNI que no coincide → no se entrega y queda registrado. El personal también puede registrar
   «Retiro no autorizado» a mano (quién intentó y qué ocurrió); el menor sigue en el centro.
4. **Bitácora de retiros** (`PickupEvent`, visible en `/incidents`): cada entrega y cada intento denegado, con quién lo registró y cuándo. **No se puede modificar**
   (disparador `BEFORE UPDATE`). La entrega de ludoteca se guarda **en la misma transacción** que el cobro y la de guardería en la misma que la salida.
5. **Quién puede recoger** (ficha de familia): el propietario, administrador y recepción cambian el permiso de recoger de cada apoderado y la vigencia de cada
   persona autorizada (`families:write`; el docente solo ve).

Alerta opcional al propietario: regla **«Alerta de retiro denegado»** (apagada por defecto) → WhatsApp al «teléfono del propietario» de la configuración de WhatsApp.

## Incidencias

`/incidents` reúne las de ludoteca y guardería (cada tipo solo si el usuario tiene su permiso **y** el establecimiento su módulo). Cada incidencia tiene:

- **Gravedad** (leve / media / grave), que se elige al registrarla y se puede corregir.
- **Aviso al apoderado con registro de quién y cuándo**: «Ya avisé al apoderado» (llamada o en persona) o «Avisar por WhatsApp» (regla **«Aviso de incidencia al apoderado»**, apagada
  por defecto; exige Automatizaciones y plantilla/ventana de 24 h). El mensaje **no cuenta lo ocurrido**: invita a llamar o a ver el portal. Es idempotente por apoderado.
- **Edición con historial**: al corregir la descripción se guarda antes la versión anterior (`IncidentRevision`, inmutable). **Nunca se borra** una incidencia.
- **Seguimiento** libre y filtros (gravedad, sin aviso, tipo).
- Alerta opcional al propietario: regla **«Alerta de incidencia al propietario»** (apagada; desde la gravedad elegida, por omisión solo grave). No incluye la descripción.

La auditoría registra cada acción **sin el texto de la incidencia** (dato de un menor).

## Base de datos (migración 0022, aditiva)

Tablas nuevas: `PickupEvent`, `AuthorizedPickupValidity`, `IncidentDetail`, `IncidentRevision`. **No se añaden columnas a tablas existentes** (si se hiciera, Prisma
seleccionaría columnas inexistentes y fallarían todas las consultas anteriores a la migración). Se reconstruye `AutomationRule` (SQLite no permite cambiar un `CHECK`)
copiando todas sus filas para admitir las 3 reglas nuevas. `PickupEvent` e `IncidentRevision` bloquean `UPDATE`; no bloquean `DELETE` (como `PrepaidLedger`) para
permitir el borrado administrativo de un establecimiento y la conversión de demos, que ahora también limpia estas tablas.

## Compatibilidad sin la migración 0022

| Función | Sin la 0022 |
|---|---|
| Salida de ludoteca y guardería | **Funciona**; la verificación del documento **sí se exige** (no depende de la base). No se escribe la bitácora. |
| Vigencia de personas autorizadas | Nadie pudo fijarla: se ignora. La pantalla de familias avisa al intentar fijarla. |
| Incidencias | Se listan como «Leve» y sin aviso registrado; editar, avisar, la gravedad al crear y la bitácora explican que falta la migración. |
| Reglas nuevas | La pantalla de automatizaciones las muestra con «Requiere la migración 0022» y no deja encenderlas. |
| Alertas al propietario | No hacen nada ni fallan. |
| Panel del SuperAdmin y `/api/health` | Listan la 0022 como pendiente. |

Aplicar: `node --env-file=.env.prod.local scripts/db-migrate.mjs --status` y luego sin `--status` (solo con autorización).

## Límites conocidos
- La verificación es del personal (compara el documento que le muestran); no hay fotos ni lectura del documento.
- Un apoderado sin DNI registrado no puede verificarse por dígitos (la verificación es opcional para apoderados).
- «Retiro no autorizado» se registra a mano; el sistema no detecta por sí solo intentos fuera del formulario de salida.
- Las incidencias antiguas no tienen gravedad guardada: se muestran como «Leve» hasta que alguien la corrija.
- Los apoderados ven las incidencias en el portal como antes; la gravedad y el seguimiento son internos.
