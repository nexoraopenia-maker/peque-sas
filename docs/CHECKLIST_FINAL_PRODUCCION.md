# Checklist final antes de autorizar la aplicación en producción (18–19/12/2026)

**Este documento no autoriza nada.** Aplicar las migraciones y desplegar el código son dos autorizaciones expresas e independientes del propietario.

## A. Evidencias
| # | Verificación | Resultado | Evidencia |
|---|---|---|---|
| 1 | Migraciones exactas (9: 0026–0034), 0028 intacta | ✅ | `docs/evidencia/migraciones-esperadas.json` + prueba permanente; 0028 `74b5892b…` |
| 2 | 0034 (endurecimiento, opción C) con reversión | ✅ | `docs/MIGRACION_0034.md`; 60 pruebas de disparador, 9/9 aplicación; revertir devuelve `d2b46d71…` |
| 3 | «Carta de ejemplo» agrupada | ✅ | 669 → 16 peticiones; 4 996 → 171 ms; mismo resultado fila por fila (`docs/MITIGACION_CARTA_EJEMPLO.md`); sin tocar `maxDuration` (Vercel: Fluid compute, 300 s) |
| 4 | Código local | ✅ | tsc, ESLint, `prisma validate`, build; unitarias **780/780**; integración **386/386** y navegador **132/132** sobre una base nueva con las 34 migraciones |
| 5 | **Turso Cloud real — aplicación de las 9 migraciones** | ✅ | base de desarrollo temporal: aplicación guiada 0,16–0,17 s por migración, verificación posterior 34/34 con huella `baf7cec6…`, reversión guiada hasta `9089afaa…`, control de reversión seguro |
| 6 | **Turso Cloud real — suite de integración** | ⚠️ explicada | 1.ª corrida completa: **316 aprobadas · 70 fallidas · 16 omitidas** (402). Clasificación en §B. Los 4 archivos afectados por mi entorno de pruebas, repetidos con el entorno correcto: **47/47**. Registros completos: `~/peque-sas-backups/ensayos/turso-suite-20261218T231345Z.log` y `…20261219T001732Z.log` |
| 7 | Transacciones HTTP de Turso (investigadas) | ✅ medido | latencia desde este equipo: mediana 123–173 ms (picos 0,5–0,8 s); una transacción **inactiva** se cancela entre **8 y 12 s** («stream idle» / HTTP 404); una transacción **activa** de 45 s (233 sentencias) funciona. Herramientas corregidas para leer en un solo lote |
| 8 | **Punto de restauración propio de Turso** | ✅ | `peques-pitr-12182155` (copia de `peque-sas` a las 21:50:06 UTC): 25 migraciones, `9089afaa…`, integridad ok; idéntico a producción (75 tablas; 3 de actividad excluidas). Plan **starter** (gratuito, excedentes desactivados): ventana de recuperación **24 h** |
| 9 | **Restauración del respaldo propio en Turso** | ✅ | (a) `--from-file`: 3 s; (b) volcado SQL por el protocolo de la aplicación: 2,1 s. En ambas: **78 tablas y 342 filas idénticas** (huella por tabla), `integrity_check=ok`, 0 claves foráneas rotas, 25 migraciones con checksum real, esquema de producción. Ambas bases **destruidas** |
| 10 | Producción intacta | ✅ | `peque-sas`: 25 migraciones, `9089afaa…`, integridad ok, `/api/health` 200 con 25/25 y 0 errores de entorno (solo lecturas) |
| 11 | Custodia de la clave del respaldo | ✅ | solo en el Llavero; 0 coincidencias en repositorio, historial de git, registros, transcripciones y shell (`docs/CUSTODIA_CLAVE_RESPALDO.md`) |
| 12 | Procedimiento, ventana, aviso, criterios de parada, recuperación | ✅ | `docs/RUNBOOK_APLICACION_PRODUCCION.md`, `docs/REVERSIBILIDAD.md`, `docs/HERRAMIENTAS_OPERATIVAS.md` |
| 13 | Bases de Turso al terminar | ✅ | `gym-sas`, `gym-sas-staging`, `peque-sas`, `peques-pitr-12182155` (las temporales, destruidas) |

