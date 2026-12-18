# Procedimiento operativo — aplicar las migraciones 0026–0034 en producción

**Estado:** preparado y **ensayado en entornos no productivos**. **No se ha ejecutado ningún paso contra producción.** Cada fase marcada con 🔐 requiere tu **autorización expresa e independiente** en ese momento.
**Ámbito:** la base de datos Turso de producción (migraciones aditivas). El **despliegue del código nuevo** es una segunda autorización, posterior (§8).
**Entorno de producción actual:** código `586e33d` (`origin/main`) · Vercel proyecto `peque-sas` · base en 25 migraciones. Dominio: `https://peque-sas.vercel.app`.

## 0. Principios
1. Se migra **antes** de desplegar: las migraciones solo añaden tablas y el código actual funciona sobre la base migrada (probado: 287 integración + 81 navegador).
2. Una migración = un lote atómico con su registro. Se aplican **una a una**, con comprobaciones después de cada una, y la herramienta **se detiene sola** ante cualquier criterio de parada (§5). **Nunca revierte por su cuenta.**
3. Si algo no está claro: **parar y no tocar nada**. La reversión más segura es siempre el **despliegue anterior de Vercel** (`docs/REVERSIBILIDAD.md`).
4. Ningún secreto se imprime ni se envía por chat: los valores salen de `.env.prod.local` (solo con `--env-file` explícito) o del gestor de contraseñas.

## 0b. Ventana de mantenimiento
- **Cuándo:** fuera del horario de atención y de cobros del establecimiento (Lima), un día sin eventos ni reservas grandes. Duración reservada: **90 min** (la intervención técnica dura segundos; el resto es preparación y verificación).
- **Quién:** el propietario (decide, comunica, autoriza cada paso marcado 🔐) y el operador (ejecuta y lee los resultados en voz alta: OK / PARADO (causa) / REVIRTIENDO).
- **Congelación:** desde T-1 h hasta el cierre, nadie despliega, ni empuja a `main`, ni cambia variables de Vercel o Turso.
- **Puntos de decisión GO/NO-GO dentro de la ventana:** (1) tras el estado previo (§3), (2) tras el respaldo y el punto de restauración (§4), (3) tras el simulacro (§6.1). Cualquier ✗ ⇒ se cierra la ventana sin aplicar nada y se comunica (§9.4 con «no hubo cambios»).

## 1. Antes del día (T-24 h … T-1 h)
| # | Acción | Quién | Criterio |
|---|---|---|---|
| 1.1 | Decidir los riesgos pendientes de `docs/INFORME_GO_NOGO.md` (§ «Condiciones para el GO») | Propietario | Todas resueltas o aceptadas por escrito |
| 1.2 | Elegir la ventana: **fuera del horario de atención** y de cobros (Lima), con 1–2 h de margen | Propietario | Fecha/hora fijadas |
| 1.3 | Avisar al personal (plantilla §9.1) | Propietario | Enviado ≥ 24 h antes |
| 1.4 | **Congelar** despliegues y empujes a `main` durante la ventana | Propietario | Nadie despliega |
| 1.5 | Iniciar sesión **tú** con la CLI oficial ya instalada (`~/.local/bin/turso auth login`, en tu terminal) y ver plan y ventana de recuperación: `scripts/turso-cloud-drill.sh <base-prod> plan` | Propietario | Sesión activa; plan anotado |
| 1.6 | Tener a mano: gestor con la clave del respaldo cifrado, acceso a Vercel (Deployments), acceso a la consola de Turso | Propietario | Verificado |
| 1.7 | Decidir A/B/C de la auditoría 0028 (`docs/AUDITORIA_0028.md` §4). **Si B o C, repetir ensayos antes** | Propietario | Decisión registrada |

## 2. T-30 min — verificar el código y las ocho migraciones exactas
```bash
cd <repositorio>                                # en la rama v2-10-integracion
git rev-parse HEAD                              # debe empezar por el commit APROBADO (lo fija el informe de GO)
git status --porcelain                          # debe estar VACÍO
npx vitest run tests/migrations-deps.test.ts    # el manifiesto aprobado coincide con los archivos (huellas SHA-256)
```
**Parar si:** el commit no es el aprobado, el árbol no está limpio o el manifiesto no coincide.

## 3. T-15 min — estado PREVIO (solo lectura) 
```bash
node --env-file=.env.prod.local scripts/prod-preflight.mjs --phase=pre --expect-commit=<sha7> --health-url=https://peque-sas.vercel.app
```
Comprueba, **sin escribir nada**: commit y árbol; las 9 migraciones y sus reversiones = manifiesto; la base tiene **exactamente** las 25 migraciones con los checksums del repositorio y ninguna de las 9; ninguna de las 52 tablas nuevas existe aún; 78 tablas; `integrity_check` y claves foráneas; **huella del esquema = la de producción conocida (`9089afaa…`)**; y con `CRON_SECRET` en el entorno, `/api/health` con la base conectada, sin errores de entorno y **25/25** migraciones. Guarda la salida (no contiene secretos) como evidencia «antes».
Además, dos capturas manuales del sitio actual: `curl -s https://peque-sas.vercel.app/api/health` (esperado `{"status":"ok"}`) y entrar con un usuario real para ver el panel.
**Parar si:** cualquier `✗`.

