# Informe final — resultados, riesgos y recomendación GO / NO-GO (18/12/2026)

**Producción no se ha tocado:** sin migraciones, sin escrituras, sin push ni publicación de ramas, sin despliegue, sin variables de Vercel modificadas, sin recursos creados en Turso. Solo lecturas autorizadas (respaldo y consultas de salud/Vercel) y, en esta máquina, copias anonimizadas y servidores libSQL locales efímeros (ya destruidos).
**Rama y commit:** `v2-10-integracion` · **código verificado: `c039b56`** (los commits posteriores solo contienen documentación; `git diff c039b56..HEAD --stat` lo demuestra). El commit **aprobado** (el que se pasa como `--expect-commit`) será el último de la rama en el momento de tu autorización: (el commit **aprobado** para la intervención será el que tú confirmes; el procedimiento lo exige con `--expect-commit`). Código actual de producción: `586e33d`.

## 1. Recomendación
> ### **NO-GO para aplicar hoy en producción. GO CONDICIONADO** a cerrar 2 verificaciones que **solo tú puedes habilitar** y 3 decisiones tuyas.
Todo lo que se puede probar sin credenciales ni recursos externos está probado y documentado; **el sistema está técnicamente listo**. Lo que impide un GO responsable hoy es lo que me pediste verificar y que depende de acceso a Turso:
1. **Turso Cloud real no productivo** (latencia, TLS, token, límites del plan): **sin probar**. La brecha es real: p. ej. «Carta de ejemplo» hace 669 peticiones y por red podría tardar mucho (§5).
2. **Punto de restauración propio de Turso**: **no creado ni probado** (no hay CLI/sesión; ni siquiera conozco tu plan ni su ventana de recuperación).
Cuando ambas se cumplan y decidas lo de §7, el estado pasa a **GO** para solicitar la **autorización de migrar** (decisión independiente tuya), y después la del despliegue.

## 2. Resultados de navegador (protocolo remoto, servidor libSQL no productivo)
Detalle y diagnóstico de cada fallo en `docs/PRUEBA_TURSO_NO_PRODUCTIVO.md` §3. **Las cinco corridas se conservan.**
| Corrida | Resultado |
|---|---|
| 1 — completa, base limpia, equipo cargado | 103 aprobadas · 7 fallos · 22 sin ejecutar |
| 2 — solo los 7 archivos fallidos, aislados | 37 aprobadas · **1 fallo persistente** · 2 sin ejecutar (6 de los 7 fallos eran carga) |
| 3 — `pickup` con prueba corregida | **7/7** |
| 4 — completa, base limpia, con la corrección anterior | 122 aprobadas · 2 fallos · 8 sin ejecutar |
| 5 — `inventory-v2` + `menu`, con la prueba de inventario corregida | **12/12** |
**Causa de los fallos persistentes: carreras de PRUEBAS** (navegaban a otra página antes de que se guardara el retiro o la venta; con base remota la navegación cancelaba la acción) **y** el límite de 15 s de una prueba cuando el equipo está cargado y la acción «Carta de ejemplo» hace 669 peticiones. **Ninguno fue un defecto de las migraciones ni un dato perdido.** Corregidas las dos carreras. Honestidad: **no existe una única corrida completa 132/132 por el protocolo remoto**; la evidencia es la suma de las corridas anteriores (cada prueba pasó al menos una vez en condiciones aisladas o normales). Referencia sin red (archivo local, base migrada): **132/132**, y el **código actual de producción sobre la base migrada: navegador 81/81, integración 287/287**.

## 3. Auditoría de la 0028 corregida
`docs/AUDITORIA_0028.md`. **Sin hallazgos bloqueantes.** Único hallazgo (bajo): el disparador aprobado no frena un destino de otro establecimiento o inexistente **si alguien desactiva a propósito las claves foráneas**; con ellas activadas (valor por defecto de Turso, del servidor libSQL y de `file:`) lo impide la clave compuesta.
**Propuesta corregida** (`docs/propuestas/0028_endurecimiento_AccountLine_move_logged.sql`, **no aplicada**; la migración aprobada `74b5892b…` sigue **sin cambios**): cada cuenta se exige con `NOT EXISTS (… AND status = 'OPEN')`, sin lógica de tres valores; bloquea destino ajeno, inexistente y origen ajeno **sin depender de las claves foráneas** y no cambia nada de lo permitido. Huellas del disparador: aprobado `4409a160…` → propuesto `b49fe73d…`; diferencias exactas documentadas.
**Pruebas permanentes:** 60 en base de datos (29 casos × 2 variantes + 2 de huellas, con claves foráneas activadas y desactivadas), 8 de aplicación (auditoría, aislamiento, cuentas cobradas, **concurrencia**, permisos) y la suite de aplicación completa sobre una base **con la propuesta aplicada** (9/9).
**Decisión tuya (§7):** A dejarlo (recomendada para esta actualización), B enmendar la 0028 antes de aplicarla, C migración 0034.

