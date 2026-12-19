# PequesSaaS — Paquete de autorización para migrar producción (19/12/2026)

**Esto es preparación, no autorización.** Nada se ha aplicado en producción. Producción (`peque-sas` en Turso, código `586e33d` en Vercel) solo se ha **leído**.

## 1. Estado de preparación de la migración
| Requisito | Estado | Evidencia |
|---|---|---|
| Respaldo cifrado nuevo | ✅ | `~/peque-sas-backups/produccion/20261219T003422Z.tar.enc` (78 tablas, 342 filas, 25 migraciones); clave nueva solo en el Llavero (`peque-sas-backup-produccion-20261219T003422Z`); descifrado idéntico byte a byte; copias en claro eliminadas |
| Integridad del respaldo | ✅ | `db-backup-verify`: huellas, `integrity_check=ok`, 0 claves foráneas rotas, restauración aislada idéntica, `db-migrate` 25/25 al día |
| Punto de restauración nuevo en Turso | ✅ | `peques-pitr-12190035` (copia de `peque-sas` a las 00:30:11 UTC del 19/12): validada como producción (25 migraciones, `9089afaa…`, integridad ok), idéntica a producción (75 tablas; 3 de actividad excluidas). Plan *starter* (gratis): ventana PITR **24 h** |
| Checksums y orden de las 9 migraciones | ✅ | verificación previa oficial: las 9 migraciones **y sus reversiones** = manifiesto aprobado; producción con **exactamente** las 25 migraciones y sus checksums; ninguna de las 52 tablas nuevas existe; contenido igual al respaldo recién hecho |
| Simulacro de la aplicación en producción (no escribe) | ✅ | orden 0026 → … → 0034; avisos de lo que toca de lo existente (0028 y 0034: disparadores de `AccountLine`) |
| Código desplegado (`586e33d`) compatible con el esquema resultante (34) | ✅ | integración **287/287**, navegador **81/81** sobre una base nueva con las 34 migraciones |
| Código nuevo con el esquema de 34 | ✅ | unitarias **780/780**, integración **386/386**, navegador **132/132** |
| Ensayo en Turso real (base temporal de desarrollo) | ✅ | aplicación guiada de las 9 (0,16–0,17 s cada una), verificación posterior 34/34 (`baf7cec6…`), reversión guiada hasta `9089afaa…` |
| Latencia Vercel → Turso (medida HOY, solo GET) | ✅ | comparando `/api/health` (consulta) con una función de la misma región que responde 401 sin consultar: **0–11 ms** por consulta. Los ~130 ms del ensayo eran la distancia de este equipo a Virginia |
| Procedimiento de recuperación | ✅ | §4; restauración del respaldo probada en Turso por archivo (3 s) y por volcado (2,1 s), ambas idénticas |
| Ventana de mantenimiento y aviso al personal | ✅ preparado | §3.0 y `docs/RUNBOOK_APLICACION_PRODUCCION.md` |
| `/api/health` de producción | ✅ | 200, base conectada, 0 errores de entorno, 25/25 |

## 2. Riesgos pendientes
| # | Riesgo | Nivel | Mitigación |
|---|---|---|---|
| 1 | La ventana PITR es de **24 h**: `peques-pitr-12190035` deja de cubrir pasado ese plazo | Medio | Migrar dentro de 24 h o rehacer respaldo + punto de restauración (1 comando cada uno) justo antes |
| 2 | La 0028 y la 0034 reemplazan disparadores de `AccountLine` (tabla en uso) | Bajo | Probado: el código actual sigue funcionando (287+81); reversión exacta probada |
| 3 | Concurrencia con latencia alta: transacciones en cola y cancelación de transacciones **inactivas > ~10 s** en Turso | Bajo en producción | Medido: 0–11 ms desde Vercel; el código no deja transacciones inactivas; «Carta de ejemplo» ya agrupada (16 peticiones) |
| 4 | Reversión de **esquema** tras usar lo nuevo borra datos | Medio | No usarla; reversión de **código** (despliegue anterior) es segura; la herramienta de esquema se niega si hay datos |
| 5 | Custodia: si se pierde el Llavero, los respaldos cifrados son irrecuperables | Medio | Copiar las 2 claves a tu gestor y los `.tar.enc` fuera del equipo (tarea tuya) |
| 6 | Vercel **Hobby no admite uso comercial** (ya identificado) | Alto para vender | Pasar a Pro antes del primer cliente de pago (contratación: decisión tuya) |
| 7 | Integraciones externas sin cuenta real (WhatsApp, Anthropic, Nubefact, Mercado Pago, Resend, S3/R2) | Según uso | Siguen desactivadas; no bloquean la migración |