## 4. T-10 min — respaldo INMEDIATAMENTE anterior 🔐 (lectura de producción)
```bash
node --env-file=.env.prod.local scripts/db-backup.mjs <directorio_fuera_del_repo>/produccion
node scripts/db-backup-verify.mjs <directorio_fuera_del_repo>/produccion/<fecha>       # integridad + restauración aislada
node --env-file=.env.prod.local scripts/prod-preflight.mjs --phase=pre --expect-commit=<sha7> --backup-manifest=<.../manifest.json>
```
Cifrar el respaldo con una **clave nueva generada directamente en el Llavero** (nunca en pantalla ni en archivos; `docs/CUSTODIA_CLAVE_RESPALDO.md`) y borrar las copias en claro **solo después** de verificar el descifrado. Además, **punto de restauración propio de Turso** inmediatamente anterior: `scripts/turso-cloud-drill.sh <base-prod> pitr` (crea una base NUEVA con la copia de producción a un instante, la valida con la verificación previa y la compara con producción; producción no se toca). Se conserva hasta cerrar la intervención. Un aviso «⚠ N tablas difieren del respaldo» solo indica actividad normal desde que se hizo la copia: repetir el respaldo si hubo mucha.
**Parar si:** la verificación del respaldo falla o la copia de Turso no es idéntica.

## 5. Criterios OBJETIVOS para detener el proceso
| Criterio | Dónde se comprueba | Acción |
|---|---|---|
| Commit ≠ aprobado, árbol sucio o una de las 9 migraciones distinta del manifiesto | §2, preflight, `db-apply-guarded` (antes de aplicar **ninguna**) | No empezar |
| La base no tiene exactamente las 25 migraciones o la huella del esquema ≠ `9089afaa…` | preflight previo | No empezar; investigar la causa |
| `integrity_check` ≠ ok o claves foráneas rotas ≠ 0 | previo / tras cada migración | Parar |
| `/api/health` ≠ ok antes de empezar o tras cualquier migración | `--health-url` | Parar |
| Una migración da error | `db-apply-guarded` (código 3) | La base queda intacta (lote revertido); corregir y reintentar |
| Tras una migración: una tabla previa cambió (filas o definición), las tablas nuevas no son las del manifiesto o no están vacías, o no quedó registrada | `db-apply-guarded` (código 4) | Parar; **no revertir sin decidir** |
| Una migración tarda > 20 s | `db-apply-guarded --max-seconds` (código 5) | Parar y revisar la latencia antes de seguir |
| Dependencia sin cumplir (0031 sin 0028, 0032 sin 0031, 0034 sin 0028) | `db-apply-guarded` (código 2) | Parar |
| Respaldo/copia previos no verificados | §4 | No empezar |

## 6. T-0 — aplicación 🔐
```bash
# 1) Simulacro (no escribe nada): muestra el plan y las dependencias
node --env-file=.env.prod.local scripts/db-apply-guarded.mjs --health-url=https://peque-sas.vercel.app
# 2) Aplicación real (SOLO con tu autorización expresa en ese momento)
export CONFIRM_PRODUCTION_MIGRATION="APLICAR 0026-0034 <sha7>"
node --env-file=.env.prod.local scripts/db-apply-guarded.mjs --execute --health-url=https://peque-sas.vercel.app
```
Orden fijo: **0026 → 0027 → 0028 → 0029 → 0030 → 0031 → 0032 → 0033 → 0034** (cadenas obligatorias 0028 → 0031 → 0032 y 0028 → 0034). Tras **cada** una el script comprueba: tablas previas intactas (filas y definición), tablas nuevas = las del manifiesto y vacías, integridad y claves foráneas, registro, tiempo y `/api/health`. Salida esperada: nueve líneas `✓`.
**Comportamiento ante interrupciones** (probado): si se corta el proceso o la red a mitad de un lote, el servidor **descarta** el lote entero (todo o nada); la fila de `_app_migrations` va en el mismo lote. Volver a ejecutar el mismo comando es seguro: salta las ya aplicadas y retoma por la que falló.