## B. Clasificación de los 70 fallos de la suite en Turso real (+2 de limpieza a nivel de archivo)
| Causa | Nº | Clasificación | Evidencia |
|---|---|---|---|
| Pruebas que superan 5 s (límite por defecto de vitest) con ~150 ms y picos de 0,8 s por consulta | 36 | **Red** (latencia desde este equipo) | mensaje `Test timed out in 5000ms` |
| Concurrencia: ventas/confirmaciones/reservas simultáneas que terminan rechazadas por espera (no por la regla de negocio); «Unable to start a transaction in the given time» (espera máx. 10 s) | 5 | **Red** + cola de transacciones del adaptador | sin datos incoherentes: lo rechazado no se aplicó |
| Panel en 6,5 s (> 4 s de la prueba de rendimiento) | 1 | **Red** | muchas consultas × latencia |
| `ECONNRESET` | 1 | **Red** | conexión cortada |
| Faltaban `AUTH_SECRET`/`APP_URL`/`CRON_SECRET` en el entorno de la prueba (onboarding 10, SUNAT 13, planes 2, módulos 1) | 26 | **Herramienta de pruebas** (mía) | repetidos con el entorno correcto: **47/47** |
| Limpieza bloqueada por filas que dejaron pruebas anteriores que vencieron; un recuento con una fila de más (importación) tras una prueba que venció | 3 | **Consecuencia** de los vencimientos (infraestructura de pruebas) | aparece solo tras los vencimientos del mismo archivo |
| **Producto** | **0 demostrados** | — | — |
Matiz honesto: la latencia de producción (Vercel `iad1` ↔ Turso `aws-us-east-1`, misma región) **no se ha medido**; se espera de pocos ms, pero con latencias como las de este equipo las operaciones concurrentes largas fallarían por espera.

## C. Riesgos pendientes
1. **Latencia real Vercel ↔ Turso sin medir** (no se puede sin desplegar). Mitigación: tras migrar, medir el tiempo de `/api/health` y de pantallas clave con el código actual antes de desplegar el nuevo.
2. **Ventana de PITR de 24 h** (plan starter): el punto `peques-pitr-12182155` deja de ser útil como PITR al día siguiente; hay que crear uno nuevo (`scripts/turso-cloud-drill.sh peque-sas pitr`) y un respaldo cifrado nuevo **inmediatamente antes** de migrar.
3. **Concurrencia con latencia alta**: transacciones en cola (espera máx. 10 s) y cancelación de transacciones inactivas > ~10 s. En la región de producción no se espera, pero no está medido.
4. La cuenta de Turso muestra «locations 4/3 (133 %)» por bases de otros proyectos: informativo; no impidió crear bases.
5. Propietario: copiar la clave del respaldo a tu gestor y una copia del `.tar.enc` fuera del equipo; prueba manual de la vista 3D en móviles; aviso al personal.
6. Integraciones externas (WhatsApp, SUNAT/Nubefact, pagos, fotos) siguen sin verificar con cuentas reales (desactivadas).

## D. Dictamen
**GO técnico para SOLICITAR la autorización de aplicar las 9 migraciones** en producción con el procedimiento del runbook, **condicionado a**: (1) respaldo cifrado nuevo y punto de restauración de Turso nuevo inmediatamente antes; (2) ventana de mantenimiento con aviso al personal; (3) criterios de parada del runbook.
**Despliegue del código nuevo: NO-GO todavía** hasta medir la latencia real desde Vercel tras migrar (riesgo C.1) y la prueba manual de la vista 3D; requiere su propia autorización.
Un GO técnico **no** es una autorización.