## 3. Comandos exactos (no ejecutados)
Desde `~/peque-sas-v2-7` (rama `v2-10-integracion`, árbol limpio). `P="/Users/pooljosueinfantasquispe/peque sas/.env.prod.local"`. `SHA=$(git rev-parse --short HEAD)`.
### 3.0 Ventana y aviso
- Ventana propuesta: fuera del horario de atención (Lima), **90 min**, sin eventos ese día; congelación de despliegues y variables desde 1 h antes.
- Aviso (≥ 24 h antes): «El [día] entre las [hora] y las [hora] haremos una actualización de PequesSaaS. No se espera interrupción. Si ves algo raro (pantalla en blanco, un cobro que no se guarda), avisa enseguida a [contacto] y anota la hora. Evita cerrar caja en esa franja.» Inicio / fin / incidencia: plantillas en el runbook §9.
### 3.1 Antes (solo lectura)
```bash
node --env-file="$P" scripts/prod-preflight.mjs --phase=pre --expect-commit=$SHA --health-url=https://peque-sas.vercel.app
# si han pasado > 24 h desde el último punto de restauración o hubo actividad: respaldo + punto nuevos
node --env-file="$P" scripts/db-backup.mjs ~/peque-sas-backups/produccion && node scripts/db-backup-verify.mjs ~/peque-sas-backups/produccion/<fecha> --migrations-upto=0025_time_accounts   # + cifrado (runbook §4)
PROD_ENV="$P" scripts/turso-cloud-drill.sh peque-sas pitr
node --env-file="$P" scripts/db-apply-guarded.mjs --health-url=https://peque-sas.vercel.app            # simulacro: no escribe
```
### 3.2 Aplicación (SOLO con tu autorización expresa)
```bash
export CONFIRM_PRODUCTION_MIGRATION="APLICAR 0026-0034 $SHA"
node --env-file="$P" scripts/db-apply-guarded.mjs --execute --health-url=https://peque-sas.vercel.app
unset CONFIRM_PRODUCTION_MIGRATION
```
### 3.3 Después (solo lectura)
```bash
node --env-file="$P" scripts/prod-preflight.mjs --phase=post --expect-commit=$SHA --health-url=https://peque-sas.vercel.app   # 34 migraciones, 130 tablas, huella baf7cec6…, integridad, claves foráneas, /api/health 34
node scripts/db-compare.mjs --a="file:<backup.db descifrado del paso 3.1>" --b="<URL de peque-sas>" --b-token-env=TOK_PROD --ignore=LoginAttempt,AuditLog,ImpersonationEvent   # datos anteriores intactos (las 78 tablas previas)
node --env-file="$P" scripts/db-rollback-check.mjs                    # esperado: reversión segura (tablas nuevas vacías)
node scripts/measure-vercel-db-latency.mjs https://peque-sas.vercel.app /api/cron/billing 25   # latencia real Vercel→Turso
```
Y humo manual con el código actual: entrar, panel, ludoteca en vivo, caja, familias. **Sin desplegar el código nuevo** (autorización aparte).

## 4. Procedimiento de recuperación
1. **Durante:** si una migración falla, su lote se revierte solo (probado); la herramienta se detiene y la base queda con las anteriores aplicadas; el código actual funciona con cualquier estado intermedio.
2. **Después, si algo va mal con el código actual:** no tocar el esquema; diagnosticar (`/api/health`, logs).
3. **Si hiciera falta quitar el esquema** (solo con tablas nuevas vacías): `CONFIRM_PRODUCTION_ROLLBACK="REVERTIR hasta 0026_ludoteca_v2" node --env-file="$P" scripts/db-rollback-guarded.mjs --to=0026_ludoteca_v2 --execute` (se niega si perdería datos; vuelve a `9089afaa…`).
4. **Pérdida o corrupción de datos:** restaurar a una base **nueva** desde `peques-pitr-12190035` (o un PITR al instante deseado dentro de 24 h, o el respaldo cifrado con `--from-file`), verificar con `db-compare`/`prod-preflight`, y **tú** cambias `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` de Production en Vercel y redespliegas. La base original nunca se sobrescribe. Detalle: `docs/RECUPERACION_TURSO.md`, `docs/REVERSIBILIDAD.md`.