## 4. Compatibilidad remota y recuperación
| Tema | Resultado | Evidencia |
|---|---|---|
| Servidor libSQL oficial (`sqld 0.24.33`), protocolo remoto | 8 migraciones con fallo inyectado, concurrencia (0 errores), reversión escalonada, reaplicación e **interrupción del cliente a mitad de un lote (el servidor lo descarta entero)** | `PRUEBA_TURSO_NO_PRODUCTIVO.md` §2 |
| Tiempo con 150 ms de red simulada | **16 s** previa+aplicación+posterior; **0,19–0,40 s** por lote de escritura (antes 2 042 peticiones ≈ 7,5 min, optimizado a 2 por instantánea) | idem §2.2 |
| Respaldo cifrado (AES-256, clave en el Llavero) | Descifrado + restauración en un servidor libSQL **nuevo** por el protocolo remoto en **1,4 s**; comparación con huellas: esquema, migraciones y **las 78 tablas idénticas**; escritura/lectura funcionan | `RECUPERACION_TURSO.md` §3 |
| Punto de restauración propio de Turso (PITR) | Investigado en la documentación oficial; **sin crear ni probar**. Crea una **base nueva** (no sobrescribe); ventana según plan (Free 24 h · Developer 10 d · Scaler 30 d · Pro 90 d); consume una base del plan | `RECUPERACION_TURSO.md` §2, §5 |
| Prueba contra Turso real de desarrollo | **Preparada y validada contra un servidor local simulado**; pendiente de ejecutar con tu base (script + guía; sin credenciales por el chat) | `PRUEBA_TURSO_REAL.md`, `scripts/turso-dev-rehearsal.sh` |

## 5. Limitaciones y riesgos pendientes
| # | Riesgo / limitación | Gravedad | Estado |
|---|---|---|---|
| R1 | Turso Cloud real sin probar (latencia, TLS, token, límites, transacciones largas) | **Alta (bloquea el GO)** | Script y guía listos; ejecútalo tú o dame el archivo protegido |
| R2 | Sin punto de restauración propio de Turso creado/comparado; plan y ventana desconocidos | **Alta (bloquea el GO)** | Procedimiento listo; necesita tu CLI/sesión |
| R3 | **«Cargar carta de ejemplo» = 669 peticiones** (3,2–3,8 s local; ~7–100 s con red real); sin `maxDuration` | Media (no es crítica; reanudable) | Mitigación recomendada (agrupar inserciones y/o `maxDuration = 60`), **no hecha**; decide tú. Otras acciones podrían ser también conversadoras: no medido |
| R4 | Un disparador existente (`AccountLine_open_insert/_void`, 0025) y el nuevo comparten el patrón «`NULL <> 'OPEN'`» (solo explotable con claves foráneas desactivadas) | Baja | Documentado; propuesta lista para el nuevo |
| R5 | La reversión de **esquema** borra datos de tablas nuevas y no devuelve cargos movidos | Media | Herramienta guiada **se niega** si hay datos; vía recomendada = reversión de **código** (segura, probada) |
| R6 | Vista 3D sin probar en móviles/tabletas reales | Media (afecta al despliegue del código, no a las migraciones) | Prueba manual tuya |
| R7 | Si se pierde el Llavero, el respaldo cifrado es irrecuperable | Media | Guardar clave en tu gestor y una copia del `.tar.enc` fuera del equipo |
| R8 | Copia de pruebas pequeña (342 filas): no valida rendimiento con volumen | Baja hoy | Búsqueda global ya medida (4–6,5 s con 5 000 menores, código anterior a V2) |
| R9 | Preview/Development de Vercel sin variables ni base de desarrollo | Informativa | Decisión aparte; no se creó nada |
| R10 | Integraciones externas sin verificar con cuentas reales (Meta WhatsApp, SUNAT/Nubefact, pasarela, fotos S3/R2); nota de débito/SIRE/firma, renovación automática y modo sin conexión sin implementar | Informativa | Siguen desactivadas/no contratadas |