## 7. T+5 min — estado POSTERIOR 
```bash
node --env-file=.env.prod.local scripts/prod-preflight.mjs --phase=post --expect-commit=<sha7> --health-url=https://peque-sas.vercel.app
node --env-file=.env.prod.local scripts/db-rollback-check.mjs         # esperado: «REVERSIÓN DE ESQUEMA SEGURA» (todo vacío)
```
Criterios: 34 migraciones registradas con su checksum · 52 tablas nuevas presentes (130 con `_app_migrations`) · **huella del esquema = `baf7cec6…`** (la ensayada, tras la 0034) · integridad · `/api/health` ok. Después, humo manual **con el código actual (`586e33d`)**: entrar, panel, ludoteca en vivo, caja, familias, una venta de prueba **solo si el propietario lo decide** (no dejar datos de prueba). **Todo debe seguir igual que antes.**
Si algo falla aquí: el esquema es aditivo y el código no lo usa; **no hay urgencia de revertir**. Ver §10.

## 8. Despliegue del código nuevo 🔐 (autorización SEPARADA)
Fuera del alcance de este documento hasta que lo autorices: integrar `v2-10-integracion` en `main`, publicar y esperar el despliegue de Vercel (cambio atómico, sin caída). Verificación: `/api/health` con **34/34**, rutas principales por rol, módulos contratados, crons protegidos, logs de Vercel sin errores, ningún dato de prueba. Reversión: **promover el despliegue anterior**.

## 9. Comunicación
**9.1 Aviso previo (≥ 24 h, personal y propietarios de establecimientos):**
> «El [día] entre las [hora] y las [hora] haremos una actualización de PequesSaaS. No se espera interrupción del servicio. Si ves algo raro (pantalla en blanco, cobro que no guarda), avisa de inmediato a [contacto] y anota la hora. Evita cerrar caja durante esa franja.»

**9.2 Inicio:** «Comenzamos la actualización. Trabaja con normalidad; avísanos de cualquier anomalía.»
**9.3 Fin correcto:** «Actualización terminada y verificada. Todo funciona como antes; las novedades se irán activando.»
**9.4 Incidencia:** «Detectamos un problema durante la actualización. El sistema [sigue funcionando / puede ir lento]. Estamos [volviendo a la versión anterior]. Anota las operaciones que hagas ahora en papel; las registraremos después. Te avisamos en cuanto esté resuelto.» (La contingencia en papel está descrita en `docs/OFFLINE_PWA_INFORME.md`.)
Responsable de comunicar: el propietario. El operador informa estados en una línea: **OK / PARADO (causa) / REVIRTIENDO**.

## 10. Si algo falla: qué hacer
| Momento | Síntoma | Respuesta |
|---|---|---|
| Durante la aplicación | La herramienta se detiene (códigos 2–6) | No improvisar. Leer el mensaje; la base conserva lo aplicado hasta la última correcta. Corregir la causa y volver a ejecutar, **o** quedarse en ese estado (el código actual funciona con él) |
| Tras aplicar, humo del código actual falla | Pantalla/operación rota | Comprobar `/api/health` y logs de Vercel. Esquema aditivo ⇒ lo más probable es un problema no relacionado; **no revertir esquema a ciegas**. Si hay duda: `db-rollback-check` y decidir con `docs/REVERSIBILIDAD.md` |
| Tras desplegar el código nuevo | Error en producción | **Promover el despliegue anterior de Vercel** (segundos). No tocar la base |
| Pérdida o corrupción de datos | Datos ausentes o incoherentes | Restaurar a una base **nueva** (PITR o respaldo cifrado), verificar con `db-compare`, cambiar variables y redeploy: `docs/RECUPERACION_TURSO.md` §4 |
| Necesidad real de quitar el esquema | — | Solo con todo vacío: `db-rollback-guarded.mjs --to=0026_ludoteca_v2` (se niega si perdería datos) + `CONFIRM_PRODUCTION_ROLLBACK`; autorización expresa |

## 11. Tiempo estimado e indisponibilidad
| Tramo | Medido / estimado |
|---|---|
| Lote de **escritura** de cada migración (el único instante con bloqueo de escritura) | 10–35 ms en servidor local; **0,2–0,7 s con 150 ms de latencia de red simulada** |
| Herramientas (previa + 8 migraciones con comprobaciones + posterior) | **16 s** con 150 ms de red (26 peticiones tras optimizar; antes 2 042 ≈ 7,5 min) |
| Respaldo + verificación + cifrado + copia de Turso | ≈ 5–10 min (manual) |
| Humo manual posterior | ≈ 10 min |
| **Indisponibilidad esperada** | **Ninguna.** La aplicación sigue sirviendo; una escritura concurrente podría esperar menos de un segundo; las migraciones son aditivas. Con Turso real no se midió (§ riesgo 1 del informe) |
| Ventana recomendada | 60–90 min (casi todo es preparación y verificación) |

## 12. Bitácora (rellenar durante la ejecución)
`Hora · Paso · Comando · Resultado (✓/✗) · Observaciones`. Guardar las salidas de `prod-preflight` (pre/post), `db-apply-guarded` y `db-rollback-check` en `docs/evidencia/` **sin secretos** (no contienen valores).