## 5. Matriz completa de funcionalidades
Leyenda — **Pruebas**: U unitarias · I integración · N navegador · T Turso real. **Prod. hoy**: lo que corre en `586e33d`. **Listo prod.**: ✅ ya operativo · 🔜 tras migrar **y** desplegar el código nuevo (autorización aparte) · ⛔ no. **Dispositivo**: requiere prueba en dispositivos reales.
| Área | Funcionalidad | Implementado | Pruebas | Integrado | Prod. hoy | Listo prod. | Externo | Dispositivo |
|---|---|---|---|---|---|---|---|---|
| Base | Multi-tenant, auth, RBAC, módulos por cliente, 403 real | Sí | U I N | Sí | Sí | ✅ | — | — |
| Base | Permisos **por usuario** y auditoría con valores (V2-8) | Sí | U I N T | Sí | No | 🔜 | — | — |
| Base | Endurecimiento del disparador de cargos (0034) | Sí | U I | Sí | No | 🔜 (con la migración) | — | — |
| Núcleo | Dashboard, familias, menores, alergias, autorizados, importación CSV | Sí | U I N | Sí | Sí | ✅ | — | — |
| Núcleo | Trabajadores, horarios básicos | Sí | U I | Sí | Sí | ✅ | — | — |
| Ludoteca | Ingreso/salida, pulseras, **cronómetro por marcas de tiempo**, semáforo, tarifas, ampliar tiempo | Sí | U I N | Sí | Sí | ✅ | — | Tablet de recepción (recomendado) |
| Ludoteca | Retiro verificado, bitácora inmutable, incidencias | Sí | U I N | Sí | Sí | ✅ (avisos por WhatsApp ⛔) | Meta | — |
| Ludoteca | **Aforo** por zonas y horario, excepciones autorizadas, tickets, excedentes (V2-1) | Sí | U I N T | Sí | No | 🔜 | — | Impresora de tickets (no probada) |
| Ludoteca | Cuponeras prepago, cuentas de consumo | Sí | U I N | Sí | Sí | ✅ | — | — |
| Guardería | Matrícula, ficha médica, asistencia, **tardanzas**, mensualidades | Sí | U I N | Sí | Sí | ✅ | — | — |
| Guardería | Pizarra táctil (Teacher Board), reportes diarios | Sí | U I N | Sí | Sí | ✅ | — | **Tablets/iPad reales: no probado** |
| Guardería | Fotografías a padres | **Solo el consentimiento**; envío de fotos **no implementado** | — | — | — | ⛔ | S3/R2 | — |
| Reservas | Calendario, disponibilidad real, capacidad, bloqueos, adelantos y saldos, estados | Sí | U I N | Sí | Sí | ✅ | — | — |
| Reservas | **Cumpleaños/eventos**: paquetes, extras, kits con inventario, personal, hoja de producción, devoluciones | Sí | U I N | Sí | Sí | ✅ | — | — |
| Reservas | Recordatorios y confirmaciones por WhatsApp | Sí (código) | U I (dobles) | Sí | Sí | ⛔ | Meta | — |
| Membresías | Planes, saldos de visitas/horas/crédito, cobro, renovación manual, recompensas (V2-4) | Sí | U I N T | Sí | No | 🔜 | — | — |
| Membresías | Renovación **automática** y avisos | **No** | — | — | — | ⛔ | — | — |
| Cafetería | Catálogo, categorías, **recetas**, compras, proveedores, costos y márgenes (V2-2) | Sí | U I N T | Sí | No | 🔜 | — | — |
| Cafetería | Fotos de productos | Sí (código) | N (S3 simulado) | Sí | No | ⛔ | **S3/R2 sin contratar** | — |
| Inventario | Movimientos, alertas, descuento único por receta, concurrencia | Sí | U I N | Sí | Parcial (V1) | 🔜 | — | — |
| Caja | Turnos, arqueo, sencillo, diferencia, descuadre (V1) | Sí | U I N | Sí | Sí | ✅ (alerta por WhatsApp ⛔) | Meta | — |
| POS | **Caja por áreas**, medios de pago configurables, pagos mixtos, retiros, devoluciones (V2-3) | Sí | U I N T | Sí | No | 🔜 | — | — |
| POS | **Comandas, cocina, mesas** (mapa por estados), dividir/unir/transferir cuentas | Sí | U I N T | Sí | No | 🔜 | — | Pantalla de cocina (tablet) recomendada |
| POS | Impresión de comandas | Página para imprimir desde el navegador | N | Sí | No | 🔜 | — | **Impresora real: no probada; sin ESC/POS directo** |
| Carta | **Carta QR** y pedidos desde el celular (V2-6) | Sí | U I N T | Sí | No | 🔜 | — | **Celulares reales: no probado** |
| Carta | **Food Experience** (configuradores, vista 3D con `three`, alternativa 2,5D) | Sí | U I N | Sí | No | 🔜 | — | **Móviles/tablets reales: no probado (riesgo de rendimiento)** |
| Carta | «Cargar carta de ejemplo» agrupada (16 peticiones) | Sí | U I | Sí | No | 🔜 | — | — |
| Talleres | Horarios, cupos, calendario, inscripciones con cobro, lista de espera, asistencia, progreso (V2-5) | Sí | U I N T | Sí | No | 🔜 | — | — |
| Portal padres | Acceso por código, solo menores vinculados (V1) | Sí | U I N | Sí | Sí | ✅ | — | — |
| Portal padres | Membresías, talleres, pagos pendientes y avisos por menor (V2-7) | Sí | U I N T | Sí | No | 🔜 | — | — |
| WhatsApp | Cliente Meta, webhook con firma, plantillas, inbox 3 paneles | Sí | U I (dobles) | Sí | Sí | ⛔ | **Meta (sin número conectado)** | — |
| Chatbot | Bot con datos reales, pausa por conversación, apagado global | Sí | U I (dobles) | Sí | Sí | ⛔ | **Anthropic (sin clave)** | — |
| Automatizaciones | 7 reglas + avisos de retiro/incidencias | Sí | U I | Sí | Sí | ⛔ (envíos) | Meta | — |
| Marketing | Cupones, puntos, segmentos, campañas, consentimiento | Sí | U I N | Sí | Sí | ✅ (envío de campañas ⛔) | Meta | — |
| Reportes | Ingresos/egresos/utilidad, exportación CSV/PDF | Sí | U I N | Sí | Sí | ✅ | — | — |
| Reportes | Reportes por áreas del POS | Sí | U I | Sí | No | 🔜 | — | — |
| SaaS | Planes, suscripciones, cobro manual Yape/Plin; SuperAdmin, demos, modo soporte | Sí | U I N | Sí | Sí | ✅ | — | — |
| SaaS | Cobro automático (Mercado Pago) | Sí (código) | U I (dobles) | Sí | Sí | ⛔ | **Mercado Pago** | — |
| SaaS | Invitaciones por correo | Sí (código) | U I | Sí | Sí | ⛔ (se comparten por enlace) | **Resend** | — |
| SUNAT | Boletas, facturas, notas de crédito, IGV, DNI/RUC, PDF/XML, estados | Sí | U I (adaptador simulado) | Sí | Sí | ⛔ (real) | **PSE Nubefact sin verificar** | — |
| SUNAT | **Nota de débito** | **No** (requiere reconstruir `SunatDocument`) | — | — | — | ⛔ | Nubefact | — |
| SUNAT | **SIRE** | **No** (solo investigación) | — | — | — | ⛔ | SUNAT | — |
| SUNAT | Firma digital | Delegada al PSE (no implementada aquí) | — | — | — | ⛔ | PSE | — |
| Sin internet | PWA instalable | Sí | N | Sí | Sí | ✅ | — | Instalación en móvil real (recomendado) |
| Sin internet | **Operación sin conexión** | **No** (solo informe; cobros y caja sin conexión **prohibidos** por decisión) | — | — | — | ⛔ | — | — |
| Privacidad | Consentimientos, acceso restringido, credenciales cifradas, auditoría | Sí | U I | Sí | Sí | ✅ | — | — |
| Privacidad | Política de retención y gestión de solicitudes de titulares (Ley 29733) | Parcial (exportación y borrado de demos) | U I | Sí | Sí | ⛔ (sin revisión legal) | Asesoría legal | — |