## 6. Matriz GO / NO-GO
| Criterio | Estado | Evidencia | ¿Bloquea? |
|---|---|---|---|
| Las 8 migraciones exactas e inmutables | ✅ GO | Manifiesto SHA-256 + prueba permanente; preflight las recomprueba | No |
| Orden, duplicados y dependencias (0028→0031→0032) | ✅ GO | 7 pruebas estáticas; herramienta valida dependencias | No |
| Ensayo acumulado y por migración (copias anonimizadas) | ✅ GO | 15/15 pasos; fallo al 75 % en cada una; FK activadas/desactivadas | No |
| Código **actual** de producción sobre la base migrada | ✅ GO | integración 287/287, navegador 81/81 | No |
| Código nuevo sobre la base migrada / sin migrar | ✅ GO | 132/132 navegador (local); compat por etapa; integración 382/382 (33 archivos); unitarias 779/779 | No |
| Protocolo remoto con servidor libSQL oficial | ✅ GO (con salvedad de las corridas, §2) | `PRUEBA_TURSO_NO_PRODUCTIVO.md` | No |
| **Turso Cloud real no productivo** | ⛔ **NO-GO (pendiente)** | `PRUEBA_TURSO_REAL.md` | **Sí** |
| Respaldo cifrado, verificado y restaurado | ✅ GO | `RESPALDO_PRODUCCION.md`, `RECUPERACION_TURSO.md` | No |
| **Punto de restauración propio de Turso** | ⛔ **NO-GO (pendiente)** | `RECUPERACION_TURSO.md` §2, §5 | **Sí** |
| Herramientas con parada, identidad y protección de datos | ✅ GO | `HERRAMIENTAS_OPERATIVAS.md` + 7 pruebas permanentes | No |
| Procedimiento operativo, comunicación e indisponibilidad | ✅ GO | `RUNBOOK_APLICACION_PRODUCCION.md` (indisponibilidad esperada: ninguna) | No |
| Reversibilidad separada (código / esquema / datos) | ✅ GO | `REVERSIBILIDAD.md` | No |
| Auditoría 0028 | ✅ GO (sin bloqueantes) | `AUDITORIA_0028.md`, propuesta con huellas | No (decides A/B/C) |
| Variables de Vercel (Production) | ✅ GO por comportamiento | `/api/health` sin errores; Preview/Dev vacías | No |
| «Carta de ejemplo» con latencia real | ⚠️ Condicional | 669 peticiones | No (mitigar o aceptar) |
| Vista 3D en móviles | ⚠️ Condicional | sin prueba manual | No para migrar; sí para desplegar el código |
| Ventana, aviso al personal, custodia de la clave | ⚠️ Pendiente de ti | Runbook §1 | Sí (antes de ejecutar) |

## 7. Condiciones para el GO y qué necesito de ti
**Para pasar de NO-GO a GO:**
1. Ejecutar `scripts/turso-dev-rehearsal.sh <archivo> --with-suites` contra una base Turso **de desarrollo nueva** (tú con la CLI oficial, o un archivo protegido `chmod 600`; sin credenciales por el chat) y que termine **sin `✗`**.
2. Crear y comparar la **copia/punto de restauración de Turso** (`RECUPERACION_TURSO.md` §2) y confirmar tu **plan** (ventana de recuperación).
3. Decidir: **A/B/C** de la 0028 · mitigar o aceptar R3 · ventana y aviso al personal · custodia de la clave del respaldo (R7).
**Autorizaciones, todas independientes y expresas:** (a) migrar 0026–0033 en producción; (b) integrar en `main`, publicar y desplegar el código nuevo; (c) cualquier recurso nuevo en Turso/Vercel.

## 8. Correcciones a lo informado antes
- Dije que el modo `file:` local trae las claves foráneas desactivadas y que el servidor libSQL las impone «a diferencia». **Falso**: están activadas por defecto en ambos. Los resultados no cambian (los dos modos se probaron de forma explícita); corregí los documentos y la valoración del riesgo H1 de la 0028 (aún menor).
- Un primer fallo de la suite `clients` por HTTP fue un resto de una pasada mía interrumpida, y otro era una restricción de mi auxiliar de pruebas; ambos corregidos y repetidos.
- Un error de tipos que pasé por alto (mi «ok» era solo un `echo`) lo detectó la comprobación final y quedó corregido.

## 9. Lo que NO se hizo (por tus límites)
No se aplicó ninguna migración en producción; no se escribió en producción; no se hizo push ni se publicó ninguna rama; no se desplegó; no se modificaron variables de Vercel; no se crearon bases ni recursos en Turso o Vercel; no se contrató nada. Se usaron copias anonimizadas locales (eliminadas) y contenedores Docker efímeros propios (eliminados); el respaldo real solo se descifró temporalmente para verificarlo y se borró el texto en claro.