## 6. Requisitos para declarar PequesSaaS terminado
1. **Migrar** 0026–0034 en producción con el procedimiento (autorización 1) y superar la verificación posterior.
2. **Desplegar** el código nuevo (autorización 2, aparte) y verificar en producción: `/api/health` 34/34, rutas por rol, crons, logs.
3. **Pruebas en dispositivos reales**: carta QR y Food Experience en celulares (gama media), pizarra en tablet, pantalla de cocina, impresión de comandas/tickets.
4. **Integraciones externas** que se quieran vender, cada una con cuenta real y prueba real: WhatsApp (Meta), chatbot (Anthropic), SUNAT (Nubefact: emisión, aceptación y consulta), cobro automático (Mercado Pago), correo (Resend), fotos (S3/R2).
5. **Comercial/legal**: Vercel Pro antes del primer cliente de pago; revisión legal de privacidad (Ley 29733), política de retención y atención de solicitudes.
6. **Custodia**: claves de respaldo en gestor y respaldo fuera del equipo.
Fuera de alcance acordado (no se implementan sin nueva decisión): nota de débito, SIRE, firma propia, operación sin conexión, renovación automática de membresías, envío de fotos de guardería.

## 7. Recomendación
**GO técnico para AUTORIZAR LA MIGRACIÓN** (solo §3.2), dentro de las 24 h del punto de restauración `peques-pitr-12190035` o rehaciéndolo antes, con la ventana y el aviso preparados.
**NO-GO todavía para declarar el producto terminado y para desplegar el código nuevo**: falta §6.2–6.5 (pruebas en dispositivos reales, integraciones externas y decisiones comerciales/legales). El despliegue requiere su propia autorización tras la verificación posterior a la migración.
